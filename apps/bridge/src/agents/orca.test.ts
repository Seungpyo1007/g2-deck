import { describe, expect, it } from 'vitest';
import type { Run } from '../exec.ts';
import { Store } from '../store.ts';
import { InputRouter } from './input.ts';
import {
  OrcaCli,
  OrcaSource,
  sessionsFromOrca,
  type OrcaAgent,
  type OrcaTerminal,
} from './orca.ts';
import { AgentService } from './service.ts';
import { Tmux } from './tmux.ts';

const terminals: OrcaTerminal[] = [
  {
    handle: 'term_a',
    tabId: 't1',
    leafId: 'l1',
    worktreePath: '/w/shop',
    connected: true,
    writable: true,
  },
  {
    handle: 'term_b',
    tabId: 't2',
    leafId: 'l2',
    worktreePath: '/w/api',
    connected: true,
    writable: true,
  },
];
const agent = (patch: Partial<OrcaAgent>): OrcaAgent => ({
  orcaSessionId: 's1',
  kind: 'terminal',
  agent: 'claude',
  state: 'working',
  workspace: 'shop',
  repo: 'shop',
  paneKey: 't1:l1',
  title: 'fix-cart-bug',
  lastAssistantMessage: '**Done.** All tests pass.',
  updatedAt: '100',
  ...patch,
});

function fakeOrca(replies: { agents: OrcaAgent[]; fail?: string }) {
  const calls: string[][] = [];
  const run: Run = async (_command, args) => {
    calls.push(args);
    const reply = (result: unknown) => ({
      code: 0,
      stdout: JSON.stringify({ ok: true, result }),
      stderr: '',
    });
    if (args[0] === 'status') return reply({ app: { running: true } });
    if (args[0] === 'agent') return reply({ agents: replies.agents });
    if (args[0] === 'terminal' && args[1] === 'list') return reply({ terminals });
    if (replies.fail) {
      return {
        code: 1,
        stdout: JSON.stringify({ ok: false, error: { code: replies.fail } }),
        stderr: '',
      };
    }
    return reply({ accepted: true });
  };
  return { run, calls };
}

describe('sessionsFromOrca', () => {
  it('maps states, joins agents to terminals and skips sleeping agents', () => {
    const sessions = sessionsFromOrca(
      [
        agent({}),
        agent({
          orcaSessionId: 's2',
          agent: 'codex',
          state: 'blocked',
          workspace: 'api',
          paneKey: 't2:l2',
          updatedAt: 300,
        }),
        agent({ orcaSessionId: 's3', state: 'done', paneKey: 'gone:gone' }),
      ],
      terminals,
    );
    expect(sessions.map((s) => [s.id, s.agent, s.status, s.detail])).toEqual([
      ['s2', 'codex', 'waiting', 'Needs your answer'],
      ['s1', 'claude', 'working', 'fix-cart-bug'],
    ]);
    expect(sessions[0]?.target).toEqual({ kind: 'orca', handle: 'term_b' });
    expect(sessionsFromOrca([agent({ state: 'done' })], terminals)[0]).toMatchObject({
      status: 'idle',
      detail: 'Done. All tests pass.',
      cwd: '/w/shop',
    });
  });

  it('names sessions by repository and workspace and hides long-idle ones', () => {
    const hour = 3_600_000;
    const list = (idleHours: number) =>
      sessionsFromOrca(
        [
          agent({ repo: 'shop', workspace: 'develop', state: 'done', updatedAt: 30 * hour }),
          agent({ orcaSessionId: 's2', paneKey: 't2:l2', state: 'done', updatedAt: 1 * hour }),
          agent({ orcaSessionId: 's3', paneKey: 't2:l2', state: 'working', updatedAt: 0 }),
        ],
        terminals,
        { idleHours, now: 40 * hour },
      ).map((s) => s.project);
    expect(list(0)).toEqual(['shop/develop', 'shop', 'shop']);
    // Old idle sessions go; working ones stay however old they are.
    expect(list(24)).toEqual(['shop/develop', 'shop']);
  });
});

describe('OrcaCli', () => {
  it('submits a prompt with Enter and sends keys as raw bytes', async () => {
    const { run, calls } = fakeOrca({ agents: [] });
    const cli = new OrcaCli('orca', run);
    expect(await cli.available()).toBe(true);
    await cli.submit({ kind: 'orca', handle: 'term_a' }, 'run tests\nplease');
    await cli.key({ kind: 'orca', handle: 'term_a' }, 'Escape');
    expect(calls.slice(1)).toEqual([
      [
        'terminal',
        'send',
        '--terminal',
        'term_a',
        '--text',
        'run tests please',
        '--enter',
        '--json',
      ],
      ['terminal', 'send', '--terminal', 'term_a', '--text', '\x1b', '--json'],
    ]);
  });

  it('turns error codes into readable messages', async () => {
    const cli = new OrcaCli('orca', fakeOrca({ agents: [], fail: 'agent_prompt_blocked' }).run);
    await expect(cli.submit({ kind: 'orca', handle: 'term_a' }, 'hi')).rejects.toThrow(
      'showing a menu',
    );
    const missing: Run = async () => ({ code: 127, stdout: '', stderr: 'ENOENT' });
    expect(await new OrcaCli('orca', missing).available()).toBe(false);
  });
});

describe('AgentService with Orca', () => {
  it('publishes sessions, sends prompts through Orca and notes finished turns', async () => {
    const replies = { agents: [agent({})] };
    const { run, calls } = fakeOrca(replies);
    const cli = new OrcaCli('orca', run);
    const source = new OrcaSource(cli);
    const store = new Store();
    const notes: string[] = [];
    const service = new AgentService(
      store,
      { kind: 'orca', source },
      new InputRouter(new Tmux('tmux', run), cli),
      { onNote: (text) => notes.push(text), now: () => 500 },
    );

    await source.refresh();
    const result = await service.sendPrompt({ id: 'p', label: 'Go', text: 'Continue.' }, undefined);
    expect(result).toEqual({ ok: true, message: 'Sent to shop' });
    expect(calls.at(-1)).toContain('Continue.');
    expect(store.state.sessions[0]).toMatchObject({
      id: 's1',
      status: 'working',
      detail: 'Continue.',
    });
    expect(store.state.sessions[0]).not.toHaveProperty('target');

    // Hook events are ignored while Orca is the source.
    expect(
      service.handleHook({ hook_event_name: 'SessionStart', session_id: 'x', cwd: '/x' }),
    ).toBeNull();
    expect(store.state.sessions).toHaveLength(1);

    // Orca's older report does not undo the local mark; a newer one replaces it.
    await source.refresh();
    expect(source.get('s1')?.detail).toBe('Continue.');
    replies.agents = [agent({ state: 'done', updatedAt: 900 })];
    expect(await source.refresh()).toEqual([
      { text: 'claude finished in shop: Done. All tests pass.' },
    ]);
    expect(source.get('s1')?.status).toBe('idle');

    expect(await service.respond('s1', 'approve')).toEqual({
      ok: false,
      message: 'Nothing to answer',
    });
    expect(notes).toEqual([]);
  });
});
