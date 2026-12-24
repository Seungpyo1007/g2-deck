# G2 Deck Specification

Status: draft. Items marked **[verify on device]** depend on behaviour the Even Hub documentation
does not define and must be confirmed on real hardware before they are relied on.

## 1. Purpose

G2 Deck is a single Even Hub app for Even G2 glasses and the R1 ring that puts several everyday
tools on one heads-up display:

- **Music** – what is playing on Spotify, with playback and volume control.
- **Agents** – up to six fixed prompts that can be sent to a running coding-agent session with one
  tap, the state of those sessions, and approval when one asks. Sessions come from Orca or from
  Claude Code hooks.
- **Walk** – step count, distance and pace.
- **Journal** – an all-day audio journal: speech is recorded, transcribed and stored as a daily
  timeline, and yesterday's summary is shown the first time the app is opened each day.

It is a personal tool. It needs a companion server (the _bridge_) running on your own computer.

## 2. System overview

```
[G2 / R1] <-- BLE --> [Phone: Even app WebView running apps/glasses]
                              |
                              |  HTTPS + WebSocket over Tailscale
                              v
                      [Computer: apps/bridge]
                         |- Spotify Web API
                         |- agent sessions: Orca, or Claude Code hooks + tmux
                         |- step ingest endpoint
                         `- journal: audio -> Opus archive -> speech-to-text -> daily summary
