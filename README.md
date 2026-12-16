# G2 Deck

A single heads-up display for [Even G2](https://www.evenrealities.com/) glasses and the R1 ring
that brings together the things you check all day:

- **Music** – see what is playing on Spotify; play, pause, skip and change the volume.
- **Agents** – send one of up to six fixed prompts to a running coding-agent session with a tap,
  watch your sessions, and approve or deny when one asks. Works with Orca (any agent it runs) or
  with Claude Code in tmux.
- **Walk** – steps, distance and pace.
- **Journal** – an all-day audio journal. Speech is transcribed on your own computer into a daily
  timeline, and yesterday's summary greets you the first time you open the app each day.

Everything works the same from the ring and from the temple touchpads.

```
[G2 / R1] <-- BLE --> [Phone: Even app]  <-- HTTPS / WebSocket over Tailscale -->  [Your computer: bridge]
```

G2 Deck is a personal tool, not a store app. It needs the companion **bridge** running on your own
computer; your music account, your sessions and your recordings never pass through anyone else's
server.

## Repository layout

| Path                | What it is                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `apps/glasses`      | The Even Hub app (TypeScript, Vite) and its phone settings page                             |
| `apps/bridge`       | The companion server (Node.js)                                                              |
| `packages/protocol` | Message schemas shared by both                                                              |
| `scripts`           | Claude Code hook, manifest generator, dev helpers                                           |
| `docs`              | [Specification](docs/SPEC.md), [architecture](docs/ARCHITECTURE.md), [setup](docs/SETUP.md) |

## Quick start

Requirements: Node.js 22.13 or newer, Orca or tmux, and [Tailscale](https://tailscale.com/) on the computer
and the phone. The journal additionally needs `whisper-cpp` and `ffmpeg`.

```sh
npm install
cp .env.example .env        # fill in BRIDGE_ORIGIN and SPOTIFY_CLIENT_ID

npm run dev:bridge          # prints the access token and the Spotify login link
tailscale serve --bg 8787   # exposes the bridge to your phone over HTTPS

npm run dev:glasses         # serves the app for the simulator or a sideload
```

Then load the app on the glasses and enter the bridge URL and token on the phone. The full
walkthrough, including Spotify, Claude Code hooks, step counting and the journal, is in
[docs/SETUP.md](docs/SETUP.md).

## Controls

| Gesture    | On a menu             | On a text screen       |
| ---------- | --------------------- | ---------------------- |
| Swipe      | Move the selection    | Scroll / turn the page |
| Tap        | Activate              | Screen action          |
| Double tap | Back (exit from Home) | Back                   |
| Long press | Play / pause          | Play / pause           |

## Development

```sh
npm test            # unit and integration tests
npm run typecheck
npm run lint        # formatting check
```

Run the glasses app in the simulator:

```sh
npm run dev:glasses
npm run sim -w @g2-deck/glasses
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the commit and specification conventions.

## Privacy

The journal records the people around you. Recording conversations you are not part of is illegal
in many places, and rules on recording differ by country. Recording is off until you turn it on,
its state is always visible on the Home screen, and it can be paused from the glasses or the phone.
Recordings and transcripts stay on your computer.

## Status

Early and personal. Some behaviour still has to be confirmed on real hardware; those points are
marked in the [specification](docs/SPEC.md).

## License

[MIT](LICENSE)
