# Setup

This guide takes you from a fresh clone to a working G2 Deck. Each integration is optional; skip
the sections you do not need.

## 1. Prerequisites

| Tool                         | Needed for                 | Install (macOS)                            |
| ---------------------------- | -------------------------- | ------------------------------------------ |
| Node.js 22.13+               | everything                 | `brew install node`                        |
| Tailscale (computer + phone) | phone to bridge connection | <https://tailscale.com/download>           |
| Orca, or tmux                | sending prompts to agents  | Orca app, or `brew install tmux`           |
| whisper.cpp, ffmpeg          | journal                    | `brew install whisper-cpp ffmpeg`          |
| Even Hub developer account   | loading the app            | sign in at <https://hub.evenrealities.com> |

```sh
npm install
cp .env.example .env
```

## 2. Bridge

```sh
npm run dev:bridge
```

On first start the bridge creates `~/.config/g2-deck/config.json` with a random access token and
prints it. It listens on `127.0.0.1:8787` only.

Expose it to your tailnet over HTTPS:

```sh
tailscale serve --bg 8787
tailscale serve status      # shows https://<machine>.<tailnet>.ts.net
```

Put that origin in `.env` as `BRIDGE_ORIGIN`. Check it from the phone's browser:
`https://<machine>.<tailnet>.ts.net/health` should answer `{"ok":true}`.

Settings you can change in `config.json`:

| Key                    | Default                                            | Meaning                                  |
| ---------------------- | -------------------------------------------------- | ---------------------------------------- |
| `port`                 | `8787`                                             | Local port                               |
| `spotifyClientId`      | empty                                              | Or set `SPOTIFY_CLIENT_ID`               |
| `tmuxBin`              | detected                                           | Path to tmux                             |
| `agents.source`        | `auto`                                             | `auto`, `orca` or `hooks` (section 5)    |
| `agents.orcaBin`       | `orca`                                             | Orca command                             |
| `agents.idleHours`     | `24`                                               | Hide Orca sessions idle longer (0 = all) |
| `journal.dir`          | `~/G2Deck/journal`                                 | Where recordings are stored              |
| `journal.language`     | `auto`                                             | Speech language, e.g. `ko` or `en`       |
| `journal.whisperBin`   | `whisper-cli`                                      | whisper.cpp command                      |
| `journal.whisperModel` | `~/.config/g2-deck/models/ggml-large-v3-turbo.bin` | Model file                               |
| `journal.summarizer`   | `claude -p` with hooks disabled                    | Command that writes the daily summary    |
| `journal.summaryHour`  | `4`                                                | Hour after which yesterday is summarised |

## 3. Glasses app

### Simulator

```sh
npm run dev:glasses
npm run sim -w @g2-deck/glasses
```

To connect the simulator to a local bridge without typing, open
`http://localhost:5173/?bridge=http://127.0.0.1:8787&token=<token>` as the simulator target.

### Real glasses (development)

1. Sign in at <https://hub.evenrealities.com>, then force-quit and reopen the Even app. A developer
   section appears in the Even Hub tab.
2. With the phone and computer on the same Wi-Fi, run `npm run dev:glasses` and, in another
   terminal, `npm run qr -w @g2-deck/glasses`.
3. In the Even app choose **Scan QR** and scan the code.
4. On the phone page that opens, enter the bridge URL and access token and tap **Save and connect**.

A sideloaded dev build stops when the WebView goes to the background, so use a packaged build for
everyday use.

### Packaged build

```sh
npm run pack -w @g2-deck/glasses        # writes apps/glasses/g2-deck.ehpk
cd apps/glasses
npx evenhub login
npx evenhub create g2-deck.ehpk --name "G2 Deck" --tagline "Music, sessions, walks and a journal"
```

`pack` generates `app.json` from `app.template.json` and `BRIDGE_ORIGIN`, because the network
whitelist must contain your own bridge origin. For later versions bump the version in
`apps/glasses/package.json` and use `npx evenhub upload g2-deck.ehpk -m "<what changed>"`.

## 4. Spotify

Playback control requires Spotify Premium.

1. Create an app at <https://developer.spotify.com/dashboard>.
2. Add the redirect URI `http://127.0.0.1:8787/spotify/callback` and enable the Web API.
3. Put the client ID in `.env` as `SPOTIFY_CLIENT_ID` and restart the bridge.
4. Open the login link the bridge prints, in a browser on the computer that runs the bridge.

