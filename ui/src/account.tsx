import "./styles.css";
import { createRoot } from "react-dom/client";
import { ClerkFailed, ClerkLoaded, ClerkLoading, ClerkProvider, Show, SignIn, SignOutButton, useUser } from "@clerk/electron/react";

// The Hope account window (electron/account.mjs): Clerk's sign-in, on its own, apart from Hope's
// other pages. Which ways to sign in show (email code, Google) is set on the Clerk instance.
// This page has no window.hope: it can't reach Hope's core, chats or computer controls.

const publishableKey = new URLSearchParams(location.search).get("pk") ?? "";

function SignedIn() {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress;
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <p className="text-[15px] font-medium">Signed in{email ? ` as ${email}` : ""}</p>
      <p className="text-[13px] text-muted">You can close this window.</p>
      <SignOutButton>
        <button className="h-9 rounded-full px-4 text-[13.5px] font-semibold text-ink hover:bg-black/[.05]">Sign out</button>
      </SignOutButton>
    </div>
  );
}

function Account() {
  if (!publishableKey) return <p className="text-[14px] text-muted">Sign-in isn't set up in this build.</p>;
  return (
    <ClerkProvider publishableKey={publishableKey}>
      <ClerkLoading>
        <p className="text-[14px] text-muted">Loading…</p>
      </ClerkLoading>
      <ClerkFailed>
        <p className="text-[14px] text-muted">Couldn't reach Hope's sign-in. Check your connection, then close and open this window again.</p>
      </ClerkFailed>
      <ClerkLoaded>
        <Show when="signed-out">
          <SignIn routing="hash" withSignUp />
        </Show>
        <Show when="signed-in">
          <SignedIn />
        </Show>
      </ClerkLoaded>
    </ClerkProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <div className="flex min-h-screen items-center justify-center bg-white p-6 font-sans text-ink">
    <Account />
  </div>,
);
