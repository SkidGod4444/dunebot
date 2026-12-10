// The sign-in window's only bridge: Clerk's token storage and Google's sign-in hand-off. Nothing of
// Hope's (no core calls, no window actions). Bundled into dist/account/preload.cjs (bun run account):
// a sandboxed preload can't load packages.
const { exposeClerkBridge } = require("@clerk/electron/preload");
exposeClerkBridge();
