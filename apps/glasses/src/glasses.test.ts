import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { emptyState, encodeAudioChunk, type AudioChunk, type State } from '@g2-deck/protocol';
import { FallbackBacklog, MemoryBacklog } from './recorder/backlog.ts';
import { Framer } from './recorder/framer.ts';
import { Uploader } from './recorder/uploader.ts';
import { CursorMenu } from './screens/cursor.ts';
import { deckInfo, deckItems, homeScreen } from './screens/home.ts';
import { fit, withoutHidden } from './screens/target.ts';
import { readerScreen } from './screens/reader.ts';
import { sessionScreen } from './screens/session.ts';
import { DuplicateFilter, TapCounter, normalizeInput } from './sdk/input.ts';
import { clipBytes, planRender, structureKey, type Page } from './sdk/page.ts';
import type { Nav, View } from './view.ts';
import { DistanceMeter, haversine } from './walk.ts';

const event = (value: object) => value as EvenHubEvent;

describe('normalizeInput', () => {
  it('treats a missing event type as a tap and a missing index as the first item', () => {
    expect(normalizeInput(event({ listEvent: {} }))).toEqual({
      kind: 'tap',
      index: 0,
      name: undefined,
    });
    expect(
      normalizeInput(
        event({ listEvent: { currentSelectItemIndex: 2, currentSelectItemName: 'Next' } }),
      ),
    ).toEqual({ kind: 'tap', index: 2, name: 'Next' });
    expect(
      normalizeInput(event({ textEvent: { eventType: OsEventTypeList.CLICK_EVENT } })),
    ).toEqual({ kind: 'tap' });
  });

  it('maps gestures and lifecycle events, ignoring IMU and audio', () => {
    expect(
      normalizeInput(event({ listEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } }))?.kind,
    ).toBe('doubleTap');
    expect(
      normalizeInput(event({ textEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } }))
        ?.kind,
    ).toBe('bottom');
    expect(
      normalizeInput(event({ sysEvent: { eventType: OsEventTypeList.LONG_PRESS_EVENT } }))?.kind,
    ).toBe('longPress');
    expect(
      normalizeInput(event({ sysEvent: { eventType: OsEventTypeList.FOREGROUND_ENTER_EVENT } }))
        ?.kind,
    ).toBe('foreground');
    expect(
      normalizeInput(
        event({ sysEvent: { eventType: OsEventTypeList.IMU_DATA_REPORT, imuData: { x: 1 } } }),
      ),
    ).toBeNull();
    expect(
      normalizeInput(event({ sysEvent: { eventType: OsEventTypeList.LONG_PRESS_RELEASE_EVENT } })),
    ).toBeNull();
    expect(normalizeInput(event({ audioEvent: {} }))).toBeNull();
  });

  it('drops the same gesture reported twice in quick succession', () => {
    const filter = new DuplicateFilter(120);
    expect(filter.accept({ kind: 'tap' }, 1000)).toBe(true);
    expect(filter.accept({ kind: 'tap' }, 1060)).toBe(false);
    expect(filter.accept({ kind: 'doubleTap' }, 1070)).toBe(true);
    expect(filter.accept({ kind: 'tap' }, 1400)).toBe(true);
  });
});

describe('planRender', () => {
  const page = (content: string, items = ['a', 'b']): Page => ({
    texts: [{ name: 'head', x: 0, y: 0, width: 576, height: 100, content }],
    list: { name: 'list', x: 0, y: 104, width: 576, height: 184, items },
    capture: 'list',
  });

  it('rebuilds for a new page or changed list, and updates text in place otherwise', () => {
    expect(planRender(null, page('a'))).toEqual([{ kind: 'rebuild' }]);
    expect(planRender(page('a'), page('a'))).toEqual([]);
    expect(planRender(page('a'), page('b'))).toEqual([
      { kind: 'text', name: 'head', content: 'b' },
    ]);
    expect(planRender(page('a'), page('a', ['a', 'c']))).toEqual([{ kind: 'rebuild' }]);
  });

  it('completes text that is too long for a rebuild with an update', () => {
    const long = '가'.repeat(400);
    expect(planRender(null, page(long))).toEqual([
      { kind: 'rebuild' },
      { kind: 'text', name: 'head', content: long },
    ]);
    expect(planRender(page('x'), page(''))).toEqual([{ kind: 'text', name: 'head', content: ' ' }]);
  });

  it('clips by bytes without splitting characters', () => {
    expect(clipBytes('abc', 10)).toBe('abc');
    expect(clipBytes('가나다', 7)).toBe('가나');
  });
});

