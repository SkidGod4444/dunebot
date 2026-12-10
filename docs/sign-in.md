# Sign-in (Hope account, Clerk)

Hope signs people in with [Clerk](https://clerk.com)'s Electron SDK (beta, `@clerk/electron`):
an **email code** or **Google**. Settings › Account › Open shows it in a window of its own.

## Why its own window

Clerk's sign-in screen is a script from Clerk's servers. Hope's pages run no outside script at all
(vite.config.ts) and can reach the computer, so sign-in never runs in them
(electron/account.mjs). The sign-in window has:

- its own session: cookies, storage, the `hope://renderer` pages, and a security policy that allows
  Clerk's hosts only;
- its own preload, carrying only Clerk's bridge (Clerk's tokens, Google's hand-off), and no `window.hope`;
- no other windows, no navigation, and no permissions. It can't send Hope's messages (its preload
  has none), and the handlers that check a page's origin (`fromOurPage`) refuse it as well.

Clerk's tokens go to a file of their own (`<userData>/account/clerk-session.json`), encrypted with
the system keystore. It keeps only Clerk's own keys (`__clerk_…`). With no keystore, or with Linux's
`basic_text`, nothing is written: the session lasts until Hope quits.
`node scripts/check_account.mjs` checks all of this.

## Turning it on

Without a publishable key, Hope has no sign-in and doesn't claim `hope://` links.

- **Development:** `HOPE_CLERK_PUBLISHABLE_KEY=pk_test_… bun run dev`. Only the email code works
  here: Clerk can't send Google's sign-in back to a development run.
- **A build:** `HOPE_CLERK_PUBLISHABLE_KEY=pk_… HOPE_PACKAGE_CODEMAX=0 bun run package`. The key goes
  into the build, and the Mac app declares `hope://` for Google's sign-in.

## The Clerk instance (once, in the Clerk Dashboard)

Which ways to sign in show is set here, not in Hope's code.

1. **User & authentication › Email:** turn on **Email verification code**.
   **User & authentication › Password:** turn it off. This only affects new users: existing users
   keep their password.
2. **SSO connections › Add connection › For all users › Google.** A development instance uses
   Clerk's shared Google credentials. Production needs your own Google OAuth client: turn on
   **Use custom credentials**, then paste its Client ID and Secret.
3. **Native applications:** enable the **Native API** (Electron apps need it). Clerk warns that
   it opens a request path that skips browser CAPTCHA.
4. **Allowed origins:** API only. This replaces the whole list, so `GET` it first and keep what
   is there:

   ```sh
   curl -X PATCH https://api.clerk.com/v1/instance \
     -H "Authorization: Bearer $CLERK_SECRET_KEY" -H "Content-Type: application/json" \
     -d '{"allowed_origins": ["hope://renderer", "http://localhost:5199"]}'
   ```

   `http://localhost:5199` is the dev server (vite.config.ts); leave it out on production.

## Not yet

- **Linux and Google:** the Linux build has no `.desktop` entry declaring `hope://`, so Google's
  sign-in can't come back. The email code works.
- **Using the account:** nothing reads it yet. Pointing Hope's agent at hope-server comes next. Each
  request needs a fresh Clerk session token, and the agent runs in a utility process.
- **Passkeys:** off.
