// Builds Dunebot's addon (Rust) to native/dunebot_native.node. macOS: notification permission, window
// appearance, glass read-back, location, the mouse and keyboard. Windows and Linux: the mouse and
// keyboard, and location.
// DUNEBOT_ARCH (macOS, scripts/arch.mjs) builds it for the other Mac processor instead, to
// native/dunebot_native-<arch>.node, so the app run here keeps an addon it can load.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildArch } from "./arch.mjs";

// Where the symbol-name table starts in the library (LC_SYMTAB's stroff), from otool.
const nameTableAt = (lib) => Number(/stroff (\d+)/.exec(execFileSync("otool", ["-l", lib], { encoding: "utf8" }))?.[1] ?? NaN);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { arch, cross, cargoTarget, targetDir, env } = buildArch();

if (process.platform === "win32" || process.platform === "linux") {
  const manifest = path.join(root, "native", "Cargo.toml");
  execFileSync("cargo", ["build", "--release", "--manifest-path", manifest], { stdio: "inherit" });
  const lib = process.platform === "win32" ? "dunebot_native.dll" : "libdunebot_native.so";
  const out = path.join(root, "native", "dunebot_native.node");
  fs.rmSync(out, { force: true });
  fs.copyFileSync(path.join(root, "native", "target", "release", lib), out);
}

if (process.platform === "darwin") {
  const manifest = path.join(root, "native", "Cargo.toml");
  const built = path.join(root, "native", "target", ...targetDir, "release", "libdunebot_native.dylib");
  const cargo = (args) => execFileSync("cargo", args, { stdio: "inherit", env });
  cargo(["build", "--release", ...cargoTarget, "--manifest-path", manifest]);
  // Xcode 27's linker can put that table 4 bytes off the 8-byte boundary macOS 27 requires (it then
  // refuses to load the library). One more import entry moves it back: build that way (native/build.rs).
  if (nameTableAt(built) % 8) {
    console.log("native: the linker misaligned the name table; building again with one more import entry");
    cargo(["rustc", "--release", ...cargoTarget, "--lib", "--manifest-path", manifest, "--", "--cfg", "dunebot_pad"]);
  }
  const at = nameTableAt(built);
  if (!(at % 8 === 0)) throw new Error(`native: the name table is still misaligned (at ${at}); macOS won't load this library`);
  const out = path.join(root, "native", cross ? `dunebot_native-${arch}.node` : "dunebot_native.node");
  // Replace the file, never write over it: macOS remembers the signature of a library a running
  // app has loaded, and kills any process that later loads changed bytes at the same file.
  fs.rmSync(out, { force: true });
  fs.copyFileSync(built, out);
}