describe('planRender with pictures', () => {
  const page = (key: string): Page => ({
    texts: [{ name: 'main', x: 0, y: 0, width: 576, height: 288, content: 'a' }],
    images: [{ name: 'icons', x: 0, y: 0, width: 24, height: 24, key, draw: () => undefined }],
    capture: 'main',
  });

  it('sends a picture after a rebuild and again only when its key changes', () => {
    expect(planRender(null, page('a'))).toEqual([
      { kind: 'rebuild' },
      { kind: 'image', name: 'icons' },
    ]);
    expect(planRender(page('a'), page('a'))).toEqual([]);
    expect(planRender(page('a'), page('b'))).toEqual([{ kind: 'image', name: 'icons' }]);
  });
});

describe('Framer', () => {
  const loud = (ms: number) => {
    const pcm = new Uint8Array((ms / 1000) * 32000);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < pcm.byteLength / 2; i++) view.setInt16(i * 2, i % 2 ? 9000 : -9000, true);
    return pcm;
  };
  const quiet = (ms: number) => new Uint8Array((ms / 1000) * 32000);

  it('keeps speech with continuous timestamps and drops long silence', () => {
    const framer = new Framer();
    let now = 100_000;
    const out: AudioChunk[] = [];
    const feed = (pcm: Uint8Array) => {
      // Packets of 100 ms, like a live microphone.
      for (let offset = 0; offset < pcm.byteLength; offset += 3200) {
        now += 100;
        out.push(...framer.push(pcm.subarray(offset, offset + 3200), 'glasses', now));
      }
    };
    feed(quiet(3000));
    expect(out).toHaveLength(0);
    feed(loud(1200));
    feed(quiet(4000));
    out.push(...framer.flush());

    const total = out.reduce((sum, chunk) => sum + chunk.pcm.byteLength, 0) / 32;
    // 1.2 s of speech plus pre-roll and hangover, but far less than the 8.2 s fed in.
    expect(total).toBeGreaterThanOrEqual(1200);
    expect(total).toBeLessThan(3400);
    for (let i = 1; i < out.length; i++) {
      const previous = out[i - 1]!;
      expect(out[i]!.startMs).toBeCloseTo(previous.startMs + previous.pcm.byteLength / 32, 0);
    }
    // The first kept block starts where the pre-roll before the speech began.
    expect(out[0]!.startMs).toBeGreaterThanOrEqual(100_000 + 2400);
    expect(out[0]!.startMs).toBeLessThanOrEqual(100_000 + 3000);
  });

  it('re-anchors time after an interruption', () => {
    const framer = new Framer();
    framer.push(loud(200), 'phone', 10_000);
    const out = framer.push(loud(200), 'phone', 70_000);
    out.push(...framer.flush());
    expect(out.at(-1)!.startMs).toBe(69_800);
  });
});

describe('Uploader', () => {
  it('stores frames while offline and sends them in order once online', async () => {
    let online = false;
    const sent: number[] = [];
    const uploader = new Uploader(
      new MemoryBacklog(),
      (frame) => online && sent.push(frame[0]!) > 0,
      async () => undefined,
    );
    const frame = (n: number) =>
      encodeAudioChunk({ source: 'phone', startMs: 1, pcm: new Uint8Array(2) }).fill(n, 0, 1);
    await uploader.push(frame(1));
    await uploader.push(frame(2));
    expect(sent).toEqual([]);
    expect(uploader.backlogSize).toBe(2);
    online = true;
    await uploader.push(frame(3));
    await uploader.drain();
    expect(sent).toEqual([1, 2, 3]);
    expect(uploader.backlogSize).toBe(0);
    await uploader.push(frame(4));
    expect(sent).toEqual([1, 2, 3, 4]);
  });
});

