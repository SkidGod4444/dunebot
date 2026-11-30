// Which processor a build is for. DUNEBOT_ARCH=x64 or arm64 builds the Mac app for that processor
// on any Mac (Rust cross-builds it: `rustup target add x86_64-apple-darwin`); unset, it's this
// computer's. Windows and Linux build only for their own processor.
const MAC_TARGETS = { arm64: "aarch64-apple-darwin", x64: "x86_64-apple-darwin" };

export function buildArch() {
  const arch = process.env.DUNEBOT_ARCH || process.arch;
  if (process.platform !== "darwin") {
    if (arch !== process.arch) throw new Error(`DUNEBOT_ARCH=${arch}: only a Mac builds for another processor (this one is ${process.arch})`);
    return { arch, cross: false, cargoTarget: [], targetDir: [], env: process.env };
  }
  const triple = MAC_TARGETS[arch];
  if (!triple) throw new Error(`DUNEBOT_ARCH must be arm64 or x64, not ${arch}`);
  const cross = arch !== process.arch;
  // Intel: the oldest macOS Electron runs on (its LSMinimumSystemVersion), so nothing is built for a
  // newer one. Every Intel Mac that runs it has AVX2, so whisper.cpp uses that, not the build
  // machine's own processor ("native" would mean this Mac's, or nothing at all when cross-built).
  const intel =
    arch === "x64"
      ? { MACOSX_DEPLOYMENT_TARGET: "13.0", GGML_NATIVE: "OFF", GGML_AVX: "ON", GGML_AVX2: "ON", GGML_FMA: "ON", GGML_F16C: "ON" }
      : {};
  return {
    arch,
    cross,
    cargoTarget: cross ? ["--target", triple] : [],
    // Where cargo puts a cross build: target/<triple>/release instead of target/release.
    targetDir: cross ? [triple] : [],
    env: { ...process.env, ...intel },
  };
}
