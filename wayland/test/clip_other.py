#!/usr/bin/env python3
"""Another app for the clipboard check (clipboard_side.mjs): a GTK 4 window titled "other-app" that
puts made-up text on the clipboard when told, alone or with a password manager's mark
(x-kde-passwordManagerHint = secret, in the same offer, as KeePassXC and Firefox put it). Its window
is also what's in front when Dune Bot's isn't. Commands on stdin, one a line: "text <words>" or
"secret <words>"; it answers "SET <command> <True|False> still-own=<True|False>" half a second later. Wayland takes a copy only from the app in
front, so the test puts this window in front first.

usage: clip_other.py     (Wayland; prints READY)
Test-only."""
import os
import sys

os.environ.setdefault("GSK_RENDERER", "cairo")  # no GPU on CI

import gi  # noqa: E402

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
from gi.repository import Gdk, GLib, Gtk  # noqa: E402

Gtk.init()
win = Gtk.Window(title="other-app")
win.set_default_size(360, 220)
win.set_child(Gtk.Label(label="another app"))
win.present()
clip = win.get_display().get_clipboard()
loop = GLib.MainLoop()


def provider(text, secret):
    data = GLib.Bytes.new(text.encode())
    parts = [Gdk.ContentProvider.new_for_bytes(m, data) for m in ("text/plain;charset=utf-8", "text/plain")]
    if secret:
        parts.append(Gdk.ContentProvider.new_for_bytes("x-kde-passwordManagerHint", GLib.Bytes.new(b"secret")))
    return Gdk.ContentProvider.new_union(parts)


def on_line(_channel, _condition):
    line = sys.stdin.readline()
    if not line:
        loop.quit()
        return False
    cmd, _, rest = line.rstrip("\n").partition(" ")
    if cmd in ("text", "secret"):
        ok = clip.set_content(provider(rest, cmd == "secret"))
        # The desktop may refuse it (GTK then hears its offer was cancelled, and it's no longer its own).
        GLib.timeout_add(500, lambda: print(f"SET {cmd} {ok} still-own={clip.is_local()}", flush=True) and False)
    return True


GLib.io_add_watch(GLib.IOChannel.unix_new(sys.stdin.fileno()), GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN | GLib.IOCondition.HUP, on_line)
print("READY", flush=True)
loop.run()