describe('FallbackBacklog', () => {
  it('switches to the fallback when the primary store fails', async () => {
    const broken = {
      size: async () => 0,
      add: async () => Promise.reject(new Error('no store')),
      peek: async () => Promise.reject(new Error('no store')),
      remove: async () => undefined,
    };
    const backlog = new FallbackBacklog(broken, new MemoryBacklog());
    expect(await backlog.peek()).toBeNull();
    await backlog.add(new Uint8Array([1, 2]));
    expect(await backlog.size()).toBe(1);
    expect((await backlog.peek())?.frame).toEqual(new Uint8Array([1, 2]));
  });
});

describe('DistanceMeter', () => {
  it('adds real movement and ignores jitter, bad fixes and jumps', () => {
    expect(haversine(37.5665, 126.978, 37.5675, 126.978)).toBeGreaterThan(105);
    const meter = new DistanceMeter();
    const lat = (metres: number) => 37.5665 + metres / 111_320;
    meter.add(lat(0), 126.978, 5, 0);
    meter.add(lat(1), 126.978, 5, 3000); // jitter
    meter.add(lat(10), 126.978, 5, 6000);
    meter.add(lat(500), 126.978, 80, 9000); // inaccurate
    meter.add(lat(5000), 126.978, 5, 12_000); // jump
    meter.add(lat(5010), 126.978, 5, 15_000);
    expect(meter.distanceM).toBeGreaterThan(19);
    expect(meter.distanceM).toBeLessThan(21);
  });
});

