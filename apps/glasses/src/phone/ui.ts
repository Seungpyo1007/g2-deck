import {
  PROMPT_LIMITS,
  formatDuration,
  type JournalDay,
  type Prompt,
  type TimelineEntry,
} from '@g2-deck/protocol';
import type { Connection } from '../net/connection.ts';
import { normalizeUrl, type SettingsStore } from '../net/settings.ts';
import type { RecorderStatus } from '../recorder/recorder.ts';
import { h, replace } from './dom.ts';
import './style.css';

export interface PhoneDeps {
  connection: Connection;
  settings: SettingsStore;
  /** Recorder status, or null when the app runs without the glasses bridge. */
  recorderStatus: () => RecorderStatus | null;
  onSettingsChanged: () => void;
}

const LINK_TEXT = {
  unconfigured: 'Not set up',
  connecting: 'Connecting',
  online: 'Connected',
  offline: 'Offline',
} as const;

const RECORDER_TEXT: Record<RecorderStatus, string> = {
  off: 'Off',
  paused: 'Paused',
  waiting: 'Waiting for the microphone',
  glasses: 'Recording from the glasses',
  phone: 'Recording from the phone',
};

function clockOf(entry: TimelineEntry): string {
  return /T(\d{2}:\d{2})/.exec(entry.start)?.[1] ?? '';
}

/** The settings page shown in the phone's WebView. */
export class PhoneUi {
  private readonly linkStatus = h('span', { class: 'status' });
  private readonly liveBox = h('div');
  private readonly sessionBox = h('div');
  private readonly promptBox = h('div');
  private readonly journalBox = h('div');
  private readonly promptNote = h('p', { class: 'note' });

