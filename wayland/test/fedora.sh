#!/bin/bash
# The Wayland tests on Fedora 43 (GNOME 49) in a container: the image (fedora.Dockerfile), the
# helper built there, then run.sh as a plain user.
# usage: fedora.sh <folder with a Linux Electron> <out dir>
# HOPE_WL_MONITORS / HOPE_WL_SCALES as run.sh; HOPE_WL_ONLY=app for the app's side alone.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
ELECTRON_DIR=$(cd "$1" && pwd)
mkdir -p "$2"
OUT=$(cd "$2" && pwd)
docker build -q -t hope-wl-fedora -f "$HERE/fedora.Dockerfile" "$HERE" > /dev/null
docker run --rm \
  -v "$ROOT/wayland":/home/dev/src:ro -v "$ROOT/electron":/home/dev/electron:ro -v "$ELECTRON_DIR":/opt/electron:ro -v "$OUT":/out \
  -e HOPE_WL_MONITORS="${HOPE_WL_MONITORS:-}" -e HOPE_WL_SCALES="${HOPE_WL_SCALES:-}" -e HOPE_WL_ONLY="${HOPE_WL_ONLY:-}" \
  hope-wl-fedora bash -c '
    set -e
    cp -r /home/dev/src /tmp/w
    (cd /tmp/w && CARGO_TARGET_DIR=/tmp/target cargo build --release --quiet)
    install -m 755 /tmp/target/release/hope-wayland /usr/local/bin/hope-wayland
    chown dev /out
    rm -rf /run/systemd/seats; mkdir -p /run/dbus && dbus-daemon --system --fork --nopidfile
    status=0
    runuser -u dev -- env HOME=/home/dev PATH=/usr/bin:/bin \
      HOPE_WL_MONITORS="$HOPE_WL_MONITORS" HOPE_WL_SCALES="$HOPE_WL_SCALES" HOPE_WL_ONLY="$HOPE_WL_ONLY" \
      HOPE_TEST_ELECTRON=/opt/electron/electron bash /home/dev/src/test/run.sh /usr/local/bin/hope-wayland /out || status=$?
    chmod -R a+rX /out  # readable outside the container (another user there)
    exit $status'