describe('screens', () => {
  const view = (remote: State, flash = ''): View => ({
    link: 'online',
    remote,
    walk: {
      active: false,
      startedAt: 0,
      distanceM: 0,
      accuracyM: null,
      stepsAtStart: null,
      lastSummary: '',
      error: '',
    },
    recorder: 'off',
    flash,
    power: { glasses: null, ring: null },
    targetId: null,
    now: 0,
  });
  const nav = () => {
    const calls: unknown[] = [];
    const fake = {
      push: (screen: unknown) => calls.push(['push', screen]),
      pop: () => calls.push(['pop']),
      flash: () => undefined,
      refresh: () => calls.push(['refresh']),
      send: async (command: unknown) => void calls.push(['send', command]),
    } as unknown as Nav;
    return { fake, calls };
  };

  const session = (id: string, status: 'idle' | 'working' | 'waiting', updatedAt: number) => ({
    id,
    agent: 'claude',
    project: id === 'a' ? 'shop' : 'api',
    cwd: `/${id}`,
    status,
    detail: status === 'waiting' ? 'Allow Bash: npm test?' : 'Edit cart.ts',
    controllable: true,
    updatedAt,
  });

  const text = (page: Page, name: string) =>
    page.texts.find((item) => item.name === name)?.content ?? '';

  it('puts prompts first on the deck and sends them to the target', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    state.sessions = [session('a', 'working', 2), session('b', 'idle', 1)];
    const items = deckItems(view(state));
    expect(items.map((item) => item.label)).toEqual([
      'Continue',
      'Change target',
      'Play / Pause',
      'More',
    ]);
    expect(items[0]?.action).toEqual({ kind: 'agent.prompt', promptId: 'p1', sessionId: 'a' });
    expect(deckInfo(view(state))).toMatchObject({
      title: '● shop',
      detail: 'Edit cart.ts',
    });

    const pinned = { ...view(state), targetId: 'b' };
    expect(deckItems(pinned)[0]?.action).toMatchObject({ sessionId: 'b' });
    expect(deckInfo(pinned).title).toBe('○ api');
    expect(deckInfo(view(state, 'Sent to shop')).detail).toBe('Sent to shop');
    // Empty values take no row; the date is always last.
    expect(deckInfo(view(state)).side).toHaveLength(1);
    state.steps = { date: '1970-01-01', steps: 4321, updatedAt: 0 };
    expect(deckInfo({ ...view(state), recorder: 'glasses' }).side.slice(0, 2)).toEqual([
      { icon: 'steps', text: '4,321' },
      { icon: 'mic', text: '0:00' },
    ]);
  });

  it('offers Reconnect first while the bridge is offline', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    const items = deckItems({ ...view(state), link: 'offline' });
    expect(items[0]).toMatchObject({ label: 'Reconnect', action: 'reconnect' });
    expect(deckItems(view(state)).some((item) => item.action === 'reconnect')).toBe(false);
  });

  it('adds Approve and Deny above the prompts while any session waits', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    state.sessions = [session('a', 'working', 2), session('b', 'waiting', 1)];
    const items = deckItems(view(state));
    expect(items.slice(0, 3).map((item) => item.label)).toEqual(['Approve', 'Deny', 'Continue']);
    expect(items[0]?.action).toEqual({
      kind: 'agent.respond',
      sessionId: 'b',
      decision: 'approve',
    });
    // Prompts still go to the target, not to the session that is asking.
    expect(items[2]?.action).toMatchObject({ sessionId: 'a' });
    expect(deckInfo(view(state))).toMatchObject({
      title: '▲ api needs you',
      detail: 'Allow Bash: npm test?',
    });
  });

  it('draws the deck without a firmware list and never moves the cursor by itself', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    state.sessions = [session('a', 'working', 2)];
    const screen = homeScreen();
    const { fake, calls } = nav();

    const idle = screen.render(view(state));
    expect(idle.list).toBeUndefined();
    expect(idle.capture).toBe('input');
    expect(text(idle, 'cursor').split('\n')[0]).toBe('▶');
    expect(idle.images?.map((image) => image.name)).toEqual(['power', 'sideicons']);

    // A question arrives: the page keeps its structure and the cursor stays on the prompt.
    state.sessions[0]!.status = 'waiting';
    const asking = screen.render(view(state));
    expect(structureKey(asking)).toBe(structureKey(idle));
    expect(text(asking, 'menu').split('\n').slice(0, 3)).toEqual(['Approve', 'Deny', 'Continue']);
    expect(text(asking, 'cursor').split('\n')[2]).toBe('▶');
    screen.onInput({ kind: 'tap' }, fake);
    expect(calls.at(-1)).toEqual([
      'send',
      { kind: 'agent.prompt', promptId: 'p1', sessionId: 'a' },
    ]);

    screen.onInput({ kind: 'top' }, fake);
    screen.onInput({ kind: 'top' }, fake);
    screen.onInput({ kind: 'tap' }, fake);
    expect(calls.at(-1)).toEqual([
      'send',
      { kind: 'agent.respond', sessionId: 'a', decision: 'approve' },
    ]);
  });

  it('wraps the cursor and scrolls a menu longer than the screen', () => {
    const menu = new CursorMenu<number>(3);
    menu.set([0, 1, 2, 3, 4].map((n) => ({ key: `k${n}`, label: `Item ${n}`, action: n })));
    expect(menu.text()).toEqual({ marks: '▶\n\n▽', labels: 'Item 0\nItem 1\nItem 2' });
    menu.move(-1);
    expect(menu.selected()).toBe(4);
    expect(menu.text()).toEqual({ marks: '△\n\n▶', labels: 'Item 2\nItem 3\nItem 4' });
    menu.move(1);
    expect(menu.selected()).toBe(0);
    expect(menu.input({ kind: 'bottom' })).toBe('moved');
    expect(menu.input({ kind: 'tap' })).toEqual({ action: 1 });
    expect(menu.input({ kind: 'doubleTap' })).toBeNull();

    // The cursor follows its item when items are added in front, and clamps when it is removed.
    menu.set([9, 0, 1].map((n) => ({ key: `k${n}`, label: `Item ${n}`, action: n })));
    expect(menu.selected()).toBe(1);
    menu.set([{ key: 'k9', label: 'Item 9', action: 9 }]);
    expect(menu.selected()).toBe(9);
    menu.set([]);
    expect(menu.selected()).toBeUndefined();
    expect(menu.input({ kind: 'tap' })).toBeNull();
  });

  it('leaves out sessions hidden on the phone', () => {
    const state = emptyState();
    state.sessions = [session('a', 'working', 2), session('b', 'waiting', 1)];
    expect(withoutHidden(state, [])).toBe(state);
    expect(withoutHidden(state, ['api']).sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('shows setup instructions without a bridge and fits wide text', () => {
    const unconfigured = { ...view(emptyState()), link: 'unconfigured' as const };
    expect(deckItems(unconfigured).map((item) => item.action)).toEqual(['more']);
    expect(deckInfo(unconfigured).title).toBe('Welcome to G2 Deck');
    expect(fit('hello world', 20)).toBe('hello world');
    expect(fit('hello world', 8)).toBe('hello wo…');
    expect(fit('안녕하세요 반갑습니다', 10)).toBe('안녕하세요…');
  });

  it('offers approval only while a session waits, and maps taps to commands', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    state.sessions = [session('a', 'waiting', 1)];
    const screen = sessionScreen(null);
    expect(text(screen.render(view(state)), 'menu')).toBe('Approve\nDeny\nContinue');
    const { fake, calls } = nav();
    screen.onInput({ kind: 'bottom' }, fake);
    screen.onInput({ kind: 'bottom' }, fake);
    screen.onInput({ kind: 'tap' }, fake);
    expect(calls.at(-1)).toEqual([
      'send',
      { kind: 'agent.prompt', promptId: 'p1', sessionId: 'a' },
    ]);

    state.sessions[0]!.status = 'idle';
    expect(text(screen.render(view(state)), 'menu')).toBe('Continue');
    screen.onInput({ kind: 'tap' }, fake);
    expect(calls.at(-1)).toEqual([
      'send',
      { kind: 'agent.prompt', promptId: 'p1', sessionId: 'a' },
    ]);

    state.sessions = [];
    expect(screen.render(view(state)).texts).toHaveLength(1);
  });

  it('pages through the reader and leaves after the last page', () => {
    const { fake, calls } = nav();
    const screen = readerScreen('Brief', `${'a'.repeat(250)}. ${'b'.repeat(250)}.`);
    expect(screen.render(view(emptyState())).texts[0]?.content).toContain('Brief  1/2');
    screen.onInput({ kind: 'tap' }, fake);
    expect(screen.render(view(emptyState())).texts[0]?.content).toContain('Brief  2/2');
    screen.onInput({ kind: 'top' }, fake);
    expect(screen.render(view(emptyState())).texts[0]?.content).toContain('Brief  1/2');
    screen.onInput({ kind: 'bottom' }, fake);
    screen.onInput({ kind: 'bottom' }, fake);
    expect(calls).toEqual([['pop']]);
  });
});

