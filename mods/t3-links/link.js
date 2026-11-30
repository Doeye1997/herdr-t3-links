import { notify } from "herdr";
import { parseGitHubRef, loadSpaceStore, saveSpaceStore } from "./parse.js";

export async function handleLink(click) {
  const raw = click?.link?.raw;
  const ref = parseGitHubRef(raw);
  const spaceId = click?.source?.space;
  if (!ref || !spaceId) return "pass";

  const store = loadSpaceStore(spaceId);
  const prev = store.items[ref.key];
  store.items[ref.key] = {
    ...ref,
    source: prev?.source === "pinned" ? "pinned" : "clicked",
    addedAt: prev?.addedAt ?? Date.now(),
    terminal: click.source.terminal ?? prev?.terminal ?? null,
  };
  store.dismissed = store.dismissed.filter((k) => k !== ref.key);
  saveSpaceStore(spaceId, store);

  notify({
    title: "已关联到本会话 Links",
    body: `${ref.repo} #${ref.number}`,
    level: "info",
    timeout: 2200,
  });

  // Pass so Herdr's native opener still opens the URL in the browser.
  return "pass";
}
