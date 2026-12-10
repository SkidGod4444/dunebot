import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const page = (name: string) => fileURLToPath(new URL(`./ui/${name}`, import.meta.url));

// Built pages get a strict CSP: no remote scripts, styles, images or connections, so model output
// can't load a tracking image or send data anywhere from the window. Except account.html, the
// sign-in window's page: it runs Clerk's script from Clerk's servers, in a window of its own with no
// way into Hope (electron/account.mjs), and gets a policy for Clerk's hosts from there.
const csp: Plugin = {
  name: "hope-csp",
  apply: "build",
  transformIndexHtml: (html, ctx) =>
    ctx.path.endsWith("/account.html")
      ? html
      : html.replace(
      "<head>",
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'" />`,
    ),
};

export default defineConfig({
  root: "ui",
  base: "./",
  plugins: [react(), tailwindcss(), csp],
  build: {
    outDir: "../dist/ui",
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    // Hope's pages, and the sign-in window's (electron/account.mjs).
    rolldownOptions: { input: { index: page("index.html"), account: page("account.html") } },
  },
  server: { port: 5199, strictPort: false },
});
