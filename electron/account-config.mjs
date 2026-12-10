// Sign-in to a Hope account (Clerk). Off unless a Clerk publishable key is set: in the environment
// (HOPE_CLERK_PUBLISHABLE_KEY, for development) or written into the build by scripts/package.mjs.
// A publishable key isn't a secret (every copy of the app carries it); it names the Clerk instance.
// Which sign-in methods show (email code, Google) is set on that instance, not here.

// The sign-in window's origin in packaged builds: hope://renderer. Clerk must list it as an allowed
// origin, and Google's sign-in comes back to it as a deep link, so changing it later means changing
// both on Clerk's side and in every installed copy.
export const ACCOUNT_SCHEME = "hope";
export const ACCOUNT_HOST = "renderer";
export const ACCOUNT_PAGE = "account.html";

/** The Clerk instance's Frontend API host a publishable key names, or null for anything else. */
export function fapiHostOf(publishableKey) {
  const m = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey ?? "");
  if (!m) return null;
  let decoded;
  try {
    decoded = Buffer.from(m[2], "base64").toString("utf8");
  } catch {
    return null;
  }
  // The key encodes "<host>$".
  if (!decoded.endsWith("$")) return null;
  const host = decoded.slice(0, -1);
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) && !host.startsWith(".") && !host.includes("..") ? host.toLowerCase() : null;
}

/**
 * The account settings, or null (no sign-in) when no usable key is set. The environment wins over
 * the build's file so development can point at another instance.
 */
export function accountConfig(env, buildFileText) {
  let fromBuild;
  try {
    fromBuild = buildFileText ? JSON.parse(buildFileText).publishableKey : undefined;
  } catch {
    fromBuild = undefined;
  }
  const publishableKey = (env.HOPE_CLERK_PUBLISHABLE_KEY || fromBuild || "").trim();
  const fapiHost = fapiHostOf(publishableKey);
  return fapiHost ? { publishableKey, fapiHost } : null;
}

/**
 * The sign-in page's Content-Security-Policy: Clerk's own hosts and nothing else. Hope's other
 * pages keep theirs (no remote scripts at all, vite.config.ts); this one only applies to the
 * sign-in window, which has no way into Hope's computer controls.
 */
export function accountCsp(fapiHost) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' https://${fapiHost} https://challenges.cloudflare.com https://*.protect.clerk.com`,
    `connect-src 'self' https://${fapiHost} https://*.protect.clerk.com:* https://clerk-telemetry.com`,
    "img-src 'self' https://img.clerk.com data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "frame-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** A command-line argument that is a deep link to the sign-in window (Google's sign-in coming back). */
export const isAccountLink = (arg) => typeof arg === "string" && arg.toLowerCase().startsWith(`${ACCOUNT_SCHEME}://`);
