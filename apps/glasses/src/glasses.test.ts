import { describe, expect, it } from 'vitest';
import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk';
import { emptyState, encodeAudioChunk, type AudioChunk, type State } from '@g2-deck/protocol';
import { MemoryBacklog } from './recorder/backlog.ts';
import { Framer } from './recorder/framer.ts';
import { Uploader } from './recorder/uploader.ts';
import { claudeLine, musicLine } from './screens/home.ts';
import { readerScreen } from './screens/reader.ts';
import { sessionScreen } from './screens/session.ts';
import { DuplicateFilter, normalizeInput } from './sdk/input.ts';
import { clipBytes, planRender, type Page } from './sdk/page.ts';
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
    now: 0,
  });
  const nav = () => {
    const calls: unknown[] = [];
    const fake = {
      push: (screen: unknown) => calls.push(['push', screen]),
      pop: () => calls.push(['pop']),
      flash: () => undefined,
      send: async (command: unknown) => void calls.push(['send', command]),
    } as unknown as Nav;
    return { fake, calls };
  };

  it('summarises music and sessions for Home', () => {
    const state = emptyState();
    expect(musicLine(state)).toBe('Spotify not connected');
    state.spotify = { connected: true, track: null, device: null, updatedAt: 0 };
    expect(musicLine(state)).toBe('Nothing playing');
    state.sessions = [
      {
        id: 'a',
        project: 'shop',
        cwd: '/shop',
        status: 'waiting',
        detail: '',
        controllable: true,
        updatedAt: 2,
      },
      {
        id: 'b',
        project: 'api',
        cwd: '/api',
        status: 'working',
        detail: '',
        controllable: true,
        updatedAt: 1,
      },
    ];
    expect(claudeLine(state)).toBe('Claude: 1 waiting, 1 working\n   ! shop needs you');
  });

  it('offers approval only while a session waits, and maps taps to commands', () => {
    const state = emptyState();
    state.prompts = [{ id: 'p1', label: 'Continue', text: 'Continue.' }];
    state.sessions = [
      {
        id: 'a',
        project: 'shop',
        cwd: '/shop',
        status: 'waiting',
        detail: 'Allow Bash?',
        controllable: true,
        updatedAt: 1,
      },
    ];
    const screen = sessionScreen(null);
    expect(screen.render(view(state)).list?.items).toEqual(['Approve', 'Deny', '1. Continue']);
    const { fake, calls } = nav();
    screen.onInput({ kind: 'tap', index: 2 }, fake);
    expect(calls).toEqual([['send', { kind: 'claude.prompt', promptId: 'p1', sessionId: 'a' }]]);

    state.sessions[0]!.status = 'idle';
    expect(screen.render(view(state)).list?.items).toEqual(['1. Continue']);
    screen.onInput({ kind: 'tap' }, fake);
    expect(calls.at(-1)).toEqual([
      'send',
      { kind: 'claude.prompt', promptId: 'p1', sessionId: 'a' },
    ]);

    state.sessions = [];
    expect(screen.render(view(state)).list).toBeUndefined();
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