```

| Component           | Runs on         | Responsibility                                                     |
| ------------------- | --------------- | ------------------------------------------------------------------ |
| `apps/glasses`      | Phone (WebView) | Glasses UI, input handling, phone settings page, audio/GPS capture |
| `apps/bridge`       | Computer        | Source of truth for state, integrations, journal storage           |
| `packages/protocol` | Both            | Message schemas and shared pure logic                              |

The bridge owns all state. The glasses app is a thin client: on every (re)connection it receives a
full snapshot, so a suspended or restarted WebView recovers by reconnecting.

A connection attempt that has not opened within 10 seconds is dropped and retried, since a phone
that changes networks can leave an attempt hanging. Both sides log every connect and disconnect
with the time, so a dropped link can be traced afterwards.

## 3. Platform constraints

These come from the Even Hub SDK (0.0.16) and shape the design.

- Display: the app draws on a 576 x 288 canvas, 4-bit greyscale. This is the whole drawable area;
  nothing an app does makes it larger. A page holds text, list and image containers (at most 4
  image and 8 other containers). One built-in font, 27 px per line, no size or alignment control.
  Brightness is set per text container.
- Exactly one container per page captures input.
- Gestures: tap, double tap, swipe up, swipe down, long press. The ring and the temple touchpads
  produce the same events.
- A swipe scrolls the capturing container inside the firmware. The app is told only when a
  boundary is hit, so there is no continuous dial; adjustable values use explicit menu items (for
  example `Vol +` / `Vol -`).
- The firmware list container moves its own selection, but it cannot be styled or updated in
  place: changing an item rebuilds the page (visible flicker) and resets the selection. Text can
  be updated in place without flicker.
- An image container is at most 288 x 144 (four per page), and a full-canvas refresh takes about
  0.8 s, so images are used only for small icons that rarely change.
- The firmware font has no emoji. It does have block, arrow and shape glyphs (`▶ △ ▽ ● ○ ▲`).
- Double tap on the root page must open the system exit dialog (`shutDownPageContainer(1)`).
- The SDK has no step counter and no speech-to-text. It provides phone GPS and raw microphone PCM
  (16 kHz, 16-bit, mono) from the glasses or the phone.
- Network requests must match the `network` whitelist in `app.json` **and** pass CORS.
- Apps cannot launch themselves. Capture (audio, GPS) runs only while the app is running; Android
  may suspend the WebView in the background.

## 4. Glasses UI

### 4.1 Menus and input

Menus are drawn by the app as text; the firmware list container is not used. A menu is two text
containers side by side: a narrow one holding the cursor (`▶`) and one holding the labels. Input
is captured by an empty full-screen text container behind everything else. Because it has nothing
to scroll, every swipe hits its boundary at once and is reported, so one swipe moves the cursor
one item. **[verify on device]**

This is what the design gains over the firmware list:

- The full width is usable: no list frame, scroll bar or fixed row style.
- Moving the cursor or changing the items is an in-place text update. Menu screens never rebuild
  and never flicker while they are open.
- The cursor belongs to the app. It stays on the same item when items appear or disappear around
  it, and it wraps from the last item to the first and back.
- A menu longer than the screen scrolls with the cursor; `△` and `▽` in the cursor column mark
  that there is more above or below.

The map is identical for the ring and the temple touchpads.

| Gesture    | Menu screen                                          | Text screen          |
| ---------- | ---------------------------------------------------- | -------------------- |
| Swipe      | Move the cursor                                      | Previous / next page |
| Tap        | Activate the item under the cursor                   | Screen action        |
| Double tap | Back (exit dialog on Home)                           | Back                 |
| Long press | Toggle play/pause, any screen **[verify on device]** | same                 |
| Triple tap | Sleep: turn the display off, any screen              | same                 |

Long press reaches the app only when the system does not claim it for its own menu.

The firmware has no triple tap, so the app counts taps itself: a tap counts one, a double tap two.
Taps are held for 450 ms to see whether more follow; three within that time put the glasses to
sleep, otherwise the held tap or double tap is handled as usual. Every tap therefore acts 450 ms
after the finger lifts. **[verify on device: how the firmware reports three quick taps]**

While asleep the app shows an empty page, so every pixel is off, and stops sending updates.
Recording, the bridge connection and the walk keep running. Any gesture wakes the display and is
not handled further.

### 4.2 Screens

**Home (root): the deck.** Everything is on one page, and sending a prompt takes one tap.

- First line: clock on the left; on the right the battery of the glasses and of the ring, each as
  a device icon, a battery gauge and the percentage (`+` while charging). A device appears once it
  has reported its battery.
- Second line: the target session, prefixed with its state mark (`●` working, `○` idle, `▲`
  waiting).
- Third line (dim): the session's latest activity. The outcome of the last action and connection
  problems appear here for a few seconds, in the line of sight.
- The action menu on the left, six rows. In order:
  1. `Approve` and `Deny`, only while a session waits for an answer.
  2. The fixed prompts. A tap sends the prompt to the target session.
  3. `Change target`, when more than one session takes input. It opens a menu of the sessions,
     busy ones first, starting on the current target; a tap picks one and returns.
  4. `Play / Pause`.
  5. `More`, which opens the detail screens.
- Ambient values (dim) beside the menu, each marked by an icon instead of a label: track and
  artist (note), steps or the running walk (footprints), speech recorded today (microphone), and
  the date. A value that is empty takes no row.

The cursor starts on the first prompt. While a session waits, the first line reads
`▲ <workspace> needs you` and the second line shows what it asks. The cursor does not move to
`Approve` by itself, so a tap that was already on its way never becomes an approval; `Approve` is
directly above the prompts.

Dim and bright text are separate containers because brightness is set per container, not per
line. Lines are shortened to fit so nothing wraps.

**Target session.** Prompts go to one session, shown in the first line. It starts as the most
recently active session that takes input and then stays fixed until the wearer switches it or the
session ends, so a prompt never lands in whichever session happened to report last. Opening a
session from the Agents screen also makes it the target.

**More.** Menu: `Agents`, `Music`, `Walk`, `Journal`.

**Music.** Top text: track, artist, progress, volume. Menu: `Play/Pause`, `Next`, `Previous`,
`Vol +`, `Vol -`. Volume changes by 10 points. If the active Spotify device does not support
remote volume, the volume line says so and the volume items report it when tapped.

**Agents.** Menu of sessions (`<state mark> <workspace>`), most recently active first. Tap opens the
session screen. With no sessions the screen is text only.

**Session.** Top text: workspace, agent, state, last event. Menu: `Approve` and `Deny` while the
session waits, then the prompts.

**Walk.** Text only. Today's steps (when a step source is configured), and for the current walk:
elapsed time, distance, pace. Tap starts and stops a walk. A finished walk is added to the journal
timeline.

**Journal.** Top text: recording state and today's recorded speech time. Menu: `Yesterday`,
`Today so far`, `Pause recording` / `Resume recording`.

**Reader.** Paged text used for summaries. Tap or swipe shows the next page; after the last page it returns.
Double tap returns immediately.

### 4.3 Morning brief

On the first launch of a day, once the bridge has delivered yesterday's summary and the glasses are
worn, the Reader opens with the brief before Home. The date of the last brief shown is stored on
the phone so it appears once per day.

### 4.4 Empty and error states

The glasses never show a blank page. Without bridge settings Home shows setup instructions; while
disconnected it shows `Bridge offline` and keeps the last known values, and the deck menu starts
with `Reconnect`, which retries at once instead of waiting for the next attempt. The app also
retries at once when the phone reports that its network is back. Walk's GPS tracking works without
the bridge.

### 4.5 Icons

Icons are pixel art in a 24 x 24 box with strokes of at least 2 px, drawn by the app on a canvas,
reduced to lit / unlit pixels and sent to an image container. A picture is sent again only when
what it shows changes (for example a battery percentage), and after a page rebuild.

The ring's battery is taken from device status updates whose serial number is not the glasses'.
On the tested device (SDK 0.0.16) the Even app reports only the glasses, so the ring is not shown;
it appears without further changes if such a status starts to arrive.

### 4.6 Text

Text outside the firmware font is dropped by the glasses. Whether Hangul renders is
**[verify on device]**; if it does not, titles are drawn into an image container as a fallback.

## 5. Phone settings page

The WebView page shown in the Even app is the settings UI:

- Bridge URL and access token, with connection status.
- Recording on/off and microphone state.
- A switch per agent session. Sessions switched off are not shown on the glasses at all; the
  choice is stored on the phone by session name, so it survives restarts of the agent.
- Prompt editor (1-6 prompts: label and text).
- Spotify connection status.
- Journal browser: days, timeline entries, audio playback, summary.

## 6. Bridge

### 6.1 Configuration

Stored in `~/.config/g2-deck/` (override with `G2DECK_CONFIG_DIR`):

| File           | Content                                                 |
| -------------- | ------------------------------------------------------- |
| `config.json`  | port, access token, Spotify client ID, journal settings |
| `prompts.json` | the fixed prompts                                       |
| `spotify.json` | Spotify tokens                                          |

The bridge listens on `127.0.0.1` only. It is exposed to the phone with `tailscale serve`, which
provides HTTPS inside the tailnet.

### 6.2 Authentication

A random access token is generated on first start. Every request except `GET /health` and the
Spotify OAuth callback requires it, as `Authorization: Bearer <token>` or, for WebSocket and media
URLs, a `token` query parameter.

### 6.3 HTTP API

| Method | Path                         | Purpose                                    |
| ------ | ---------------------------- | ------------------------------------------ |
| GET    | `/health`                    | Liveness                                   |
| GET    | `/state`                     | Current snapshot                           |
| POST   | `/command`                   | Execute a command (same as over WebSocket) |
| GET    | `/prompts`                   | Read prompts                               |
| PUT    | `/prompts`                   | Replace prompts                            |
| POST   | `/hooks/claude`              | Claude Code hook events                    |
| POST   | `/ingest/steps`              | Step count for a date                      |
| GET    | `/spotify/login`             | Start Spotify authorization                |
| GET    | `/spotify/callback`          | OAuth redirect target                      |
| GET    | `/journal`                   | List recorded days                         |
| GET    | `/journal/:date`             | Timeline and summary of a day              |
| POST   | `/journal/:date/summarize`   | (Re)generate a summary                     |
| GET    | `/journal/:date/audio/:file` | Audio file                                 |

### 6.4 WebSocket

`GET /ws?token=...`

Server to client (JSON text frames):

- `{ "type": "state", "state": State }` – full snapshot, sent on connect, after every change,
  and at least every 20 seconds so a client can detect a dead connection.
- `{ "type": "result", "id": string, "ok": boolean, "message"?: string }` – command outcome.

Client to server:

- JSON text frame `{ "type": "command", "id": string, "command": Command }`.
- Binary frame: one audio chunk (section 9.2).

The schemas are defined in `packages/protocol`.

### 6.5 Commands

| Command         | Fields                                                 | Effect                                  |
| --------------- | ------------------------------------------------------ | --------------------------------------- |
| `spotify`       | `action`: toggle, next, previous, volumeUp, volumeDown | Control playback                        |
| `agent.prompt`  | `promptId`, `sessionId?`                               | Type a prompt into a session and submit |
| `agent.respond` | `sessionId`, `decision`: approve, deny                 | Answer a waiting session                |
| `journal.pause` | `paused`                                               | Pause or resume recording               |
| `walk.log`      | `startedAt`, `endedAt`, `distanceM`, `steps?`          | Add a walk to the timeline              |

## 7. Spotify

- Authorization Code flow with PKCE; no client secret. Redirect URI
  `http://127.0.0.1:<port>/spotify/callback`.