Volume can only be changed on devices that allow it; phones playing through Spotify usually do not.

## 5. Agents

The bridge needs to know which agent sessions are running and how to type into them. There are two
sources; `agents.source` in `config.json` picks one (`auto`, `orca` or `hooks`).

### Orca (default when Orca is running)

Nothing to set up. If the Orca app is running when the bridge starts, the bridge lists every agent
Orca runs in an open terminal (Claude Code, Codex and others) and types prompts into them with the
`orca` command line. The bridge log shows `agents   Orca`.

If `orca` is not on the PATH of the shell that starts the bridge, set `agents.orcaBin` to its full
path.

### Claude Code hooks

Without Orca, the bridge learns about sessions from Claude Code hooks and types into them through
tmux, so run `claude` inside a tmux session. Set `agents.source` to `hooks` to force this mode.

Add the hook to `~/.claude/settings.json`, replacing the path with the location of this
repository (merge with any hooks you already have):

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "SessionEnd": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "*",
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "PermissionRequest": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "/path/to/g2-deck/scripts/claude-hook.sh", "async": true }
        ]
      }
    ]
  }
}
```

The hooks only observe; they run in the background and never block or change what Claude Code does.

### Prompts

Prompts are edited on the phone page (or in `~/.config/g2-deck/prompts.json`). They are the first
items on the glasses' Home screen. A prompt is typed into the target session exactly as written and
submitted with Enter, so treat prompts as commands you are willing to run without looking at the
terminal. The target session is shown in the first line of Home; change it with `Change target`.

## 6. Steps

The Even Hub SDK has no step counter, so the phone pushes the count to the bridge:

```
POST https://<machine>.<tailnet>.ts.net/ingest/steps
Authorization: Bearer <token>
Content-Type: application/json

{ "steps": 4321 }
```

`steps` is today's total. Form fields or query parameters (`?steps=4321&token=<token>`) work too.

**iOS (Shortcuts).** Create a shortcut with these actions:

1. _Find Health Samples_ where Type is Steps and Start Date is today.
2. _Calculate Statistics_: Sum.
3. _Get Contents of URL_: the URL above, method POST, header `Authorization`, JSON body with
   `steps` set to the statistic.

Run it from an automation, for example every hour or whenever the Even app is opened.

**Android.** Use an automation app that can read Health Connect and send an HTTP request (Tasker
with a Health Connect plugin, or similar) to post the same request on a schedule.

Distance and pace on the Walk screen use GPS and need no setup.

## 7. Journal

```sh
brew install whisper-cpp ffmpeg
mkdir -p ~/.config/g2-deck/models
curl -L -o ~/.config/g2-deck/models/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
```

Set `journal.language` in `config.json` if you mostly speak one language. Then turn recording on in
the phone page.

- The glasses microphone is used while you wear them and the phone microphone otherwise.
- Only speech is uploaded; silence is dropped on the phone.
- If the bridge is unreachable, audio waits on the phone and is uploaded later.
- Without whisper.cpp the audio is still stored and is transcribed once it is installed. Without
  ffmpeg the audio is kept as WAV instead of Opus.
- Yesterday is summarised after 04:00, or on demand from the phone page.

Recording only runs while the app is running. On Android the system may suspend the app in the
background; it resumes when you return to it.

Storage layout:

```
~/G2Deck/journal/2026-12-04/
  audio/093000.opus
  timeline.jsonl
  summary.md
  brief.txt
```

## Troubleshooting

| Symptom                               | Check                                                                |
| ------------------------------------- | -------------------------------------------------------------------- |
| Phone page says Offline               | `/health` from the phone browser; Tailscale connected on both ends   |
| Works in dev, not in the packaged app | `BRIDGE_ORIGIN` matched your Tailscale origin when you ran `pack`    |
| Session shows "View only"             | Run the agent in Orca, or `claude` inside tmux                       |
| Prompt goes to the wrong session      | Check the first line of Home and use `Change target`                 |
| No transcripts                        | Bridge log: is `whisper-cli` on the PATH and the model file present? |
| Spotify commands fail                 | Premium account; an active device; log in again from the bridge link |
