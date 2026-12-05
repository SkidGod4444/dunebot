# Releasing Dune Bot

1. Set the version in `package.json` and write `docs/releases/v<version>.md`.
2. Push the tag `v<version>`. `.github/workflows/release.yml` makes a draft release with those notes
   and attaches the Windows and Linux downloads (codemax bundled, each self-checked).
3. On a Mac, build both Mac downloads and attach them (Apple Silicon, then Intel with its own codemax):
   `DUNEBOT_SIGN_IDENTITY=… DUNEBOT_NOTARY_PROFILE=… DUNEBOT_CODEMAX_BIN=… DUNEBOT_ARCHIVE=1 bun run package`,
   then the same with `DUNEBOT_ARCH=x64` and `DUNEBOT_CODEMAX_BIN=<codemax-darwin-x64>`.
4. Publish the draft once every download is there.

A beta is a GitHub pre-release: `/releases/latest` keeps pointing at the last full release, and the menu bar's new-version notice skips betas. Number the next release above the last one, beta or not.

Signing and notarizing on a Mac: [Package it](development.md#package-it). Windows signing: [code-signing.md](code-signing.md).