- Scopes: `user-read-playback-state`, `user-modify-playback-state`,
  `user-read-currently-playing`.
- Playback state is polled every 3 seconds while at least one client is connected, and once right
  after each command.
- Controlling playback requires Spotify Premium.

## 8. Agents

A session is one coding agent running in a terminal. Each has an agent name (`claude`, `codex`,
...), a workspace name, and a state:

| State     | Meaning                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| `idle`    | Finished; waiting for the next prompt                                         |
| `working` | Processing a prompt                                                           |
| `waiting` | Blocked until the user answers (a permission or plan approval, or a question) |

### 8.1 Session sources

`agents.source` in `config.json` selects where sessions come from.

- `orca` – every agent the Orca app runs in an open terminal, read by polling `orca agent list` and
  `orca terminal list` every 3 seconds. No hooks are needed and any agent works. Input is sent with
  `orca terminal send`.
- `hooks` – Claude Code sessions, reported by hooks through `scripts/claude-hook.sh`. Input goes
  through tmux, or through Orca when the session runs in an Orca terminal.
- `auto` (default) – `orca` when the Orca app is running at bridge start, otherwise `hooks`.

With `orca` as the source, hook events are accepted and ignored so sessions are not listed twice.
Orca reports `blocked` and `waiting`; both map to `waiting`. Sleeping agents (no open terminal) are
not listed, and neither are sessions that have been idle for more than `agents.idleHours` (default
24; 0 lists all). A session is named `<repository>/<workspace>`, or just the repository when both
are the same.

