import { describe, expect, it } from 'vitest';
import { SessionTracker, type HookPayload } from './sessions.ts';

const base = { session_id: 's1', cwd: '/Users/me/code/shop', tmux_pane: '%3' };
const hook = (name: string, extra: Partial<HookPayload> = {}): HookPayload => ({
  hook_event_name: name,
  ...base,
  ...extra,
});

describe('SessionTracker', () => {
  it('follows a turn from prompt to completion', () => {
    const tracker = new SessionTracker();
    tracker.apply(hook('SessionStart'), 1);
    expect(tracker.snapshot()[0]).toMatchObject({
      project: 'shop',
      status: 'idle',
      controllable: true,
    });

    tracker.apply(hook('UserPromptSubmit', { prompt: 'fix the\ncart bug' }), 2);
    expect(tracker.snapshot()[0]).toMatchObject({ status: 'working', detail: 'fix the cart bug' });

    tracker.apply(
      hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: '/a/b/cart.ts' } }),
      3,
    );
    expect(tracker.snapshot()[0]?.detail).toBe('Edit cart.ts');

    tracker.apply(
      hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } }),
      4,
    );
    expect(tracker.snapshot()[0]).toMatchObject({
      status: 'waiting',
      detail: 'Allow Bash: npm test?',
    });

    tracker.apply(hook('PostToolUse', { tool_name: 'Bash' }), 5);
    expect(tracker.snapshot()[0]?.status).toBe('working');

    const note = tracker.apply(hook('Stop', { last_assistant_message: 'All tests pass.' }), 6);
    expect(tracker.snapshot()[0]).toMatchObject({
      status: 'idle',
      detail: 'All tests pass.',
      updatedAt: 6,
    });
    expect(note?.text).toContain('All tests pass.');
  });

  it('creates a session from any event and removes it on SessionEnd', () => {
    const tracker = new SessionTracker();
    tracker.apply(hook('PreToolUse', { tool_name: 'Read' }), 1);
    expect(tracker.snapshot()).toHaveLength(1);
    tracker.apply(hook('SessionEnd'), 2);
    expect(tracker.snapshot()).toHaveLength(0);
  });

  it('only escalates a permission notification when not already waiting', () => {
    const tracker = new SessionTracker();
    tracker.apply(
      hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } }),
      1,
    );
    tracker.apply(
      hook('Notification', { notification_type: 'permission_prompt', message: 'Needs permission' }),
      2,
    );
    expect(tracker.snapshot()[0]?.detail).toBe('Allow Bash: ls?');
    tracker.apply(hook('Notification', { notification_type: 'idle_prompt' }), 3);
    expect(tracker.snapshot()[0]?.status).toBe('waiting');
  });

  it('picks the most recent controllable session as the default target', () => {
    const tracker = new SessionTracker();
    tracker.apply(hook('SessionStart'), 1);
    tracker.apply({ hook_event_name: 'SessionStart', session_id: 's2', cwd: '/x/api' }, 5);
    expect(tracker.list()[0]?.id).toBe('s2');
    expect(tracker.defaultTarget()?.id).toBe('s1');
    expect(tracker.snapshot()[0]).not.toHaveProperty('target');
    expect(tracker.snapshot()[0]?.agent).toBe('claude');
    tracker.apply(hook('SessionStart', { session_id: 's3', orca_terminal: 'term_x' }), 9);
    expect(tracker.get('s3')?.target).toEqual({ kind: 'orca', handle: 'term_x' });
  });

  it('prunes sessions whose pane is gone, keeping unknown servers', () => {
    const tracker = new SessionTracker();
    tracker.apply(hook('SessionStart'), 1);
    tracker.apply(
      hook('SessionStart', { session_id: 's2', tmux_pane: '%9', tmux_socket: '/tmp/other' }),
      1,
    );
    expect(tracker.prune(new Map([['', new Set(['%1'])]]), 2)).toBe(true);
    expect(tracker.snapshot().map((s) => s.id)).toEqual(['s2']);
    expect(tracker.prune(new Map(), 13 * 60 * 60 * 1000)).toBe(true);
    expect(tracker.snapshot()).toHaveLength(0);
  });
});
