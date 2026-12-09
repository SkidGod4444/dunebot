// Permissions › Bots › New bot: every action this system has can be given, in two groups, and a new
// bot starts with everything on this computer and nothing in your accounts. The core's own default
// (a bot saved without a list) is the same. On a Mac, Notes too: reading with the first group,
// creating with the accounts. A bot on Claude's API (made here without a key) runs on Sonnet 5.5 or
// Haiku 5.5: its line says which, and its editor offers the two.
(async () => {
  const dm = window.__dm;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const made = await window.hope.call("bots.save", { name: "Helper", role: "Helps with small things", engine: "echo" });
  await window.hope.call("bots.save", { name: "Quick", role: "Checks one thing", engine: "anthropic-api", model: "claude-haiku-5-5" });
  let end = Date.now() + 5000;
  while (Date.now() < end && !dm.get().modes.length) await sleep(100);
  dm.set({ view: "permissions" });
  // The Claude bot's editor first, then back out to New bot (the picture).
  end = Date.now() + 5000;
  let edit;
  while (Date.now() < end && !(edit = document.querySelector("[data-bots] button[aria-label='Edit Quick']"))) await sleep(100);
  edit?.click();
  await sleep(300);
  const picker = document.querySelector("[data-bot-editor] select[aria-label=Model]");
  const model = { value: picker?.value ?? null, options: [...(picker?.options ?? [])].map((o) => o.textContent) };
  [...document.querySelectorAll("[data-bot-editor] button")].find((b) => b.textContent.trim() === "Cancel")?.click();
  await sleep(300);
  end = Date.now() + 5000;
  let add;
  while (Date.now() < end && !(add = [...document.querySelectorAll("[data-bots] button")].find((b) => b.textContent.trim() === "New bot"))) await sleep(100);
  add?.click();
  await sleep(300);
  const editor = document.querySelector("[data-bot-editor]");
  editor?.scrollIntoView({ block: "center" });
  await sleep(300);
  const groups = [...(editor?.querySelectorAll("[role=group]") ?? [])];
  return {
    platform: window.hope.platform,
    coreDefault: made.may,
    groups: groups.map((g) => g.getAttribute("aria-label")),
    pills: groups.map((g) => g.querySelectorAll("[aria-pressed]").length),
    on: groups.map((g) => [...g.querySelectorAll("[aria-pressed=true]")].map((b) => b.textContent)),
    summary: [...document.querySelectorAll("[data-bots] p[title^='Runs on']")].map((p) => p.textContent),
    model,
    newBotModel: !!editor?.querySelector("select[aria-label=Model]"),
  };
})();
