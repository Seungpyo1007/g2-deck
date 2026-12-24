#!/bin/sh
# Forwards a Claude Code hook event to the G2 Deck bridge.
#
# Claude Code passes the event as JSON on stdin. This script adds the tmux pane the session runs
# in, so the bridge can type into it, and posts the result. It never blocks or fails the session.

# Runs started by the bridge itself (the journal summary) are not sessions to track.
[ -n "$G2DECK_HOOK_DISABLE" ] && exit 0

CONFIG_DIR="${G2DECK_CONFIG_DIR:-$HOME/.config/g2-deck}"
CONFIG="$CONFIG_DIR/config.json"
[ -r "$CONFIG" ] || exit 0

TOKEN=$(sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$CONFIG" | head -n 1)
PORT=$(sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$CONFIG" | head -n 1)
PORT="${G2DECK_PORT:-${PORT:-8787}}"
[ -n "$TOKEN" ] || exit 0

PAYLOAD=$(cat)
case "$PAYLOAD" in
  \{*\}) ;;
  *) exit 0 ;;
esac

# $TMUX is "<socket path>,<server pid>,<session index>".
SOCKET="${TMUX%%,*}"
escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

EXTRA=""
if [ -n "$TMUX_PANE" ]; then
  EXTRA=$(printf ',"tmux_pane":"%s","tmux_socket":"%s"' "$(escape "$TMUX_PANE")" "$(escape "$SOCKET")")
fi
# Set in terminals opened by Orca.
if [ -n "$ORCA_TERMINAL_HANDLE" ]; then
  EXTRA="$EXTRA$(printf ',"orca_terminal":"%s"' "$(escape "$ORCA_TERMINAL_HANDLE")")"
fi
[ -n "$EXTRA" ] && PAYLOAD="${PAYLOAD%\}}$EXTRA}"

printf '%s' "$PAYLOAD" | curl --silent --max-time 2 --output /dev/null \
  -X POST "http://127.0.0.1:$PORT/hooks/claude" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  --data-binary @- 2>/dev/null

exit 0