With `hooks`, a session is removed when it ends or when its tmux pane no longer exists.

### 8.2 Sending input

A prompt is typed into the session's terminal and submitted with Enter. Line breaks in a prompt are
replaced by spaces. `Approve` sends Enter (agent menus open with the affirmative option selected)
and `Deny` sends Escape. Sessions without a known terminal are shown but cannot receive input.

Orca refuses a prompt while the agent shows a menu; the glasses then say that the menu must be
answered first.

### 8.3 Prompts

One to six prompts, each `{ id, label, text }`. Labels are at most 40 characters (they are menu
items on the glasses); text is at most 2000 characters. Prompts are the main interaction and are
listed first on Home.

## 9. Journal

### 9.1 Capture

- Recording is off until it is turned on in the phone settings page; the choice is remembered.
- The glasses microphone is used while the glasses are worn, the phone microphone otherwise.
- Capture restarts when the app returns to the foreground and when no audio has arrived for 10
  seconds while recording is on.
- A voice activity detector on the phone drops silence, so only speech (plus short padding) is
  uploaded.
- While the bridge is unreachable, chunks are buffered on the phone (bounded) and uploaded after
  reconnecting.
- Recording can be paused from the glasses and from the phone. The recording state is always
  visible on Home.

### 9.2 Audio chunk frame

```
byte 0        source: 0 = glasses, 1 = phone
bytes 1..8    capture start time, milliseconds since the Unix epoch, float64 little endian
bytes 9..     PCM, 16 kHz, signed 16-bit little endian, mono
```

### 9.3 Storage

```
<journal dir>/
  2026-12-04/
    audio/093000.opus     speech audio, kept permanently
    timeline.jsonl        one entry per line
    summary.md            daily summary
    brief.txt             short summary for the glasses
```

The default journal directory is `~/G2Deck/journal`. Days use the computer's local time zone.

Chunks are grouped into segments of at most five minutes. A segment also ends when the source
changes, the day changes, or no chunk has arrived for 30 seconds. Because silence is skipped, each
segment keeps a map from audio offset to wall-clock time so transcript entries carry real times.

### 9.4 Timeline entries

```json
{
  "start": "2026-12-04T09:30:12.000+09:00",
  "end": "2026-12-04T09:30:19.500+09:00",
  "type": "speech",
  "text": "...",
  "source": "glasses",
  "audio": "audio/093000.opus",
  "offsetMs": 0
}
```

`type` is one of `speech`, `music` (track started), `agent` (prompt sent, turn finished), `walk`.

### 9.5 Transcription

Speech-to-text runs on the computer with whisper.cpp behind a small interface so the engine can be
replaced. Segments are transcribed one at a time in the background.

### 9.6 Summary

After 04:00, or on request, the previous day's timeline is summarised by a local command (default
`claude -p`) into `summary.md` and a brief of at most 900 characters for the glasses.

### 9.7 Privacy

The journal records people near the wearer. Laws on recording conversations differ by country, and
recording conversations you are not part of is illegal in many places. The pause control exists for
this reason. Journal data never leaves the computer and must not be committed to any repository.

## 10. Steps

`POST /ingest/steps` with `{ "date": "YYYY-MM-DD", "steps": number }`. The phone sends this
periodically with an OS automation (Shortcuts on iOS, Health Connect based automation on Android);
see `docs/SETUP.md`.

## 11. Manifest

`apps/glasses/app.json` is generated from `app.template.json` and `BRIDGE_ORIGIN`, because the
bridge origin differs per user and must not be committed. Permissions: `network`, `location`,
`g2-microphone`, `phone-microphone`.

## 12. Out of scope

- Publishing to the Even Hub store.
- Audio output, notifications, or running without the companion bridge (except Walk).
