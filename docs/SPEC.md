# G2 Deck Specification

Status: draft. Items marked **[verify on device]** depend on behaviour the Even Hub documentation
does not define and must be confirmed on real hardware before they are relied on.

## 1. Purpose

G2 Deck is a single Even Hub app for Even G2 glasses and the R1 ring that puts several everyday
tools on one heads-up display:

- **Music** – what is playing on Spotify, with playback and volume control.
- **Claude** – the state of Claude Code sessions running on your computer, permission approval,
  and up to six fixed prompts that can be sent to a running session with one tap.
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
                         |- Claude Code hooks (in) / tmux send-keys (out)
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

## 3. Platform constraints

These come from the Even Hub SDK (0.0.16) and shape the design.

- Display: 576 x 288, 4-bit greyscale. A page holds text, list and image containers (at most 4
  image and 8 other containers). No font, size or alignment control.
- Exactly one container per page captures input.
- Gestures: tap, double tap, swipe up, swipe down, long press. The ring and the temple touchpads
  produce the same events.
- Swipes move the list selection inside the firmware. The app is told only when a boundary is hit,
  so there is no continuous dial; adjustable values use explicit list items (for example
  `Vol +` / `Vol -`).
- A list cannot be updated in place; changing it rebuilds the page (visible flicker). Text can be
  updated in place without flicker. Therefore live values are text and menus are lists.
- Double tap on the root page must open the system exit dialog (`shutDownPageContainer(1)`).
- The SDK has no step counter and no speech-to-text. It provides phone GPS and raw microphone PCM
  (16 kHz, 16-bit, mono) from the glasses or the phone.
- Network requests must match the `network` whitelist in `app.json` **and** pass CORS.
- Apps cannot launch themselves. Capture (audio, GPS) runs only while the app is running; Android
  may suspend the WebView in the background.

## 4. Glasses UI

### 4.1 Input map

The map is identical for the ring and the temple touchpads.

| Gesture    | List screen                                          | Text screen       |
| ---------- | ---------------------------------------------------- | ----------------- |
| Swipe      | Move selection (firmware)                            | Scroll (firmware) |
| Tap        | Activate selected item                               | Screen action     |
| Double tap | Back (exit dialog on Home)                           | Back              |
| Long press | Toggle play/pause, any screen **[verify on device]** | same              |

Long press reaches the app only when the system does not claim it for its own menu.

### 4.2 Screens

**Home (root).** Left: list `Music`, `Claude`, `Prompts`, `Walk`, `Journal`. Right: live summary
text – current track, Claude session counts, steps, recording state, bridge connection state.

**Music.** Top text: track, artist, progress, volume. List: `Play/Pause`, `Next`, `Previous`,
`Vol +`, `Vol -`. Volume changes by 10 points. If the active Spotify device does not support
remote volume, the volume line says so and the volume items report it when tapped.

**Claude.** List of sessions (`<state mark> <project name>`), most recently active first. Tap opens
the session screen. With no sessions the screen is text only.

**Session / Prompts.** Top text: project, state, last event. List: `Approve` and `Deny` while the
session waits for a permission decision, then the configured prompts. Tap sends. `Prompts` on Home
opens this screen for the most recently active session.

**Walk.** Text only. Today's steps (when a step source is configured), and for the current walk:
elapsed time, distance, pace. Tap starts and stops a walk. A finished walk is added to the journal
timeline.

**Journal.** Top text: recording state and today's recorded speech time. List: `Yesterday`,
`Today so far`, `Pause recording` / `Resume recording`.

**Reader.** Paged text used for summaries. Tap shows the next page; after the last page it returns.
Double tap returns immediately.

### 4.3 Morning brief

On the first launch of a day, once the bridge has delivered yesterday's summary and the glasses are
worn, the Reader opens with the brief before Home. The date of the last brief shown is stored on
the phone so it appears once per day.

### 4.4 Empty and error states

The glasses never show a blank page. Without bridge settings Home shows setup instructions; while
disconnected it shows `Bridge offline` and keeps the last known values. Walk's GPS tracking works
without the bridge.

### 4.5 Text

Text outside the firmware font is dropped by the glasses. Whether Hangul renders is
**[verify on device]**; if it does not, titles are drawn into an image container as a fallback.

## 5. Phone settings page

The WebView page shown in the Even app is the settings UI:

- Bridge URL and access token, with connection status.
- Recording on/off and microphone state.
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

| Command          | Fields                                                 | Effect                                  |
| ---------------- | ------------------------------------------------------ | --------------------------------------- |
| `spotify`        | `action`: toggle, next, previous, volumeUp, volumeDown | Control playback                        |
| `claude.prompt`  | `promptId`, `sessionId?`                               | Type a prompt into a session and submit |
| `claude.respond` | `sessionId`, `decision`: approve, deny                 | Answer a permission request             |
| `journal.pause`  | `paused`                                               | Pause or resume recording               |
| `walk.log`       | `startedAt`, `endedAt`, `distanceM`, `steps?`          | Add a walk to the timeline              |

## 7. Spotify

- Authorization Code flow with PKCE; no client secret. Redirect URI
  `http://127.0.0.1:<port>/spotify/callback`.
- Scopes: `user-read-playback-state`, `user-modify-playback-state`,
  `user-read-currently-playing`.
- Playback state is polled every 3 seconds while at least one client is connected, and once right
  after each command.
- Controlling playback requires Spotify Premium.

## 8. Claude Code

### 8.1 Session tracking

Claude Code hooks run `scripts/claude-hook.sh`, which forwards the hook payload together with the
tmux pane of the session to `POST /hooks/claude`. The bridge keeps one record per session:

| State     | Meaning                            | Entered on                      |
| --------- | ---------------------------------- | ------------------------------- |
| `idle`    | Waiting for the user's next prompt | session start, turn finished    |
| `working` | Processing a prompt                | prompt submitted, tool activity |
| `waiting` | Blocked on a permission decision   | permission request              |

A session is removed when it ends or when its tmux pane no longer exists.

### 8.2 Sending input

Prompts are typed into the session's tmux pane with `tmux send-keys -l` and submitted with Enter.
Line breaks in a prompt are replaced by spaces. Sessions that are not running inside tmux are shown
but cannot receive input.

### 8.3 Prompts

One to six prompts, each `{ id, label, text }`. Labels are at most 40 characters (they are list
items on the glasses); text is at most 2000 characters.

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

`type` is one of `speech`, `music` (track started), `claude` (session started, prompt sent, turn
finished), `walk`.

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
