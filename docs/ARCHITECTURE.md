# Architecture

This document explains how the code is organised. Behaviour is defined in [SPEC.md](SPEC.md).

## Workspaces

```
packages/protocol   Message schemas (zod) and pure logic shared by both apps
apps/bridge         Node server on the computer
apps/glasses        Even Hub app (Vite, TypeScript) that runs in the phone WebView
scripts             Claude Code hook, manifest generator, dev QR helper
```

Both apps import `@g2-deck/protocol` as TypeScript source; there is no build step for it.

## Bridge

```
src/main.ts          process entry: load config, start server
src/config.ts        config directory, token, prompts
src/store.ts         in-memory state + change notification
src/server.ts        HTTP routes, WebSocket, auth, command dispatch
src/spotify/         OAuth (PKCE), Web API client, poller
src/agents/          session sources (Orca, Claude Code hooks) and terminal input (Orca, tmux)
src/journal/         audio segmenter, encoder, transcriber, timeline, summariser
src/steps.ts         step ingest
```

`Store` holds the `State` snapshot. Modules update it through `store.update()`; the server
broadcasts the snapshot to all WebSocket clients (coalesced to one message per tick).

External effects sit behind narrow interfaces so they can be replaced in tests: `fetch` for
Spotify, a command runner for `tmux`, `ffmpeg`, the speech-to-text engine and the summariser.

## Glasses app

```
src/main.ts          bootstrap
src/sdk/             Even Hub SDK wrapper: input normalisation, page renderer
src/net/             bridge connection (WebSocket, reconnect, commands), settings storage
src/screens/         one module per screen
src/app.ts           navigation stack, state wiring, morning brief
src/recorder/        microphone capture, voice activity detection, offline buffer
src/walk.ts          GPS walk tracker
src/phone/           settings page rendered in the WebView DOM
```

### Rendering

A screen turns app state into a `Page` description (text containers and which one captures
input). Menus are text too: `screens/cursor.ts` keeps the cursor and the visible window, and the
layouts in `screens/layout.ts` place a cursor column next to the labels. The renderer compares the
new page with the one on the glasses:

- same structure, different text -> `textContainerUpgrade` for each changed text container
- different structure (containers) -> `rebuildPageContainer`
- a picture whose `key` changed, or any picture after a rebuild -> draw it (`sdk/icons.ts`) and
  send it with `updateImageRawData`

A screen keeps the same containers in every state, so a rebuild happens only when moving between
screens.

All SDK calls go through one queue so they never overlap.

### Input

`sdk/input.ts` converts SDK events into a small set of app events (`tap`, `doubleTap`, `top`,
`bottom`, `longPress`, `foreground`, `background`) and hides device quirks: a missing event type
means tap and duplicate events are dropped. `top` and `bottom` are swipes: the capturing container
is empty, so every swipe reaches its boundary.

## Data flow examples

**Tap `Next` on the glasses**

1. Firmware reports a click on the capturing container.
2. `sdk/input` emits `tap`; the Music screen maps the item under its cursor to a `spotify` command.
3. The connection sends the command; the bridge calls the Spotify Web API and refreshes playback.
4. The store changes, a snapshot is broadcast, the renderer updates the track text in place.

**Speech to timeline**

1. The recorder receives PCM from the SDK, drops silence, and sends binary chunks.
2. The journal segmenter appends chunks to the open segment and records offset-to-time marks.
3. When the segment closes it is encoded to Opus and queued for transcription.
4. Transcript pieces are mapped back to wall-clock time and appended to `timeline.jsonl`.
