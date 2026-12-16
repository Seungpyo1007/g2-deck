import { describe, expect, it } from 'vitest';
import type { Run } from '../exec.ts';
import { Tmux } from './tmux.ts';

function fakeRun(code = 0, stdout = '') {
  const calls: string[][] = [];
  const run: Run = async (command, args) => {
    calls.push([command, ...args]);
    return { code, stdout, stderr: code ? "can't find pane" : '' };
  };
  return { run, calls };
}

describe('Tmux', () => {
  it('types the prompt literally on one line, then presses Enter', async () => {
    const { run, calls } = fakeRun();
    await new Tmux('tmux', run, async () => undefined).submit(
      { kind: 'tmux', pane: '%3', socket: '/tmp/sock' },
      'run tests\n  and fix; rm -rf $HOME',
    );
    expect(calls).toEqual([
      [
        'tmux',
        '-S',
        '/tmp/sock',
        'send-keys',
        '-t',
        '%3',
        '-l',
        '--',
        'run tests and fix; rm -rf $HOME',
      ],
      ['tmux', '-S', '/tmp/sock', 'send-keys', '-t', '%3', 'Enter'],
    ]);
  });

  it('reports tmux errors and refuses empty input', async () => {
    const tmux = new Tmux('tmux', fakeRun(1).run, async () => undefined);
    await expect(tmux.key({ kind: 'tmux', pane: '%3' }, 'Escape')).rejects.toThrow(
      "can't find pane",
    );
    await expect(
      new Tmux('tmux', fakeRun().run).submit({ kind: 'tmux', pane: '%3' }, ' \n '),
    ).rejects.toThrow('Nothing');
  });

  it('lists panes and distinguishes a missing binary from a dead server', async () => {
    expect(await new Tmux('tmux', fakeRun(0, '%1\n%2\n').run).panes('')).toEqual(
      new Set(['%1', '%2']),
    );
    expect(await new Tmux('tmux', fakeRun(1).run).panes('')).toEqual(new Set());
    expect(await new Tmux('tmux', fakeRun(127).run).panes('')).toBeNull();
  });
});
