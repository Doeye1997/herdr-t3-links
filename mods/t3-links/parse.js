export const STORAGE_PREFIX = "t3-links:v1:";

export function linkKey(repo, kind, number) {
  return `${repo.toLowerCase()}#${kind}#${number}`;
}

export function parseGitHubRemote(remoteUrl) {
  if (!remoteUrl) return null;
  const text = String(remoteUrl).trim();
  const https = text.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (!https) return null;
  return `${https[1]}/${https[2]}`;
}

export function parseGitHubRef(input, defaultRepo = null) {
  if (!input) return null;
  const raw = String(input).trim();
  const urlMatch = raw.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/(pull|issues)\/(\d+)(?:[/?#].*)?$/i
  );
  if (urlMatch) {
    const repo = `${urlMatch[1]}/${urlMatch[2]}`;
    const kind = urlMatch[3].toLowerCase() === "pull" ? "pr" : "issue";
    const number = Number(urlMatch[4]);
    return {
      key: linkKey(repo, kind, number),
      repo,
      kind,
      number,
      url: `https://github.com/${repo}/${kind === "pr" ? "pull" : "issues"}/${number}`,
    };
  }
  const slugMatch = raw.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/);
  if (slugMatch) {
    const repo = slugMatch[1];
    const number = Number(slugMatch[2]);
    return {
      key: linkKey(repo, "issue", number),
      repo,
      kind: "issue",
      number,
      url: `https://github.com/${repo}/issues/${number}`,
      ambiguousKind: true,
    };
  }
  const numMatch = raw.match(/^#?(\d{1,7})$/);
  if (numMatch && defaultRepo) {
    const number = Number(numMatch[1]);
    if (number > 0) {
      return {
        key: linkKey(defaultRepo, "issue", number),
        repo: defaultRepo,
        kind: "issue",
        number,
        url: `https://github.com/${defaultRepo}/issues/${number}`,
        ambiguousKind: true,
      };
    }
  }
  return null;
}

export function extractLinksFromText(text, defaultRepo = null) {
  if (!text) return [];
  const found = new Map();
  const urlRe = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/(pull|issues)\/(\d+)/gi;
  for (const m of text.matchAll(urlRe)) {
    const repo = `${m[1]}/${m[2]}`;
    const kind = m[3].toLowerCase() === "pull" ? "pr" : "issue";
    const number = Number(m[4]);
    const key = linkKey(repo, kind, number);
    if (!found.has(key)) {
      found.set(key, {
        key,
        repo,
        kind,
        number,
        url: `https://github.com/${repo}/${kind === "pr" ? "pull" : "issues"}/${number}`,
        source: "mentioned",
      });
    }
  }
  if (defaultRepo) {
    const hashRe = /(?:^|[\s(\[:"'])#(\d{1,6})(?=$|[\s)\].,:;!?"'])/g;
    for (const m of text.matchAll(hashRe)) {
      const number = Number(m[1]);
      if (number <= 0) continue;
      const prKey = linkKey(defaultRepo, "pr", number);
      const issueKey = linkKey(defaultRepo, "issue", number);
      if (found.has(prKey) || found.has(issueKey)) continue;
      found.set(issueKey, {
        key: issueKey,
        repo: defaultRepo,
        kind: "issue",
        number,
        url: `https://github.com/${defaultRepo}/issues/${number}`,
        source: "mentioned",
        ambiguousKind: true,
      });
    }
  }
  return [...found.values()];
}

export function loadSpaceStore(spaceId) {
  if (!spaceId) return { items: {}, dismissed: [] };
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${spaceId}`);
    if (!raw) return { items: {}, dismissed: [] };
    const parsed = JSON.parse(raw);
    return {
      items: parsed?.items && typeof parsed.items === "object" ? parsed.items : {},
      dismissed: Array.isArray(parsed?.dismissed) ? parsed.dismissed : [],
    };
  } catch {
    return { items: {}, dismissed: [] };
  }
}

export function saveSpaceStore(spaceId, data) {
  if (!spaceId) return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${spaceId}`, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}