describe('TapCounter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function counter() {
    const out: string[] = [];
    const taps = new TapCounter((event) => out.push(event.kind), 450);
    return { out, taps };
  }

  it('passes a single tap on after the window', () => {
    const { out, taps } = counter();
    taps.push({ kind: 'tap' });
    expect(out).toEqual([]);
    vi.advanceTimersByTime(450);
    expect(out).toEqual(['tap']);
  });

  it('passes a double tap on after the window', () => {
    const { out, taps } = counter();
    taps.push({ kind: 'doubleTap' });
    vi.advanceTimersByTime(450);
    expect(out).toEqual(['doubleTap']);
  });

  it('turns three taps into sleep, however the firmware groups them', () => {
    for (const group of [
      ['tap', 'tap', 'tap'],
      ['doubleTap', 'tap'],
      ['tap', 'doubleTap'],
    ] as const) {
      const { out, taps } = counter();
      for (const kind of group) {
        taps.push({ kind });
        vi.advanceTimersByTime(200);
      }
      vi.advanceTimersByTime(1000);
      expect(out).toEqual(['sleep']);
    }
  });

  it('keeps taps apart when they are slower than the window', () => {
    const { out, taps } = counter();
    taps.push({ kind: 'tap' });
    vi.advanceTimersByTime(500);
    taps.push({ kind: 'doubleTap' });
    vi.advanceTimersByTime(500);
    expect(out).toEqual(['tap', 'doubleTap']);
  });

  it('passes a held tap on before another gesture', () => {
    const { out, taps } = counter();
    taps.push({ kind: 'tap' });
    taps.push({ kind: 'bottom' });
    expect(out).toEqual(['tap', 'bottom']);
  });
});