  private drafts: Prompt[] | null = null;
  private days: string[] = [];
  private day: JournalDay | null = null;
  private journalNote = '';
  private audio: HTMLAudioElement | undefined;
  private audioUrl = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: PhoneDeps,
  ) {}

  mount(): void {
    replace(
      this.root,
      h('header', { class: 'top' }, h('h1', {}, 'G2 Deck'), this.linkStatus),
      this.connectionSection(),
      h('section', {}, h('h2', {}, 'Now'), this.liveBox),
      h('section', {}, h('h2', {}, 'Sessions on the glasses'), this.sessionBox),
      h('section', {}, h('h2', {}, 'Prompts'), this.promptBox, this.promptNote),
      h('section', {}, h('h2', {}, 'Journal'), this.journalBox),
    );
    this.update();
    this.renderJournal();
  }

  /** Refreshes everything that mirrors live state. */
  update(): void {
    const { connection } = this.deps;
    this.linkStatus.className = `status ${connection.status}`;
    this.linkStatus.textContent = LINK_TEXT[connection.status];
    this.renderLive();
    this.renderSessions();
    // Do not overwrite prompts the user is in the middle of editing.
    if (this.drafts === null) this.renderPrompts();
  }

  /** Loads the list of recorded days. Called whenever the link comes up. */
  async refreshJournal(): Promise<void> {
    try {
      const response = await this.deps.connection.http('/journal');
      if (!response.ok) return;
      this.days = ((await response.json()) as { days: string[] }).days;
      if (!this.day && this.days[0]) await this.openDay(this.days[0]);
      else this.renderJournal();
    } catch {
      // Shown as offline elsewhere.
    }
  }

  // --- Connection ---

  private connectionSection(): HTMLElement {
    const { settings, connection } = this.deps;
    const url = h('input', {
      id: 'bridge-url',
      type: 'url',
      inputmode: 'url',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'https://my-mac.my-tailnet.ts.net',
      value: settings.value.url,
    });
    const token = h('input', {
      id: 'bridge-token',
      type: 'password',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'Printed when the bridge starts',
      value: settings.value.token,
    });
    const save = async () => {
      await settings.update({ url: normalizeUrl(url.value), token: token.value.trim() });
      url.value = settings.value.url;
      connection.configure(settings.value.url, settings.value.token);
      this.deps.onSettingsChanged();
    };
    return h(
      'section',
      {},
      h('h2', {}, 'Bridge'),
      h('label', { for: 'bridge-url' }, 'Bridge URL'),
      url,
      h('label', { for: 'bridge-token' }, 'Access token'),
      token,
      h(
        'div',
        { class: 'row actions' },
        h('button', { class: 'primary', onclick: () => void save() }, 'Save and connect'),
      ),
    );
  }

  // --- Live state ---

  private renderLive(): void {
    const { connection, settings } = this.deps;
    const state = connection.state;
    const recorder = this.deps.recorderStatus();
    const track = state?.spotify.track;

    const toggleRecord = async () => {
      await settings.update({ record: !settings.value.record });
      this.deps.onSettingsChanged();
      this.update();
    };
    const togglePause = () =>
      void connection.send({ kind: 'journal.pause', paused: !state?.journal.paused });

    replace(
      this.liveBox,
      h(
        'div',
        { class: 'row between' },
        h(
          'div',
          {},
          h('strong', {}, 'Journal recording'),
          h(
            'p',
            { class: 'note' },
            recorder === null
              ? 'Open this page inside the Even app to record.'
              : `${RECORDER_TEXT[recorder]}. Speech today: ${formatDuration(state?.journal.todaySpeechSec ?? 0)}`,
          ),
        ),
        h(
          'button',
          { class: settings.value.record ? '' : 'primary', onclick: () => void toggleRecord() },
          settings.value.record ? 'Turn off' : 'Turn on',
        ),
      ),
      settings.value.record &&
        h(
          'div',
          { class: 'row actions' },
          h(
            'button',
            { onclick: togglePause, disabled: connection.status !== 'online' },
            state?.journal.paused ? 'Resume' : 'Pause',
          ),
        ),
      h(
        'p',
        { class: 'note' },
        'Recording captures people around you. Pause it where recording is not appropriate.',
      ),
      h(
        'p',
        { class: 'note' },
        !state
          ? 'No data from the bridge yet.'
          : !state.spotify.connected
            ? 'Spotify: not connected. Open the login link the bridge prints at startup.'
            : track
              ? `Spotify: ${track.title} - ${track.artist}`
              : 'Spotify: nothing playing',
      ),
    );
  }

  // --- Sessions ---

  /** One switch per session name; switched-off sessions never reach the glasses. */
  private renderSessions(): void {
    const { connection, settings } = this.deps;
    const hidden = settings.value.hidden;
    const live = new Map((connection.state?.sessions ?? []).map((s) => [s.project, s.status]));
    // Hidden sessions stay listed after they end, so they can be shown again.
    const names = [...new Set([...live.keys(), ...hidden])];

    const toggle = async (name: string, show: boolean) => {
      const rest = settings.value.hidden.filter((item) => item !== name);
      await settings.update({ hidden: show ? rest : [...rest, name] });
      this.deps.onSettingsChanged();
      this.renderSessions();
    };

    if (names.length === 0) {
      replace(this.sessionBox, h('p', { class: 'note' }, 'No agent sessions right now.'));
      return;
    }
    replace(
      this.sessionBox,
      ...names.map((name) =>
        h(
          'label',
          { class: 'row between session' },
          h(
            'span',
            {},
            h('strong', {}, name),
            h('span', { class: 'note' }, ` ${live.get(name) ?? 'not running'}`),
          ),
          h('input', {
            type: 'checkbox',
            checked: !hidden.includes(name),
            onchange: (event) => void toggle(name, (event.target as HTMLInputElement).checked),
          }),
        ),
      ),
      h('p', { class: 'note' }, 'Switched-off sessions are not shown on the glasses.'),
    );
  }

  // --- Prompts ---

  private renderPrompts(): void {
    const { connection } = this.deps;
    const prompts = this.drafts ?? connection.state?.prompts ?? [];
    const edit = (mutate: (list: Prompt[]) => void) => {
      this.drafts = (this.drafts ?? prompts).map((prompt) => ({ ...prompt }));
      mutate(this.drafts);
    };

    const rows = prompts.map((prompt, index) =>
      h(
        'div',
        { class: 'prompt' },
        h('label', {}, `Prompt ${index + 1} label`),
        h('input', {
          maxlength: PROMPT_LIMITS.label,
          value: prompt.label,
          oninput: (event) =>
            edit((list) => (list[index]!.label = (event.target as HTMLInputElement).value)),
        }),
        h('label', {}, 'Text sent to the agent'),
        h(
          'textarea',
          {
            maxlength: PROMPT_LIMITS.text,
            oninput: (event) =>
              edit((list) => (list[index]!.text = (event.target as HTMLTextAreaElement).value)),
          },
          prompt.text,
        ),
        h(
          'div',
          { class: 'row actions' },
          h(
            'button',
            {
              class: 'danger',
              onclick: () => {
                edit((list) => list.splice(index, 1));
                this.renderPrompts();
              },
            },
            'Remove',
          ),
        ),
      ),
    );

    replace(
      this.promptBox,
      ...rows,
      h(
        'div',
        { class: 'row actions' },
        h(
          'button',
          {
            disabled: prompts.length >= PROMPT_LIMITS.max,
            onclick: () => {
              edit((list) => list.push({ id: `p${Date.now().toString(36)}`, label: '', text: '' }));
              this.renderPrompts();
            },
          },
          'Add prompt',
        ),
        h(
          'button',
          {
            class: 'primary',
            disabled: this.drafts === null,
            onclick: () => void this.savePrompts(),
          },
          'Save prompts',
        ),
      ),
    );
  }

  private async savePrompts(): Promise<void> {
    if (!this.drafts) return;
    this.promptNote.className = 'note';
    try {
      const response = await this.deps.connection.http('/prompts', {
        method: 'PUT',
        body: JSON.stringify(this.drafts),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Bridge answered ${response.status}`);
      }
      this.drafts = null;
      this.promptNote.textContent = 'Saved.';
      this.renderPrompts();
    } catch (error) {
      this.promptNote.className = 'note error';
      this.promptNote.textContent =
        error instanceof TypeError
          ? 'Bridge unreachable.'
          : `Not saved: ${(error as Error).message}`;
    }
  }

  // --- Journal ---

  private async openDay(date: string): Promise<void> {
    this.journalNote = '';
    try {
      const response = await this.deps.connection.http(`/journal/${date}`);
      this.day = response.ok ? ((await response.json()) as JournalDay) : null;
    } catch {
      this.day = null;
      this.journalNote = 'Bridge unreachable.';
    }
    this.renderJournal();
  }

  private async summarize(date: string): Promise<void> {
    this.journalNote = 'Summarizing. This can take a minute.';
    this.renderJournal();
    try {
      const response = await this.deps.connection.http(`/journal/${date}/summarize`, {
        method: 'POST',
      });
      const body = (await response.json()) as JournalDay & { error?: string };
      if (response.ok) this.day = body;
      this.journalNote = response.ok ? '' : `Summary failed: ${body.error ?? response.status}`;
    } catch {
      this.journalNote = 'Bridge unreachable.';
    }
    this.renderJournal();
  }

  private async play(date: string, entry: TimelineEntry): Promise<void> {
    if (!entry.audio) return;
    try {
      const response = await this.deps.connection.http(`/journal/${date}/${entry.audio}`);
      if (!response.ok) throw new Error(String(response.status));
      this.audio?.pause();
      if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
      this.audioUrl = URL.createObjectURL(await response.blob());
      this.audio = new Audio(this.audioUrl);
      this.audio.currentTime = (entry.offsetMs ?? 0) / 1000;
      await this.audio.play();
    } catch {
      this.journalNote = 'Could not play this recording.';
      this.renderJournal();
    }
  }

  private renderJournal(): void {
    if (this.days.length === 0) {
      replace(this.journalBox, h('p', { class: 'note' }, this.journalNote || 'No recordings yet.'));
      return;
    }
    const day = this.day;
    const picker = h(
      'select',
      {
        'aria-label': 'Day',
        onchange: (event) => void this.openDay((event.target as HTMLSelectElement).value),
      },
      ...this.days.map((date) => h('option', { value: date, selected: date === day?.date }, date)),
    );
    replace(
      this.journalBox,
      h(
        'div',
        { class: 'row between' },
        picker,
        day &&
          h(
            'button',
            { onclick: () => void this.summarize(day.date) },
            day.summary ? 'Summarize again' : 'Summarize',
          ),
      ),
      this.journalNote && h('p', { class: 'note' }, this.journalNote),
      day?.summary && h('p', { class: 'summary' }, day.summary),
      day &&
        h(
          'ul',
          { class: 'timeline' },
          ...day.entries.map((entry) =>
            h(
              'li',
              {},
              h('time', {}, clockOf(entry)),
              h('div', {}, h('div', { class: 'kind' }, entry.type), entry.text),
              entry.audio
                ? h(
                    'button',
                    {
                      'aria-label': `Play ${clockOf(entry)}`,
                      onclick: () => void this.play(day.date, entry),
                    },
                    'Play',
                  )
                : h('span', {}),
            ),
          ),
        ),
      day && day.entries.length === 0 && h('p', { class: 'note' }, 'Nothing recorded on this day.'),
    );
  }
}
