// When setup opens at launch: until it's done, and after that only when macOS forgot an answer it
// had given (a new signature can reset them): the mic or notifications back to "not-determined". A
// question left unanswered at Done stays so; setup doesn't open for it at every launch. Checked by
// scripts/check_setup_needed.mjs.

const read = (asked) =>
  Object.fromEntries(
    String(asked ?? "")
      .split(",")
      .filter(Boolean)
      .map((p) => p.split(":")),
  );

/** What macOS has answered, for pref setup.asked ("mic:granted,notifications:denied"). An answer
 * given before (`asked`) is kept while macOS now says "not-determined": that's the forgetting. */
export function answersNow(mic, notifications, asked) {
  const had = read(asked);
  const keep = (now, was) => (now === "not-determined" && was ? was : now);
  return `mic:${keep(mic, had.mic)},notifications:${keep(notifications, had.notifications)}`;
}

/** `asked`: pref setup.asked (undefined: set up before it was kept; the answers now stand in). */
export function needsSetup({ done, asked, mic, notifications }) {
  if (!done) return true;
  if (asked == null) return false;
  const had = read(asked);
  const forgot = (was, now) => !!was && was !== "not-determined" && now === "not-determined";
  return forgot(had.mic, mic) || forgot(had.notifications, notifications);
}
