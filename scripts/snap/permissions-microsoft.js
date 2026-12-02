// Permissions › Connectors › Microsoft 365, not connected, its form open: no Microsoft app built in,
// so it says plainly it isn't set up and asks for the client ID of the user's own app registration,
// with the redirect URI that app must list. A public client: no secret box. Marked Beta. Nothing is
// connected: a snapshot never signs in or touches the keychain.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().modes.length) await sleep(100);
  dm.set({ view: "permissions" });
  const rowOf = (label) => [...document.querySelectorAll("span")].find((s) => s.textContent === label)?.closest("div.px-4");
  const until = Date.now() + 12000;
  let row;
  while (Date.now() < until && !(row = rowOf("Microsoft 365"))?.querySelector("button")) await sleep(100);
  [...(row?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Connect")?.click();
  let input;
  while (Date.now() < until && !(input = row?.querySelector('input[placeholder="Client ID"]'))) await sleep(100);
  // Held still until it stays put for 500 ms (a part above it can draw late).
  const settle = Date.now() + 4000;
  let last = NaN, since = Date.now();
  while (row && Date.now() < settle) {
    row.scrollIntoView({ block: "center" });
    const top = Math.round(row.getBoundingClientRect().top);
    if (top !== last) (last = top), (since = Date.now());
    else if (Date.now() - since >= 500) break;
    await sleep(100);
  }
  await sleep(300);
  const texts = [...(row?.querySelectorAll("p") ?? [])].map((p) => p.textContent);
  return {
    found: !!row,
    form: !!input,
    secretBox: !!row?.querySelector('input[type="password"]'),
    notSetUp: texts.some((t) => t.startsWith("Microsoft 365 isn't set up in this copy of Dune Bot yet")),
    redirect: row?.querySelector("code")?.textContent ?? null,
    beta: [...(row?.querySelectorAll("span") ?? [])].some((s) => s.textContent === "Beta"),
    betaNote: texts.includes("Beta: new, and so far tried only on test machines."),
    opened: !!row?.querySelector("button") && [...row.querySelectorAll("button")].some((b) => b.textContent === "Open sign-in"),
  };
})();
