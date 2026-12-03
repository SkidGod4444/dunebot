#!/bin/bash
# The helper's test, then the app side's, in a headless GNOME Wayland session (GNOME's own shell,
# portal, PipeWire and media-keys service). Needs python3-gi with GTK 3, and node.
# usage: run.sh <helper binary> <out dir>     (runs itself again inside dbus-run-session)
# DUNEBOT_WL_MONITORS: the screens, e.g. "1280x800" (the default) or "1280x800 2560x1600".
# DUNEBOT_WL_SCALES: each one's scale, e.g. "2" or "1,2" (the default: whatever GNOME picks, 1).
set -u
HELPER=$(realpath "$1"); OUT=$(realpath -m "$2"); HERE=$(dirname "$(realpath "$0")")
if [ -z "${INSIDE:-}" ]; then
  mkdir -p "$OUT"
  export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/tmp/xdg-run}; mkdir -p "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
  export XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=wayland XDG_SESSION_DESKTOP=gnome
  INSIDE=1 exec dbus-run-session -- bash "$0" "$HELPER" "$OUT"
fi
pipewire > "$OUT/pipewire.log" 2>&1 &
sleep 1
wireplumber > "$OUT/wireplumber.log" 2>&1 &
# Location on before the shell starts: GNOME's shell is GeoClue's agent for this user, and GeoClue
# holds every ask until an agent is there.
[ -n "${DUNEBOT_WL_LOCATION:-}" ] && gsettings set org.gnome.system.location enabled true
SCREENS=()
for m in ${DUNEBOT_WL_MONITORS:-1280x800}; do SCREENS+=(--virtual-monitor "$m"); done
gnome-shell --headless --wayland "${SCREENS[@]}" --unsafe-mode > "$OUT/shell.log" 2>&1 &
for _ in $(seq 1 80); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.5; done
export WAYLAND_DISPLAY=wayland-0 GDK_BACKEND=wayland
sleep 4
if [ -n "${DUNEBOT_WL_SCALES:-}" ]; then
  python3 -I "$HERE/screens.py" apply "$DUNEBOT_WL_SCALES" | tee "$OUT/screens.json" || exit 1
fi
# DUNEBOT_WL_ONLY=app: the app's side alone (quicker, while working on it). CI runs both.
HELPER_TEST=0
if [ "${DUNEBOT_WL_ONLY:-}" != app ]; then
  DUNEBOT_WL_DEBUG=1 python3 -I "$HERE/drive.py" "$HELPER" "$OUT"
  HELPER_TEST=$?
fi
# The app's side (electron/wayland.mjs, input.mjs, gnome-keys.mjs) on the same desktop, with GNOME's
# media-keys service up so the shortcuts it adds can be pressed for real.
/usr/libexec/gsd-media-keys > "$OUT/gsd.log" 2>&1 &
sleep 3
node "$HERE/app_side.mjs" "$HELPER" "$OUT"
APP_TEST=$?
# find_location through the desktop's Location portal (native/src/location_linux.rs), when GeoClue has
# a fixed place for this desktop (DUNEBOT_WL_LOCATION="lat,lon", the CI job's /etc/geolocation). If
# GNOME shows its "allow?" box, it's answered as a person would.
LOCATION_TEST=0
if [ -n "${DUNEBOT_WL_LOCATION:-}" ]; then
  gdbus introspect --session -d org.freedesktop.portal.Desktop -o /org/freedesktop/portal/desktop | grep -c 'interface org.freedesktop.portal.Location' | sed 's/^/location portal interfaces: /'
  (python3 -I "$HERE/screens.py" box allow > "$OUT/location-box.log" 2>&1 || true) &
  node "$HERE/../../scripts/check_location.mjs" --expect "$DUNEBOT_WL_LOCATION" | tee "$OUT/location.log"
  LOCATION_TEST=${PIPESTATUS[0]}
  cat "$OUT/location-box.log"
  sudo -n journalctl -u geoclue -b --no-pager > "$OUT/geoclue.log" 2>&1
  [ "$LOCATION_TEST" = 0 ] || grep -v avahi "$OUT/geoclue.log" | tail -15
fi
# The clipboard on this desktop through the core, natively and under XWayland, with Dune Bot's window
# in front and not (DUNEBOT_WL_CLIPBOARD_CORE: the core; one CI job builds it). wl-copy, wl-paste and a
# GTK 4 window are the other app; made-up text only. In a fresh GNOME session of its own: the shell
# above ends with the app's side, and nothing of this is left for the others.
CLIPBOARD_TEST=0
if [ -n "${DUNEBOT_WL_CLIPBOARD_CORE:-}" ]; then
  pkill -x gnome-shell 2>/dev/null
  for _ in $(seq 1 20); do pgrep -x gnome-shell > /dev/null || break; sleep 0.5; done
  gnome-shell --headless --wayland --virtual-monitor 1280x800 --unsafe-mode --wayland-display=wayland-clip > "$OUT/shell-clipboard.log" 2>&1 &
  for _ in $(seq 1 80); do [ -S "$XDG_RUNTIME_DIR/wayland-clip" ] && break; sleep 0.5; done
  sleep 4
  WAYLAND_DISPLAY=wayland-clip node "$HERE/clipboard_side.mjs" "$DUNEBOT_WL_CLIPBOARD_CORE" "$OUT" | tee "$OUT/clipboard.log"
  CLIPBOARD_TEST=${PIPESTATUS[0]}
fi
exit $(( HELPER_TEST || APP_TEST || LOCATION_TEST || CLIPBOARD_TEST ))
