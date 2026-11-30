import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { checking, spaces, panes, terminals, focused, theme, settings, exec, hc, window, nextCommand, notify } from "herdr";
import { closeSurface } from "./panel.js";
import { workFolder } from "./terminal-context.js";
import { ghostButton, radiusOf, GROUP_GAP } from "./button.js";
import { alpha } from "./color.js";
import {
  linkKey,
  parseGitHubRemote,
  parseGitHubRef,
  extractLinksFromText,
  loadSpaceStore,
  saveSpaceStore,
} from "./parse.js";

const MOD = "mods/t3-links";
const META_TTL_MS = 60_000;
const POLL_MS = 15_000;
const GIT_FLAGS = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

const SOURCE_LABEL = {
  branch: "Branch",
  mentioned: "Session",
  clicked: "Clicked",
  pinned: "Pinned",
};

function openUrl(url) {
  if (!url) return;
  const platform = window()?.platform;
  if (platform === "macos") return exec("open", [url]);
  if (platform === "windows") return exec("cmd", ["/c", "start", "", url]);
  return exec("xdg-open", [url]);
}

function stateBadge(item, t) {
  const st = (item.state || "").toUpperCase();
  if (item.kind === "pr") {
    if (item.isDraft) return { label: "Draft", color: t.dim };
    if (st === "MERGED") return { label: "Merged", color: t.ansi5 };
    if (st === "CLOSED") return { label: "Closed", color: t.blocked };
    if (st === "OPEN") return { label: "Open", color: t.done };
  } else {
    if (st === "CLOSED") return { label: "Closed", color: t.ansi5 };
    if (st === "OPEN") return { label: "Open", color: t.done };
  }
  return { label: st || "Link", color: t.muted };
}

export default class LinksPanel extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Paste GitHub PR/Issue URL or #123..." });
    this.input.on("submit", (_e, cx) => this.addFromInput(cx));

    this.spaceId = null;
    this.defaultRepo = null;
    this.items = [];
    this.loading = false;
    this.hot = null;
    this.metaCache = new Map();
    this.refreshGen = 0;

    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "focus") {
          this.handle.focus();
          cx.notify();
        } else if (cmd === "close" || cmd === "close:menu") {
          closeSurface("links");
          cx.notify();
        }
      }
    });

    if (checking()) return;
    this.refresh(cx, true);
    cx.timer.every(POLL_MS, (cx) => {
      if (window()?.visible === false) return;
      this.refresh(cx, false);
    });
  }

  activeSpace() {
    return spaces().find((s) => s.active) ?? null;
  }

  async fetchRemoteRepo(sp) {
    const cwd = workFolder(sp.id) ?? sp.folder;
    if (!cwd) return null;
    try {
      const r = await exec("git", [...GIT_FLAGS, "remote", "get-url", "origin"], {
        cwd,
        on: sp.machine ?? null,
        timeout: 5000,
      });
      if (r.code !== 0) return null;
      return parseGitHubRemote(r.stdout);
    } catch {
      return null;
    }
  }

  async fetchBranchPr(sp) {
    const cwd = workFolder(sp.id) ?? sp.folder;
    if (!cwd) return null;
    try {
      const r = await exec(
        "gh",
        ["pr", "view", "--json", "number,title,state,url,headRefName,isDraft,updatedAt"],
        { cwd, on: sp.machine ?? null, timeout: 8000 }
      );
      if (r.code !== 0 || !r.stdout?.trim()) return null;
      const data = JSON.parse(r.stdout);
      const ref = parseGitHubRef(data.url);
      if (!ref) return null;
      return {
        ...ref,
        source: "branch",
        title: data.title,
        state: data.state,
        isDraft: Boolean(data.isDraft),
        branch: data.headRefName ?? null,
        updatedAt: data.updatedAt ?? null,
        addedAt: Date.now(),
      };
    } catch {
      return null;
    }
  }

  spaceTerminalAddresses(sp) {
    const addrs = new Set();
    for (const p of panes()) {
      if (p.space === sp.id && p.terminal) addrs.add(p.terminal);
    }
    const f = focused();
    if (f?.space === sp.id && f?.terminal) addrs.add(f.terminal);
    for (const t of terminals()) {
      if (t.space === sp.id && t.address) addrs.add(t.address);
    }
    return [...addrs];
  }

  async scanTerminals(sp, defaultRepo) {
    const addrs = this.spaceTerminalAddresses(sp);
    const collected = new Map();
    await Promise.all(
      addrs.map(async (address) => {
        try {
          const out = await hc(["read", address, "--lines", "200"]);
          const text = typeof out === "string" ? out : out?.stdout ?? "";
          for (const item of extractLinksFromText(text, defaultRepo)) {
            if (!collected.has(item.key)) {
              collected.set(item.key, { ...item, terminal: address, addedAt: Date.now() });
            }
          }
        } catch {
          // ignore unreachable or exited terminal
        }
      })
    );
    return [...collected.values()];
  }

  async fetchMeta(item, force = false) {
    const cacheKey = item.key;
    const cached = this.metaCache.get(cacheKey);
    if (!force && cached && Date.now() - cached.at < META_TTL_MS) {
      return cached.data;
    }
    const tryKind = async (kind) => {
      const sub = kind === "pr" ? "pr" : "issue";
      const fields = kind === "pr"
        ? "number,title,state,url,isDraft,updatedAt"
        : "number,title,state,url,updatedAt";
      const r = await exec(
        "gh",
        [sub, "view", String(item.number), "-R", item.repo, "--json", fields],
        { timeout: 8000 }
      );
      if (r.code !== 0 || !r.stdout?.trim()) return null;
      const data = JSON.parse(r.stdout);
      return {
        kind,
        key: linkKey(item.repo, kind, item.number),
        url: data.url || item.url,
        title: data.title ?? null,
        state: data.state ?? null,
        isDraft: Boolean(data.isDraft),
        updatedAt: data.updatedAt ?? null,
      };
    };

    try {
      let data = await tryKind(item.kind);
      if (!data && item.ambiguousKind) {
        data = await tryKind(item.kind === "pr" ? "issue" : "pr");
      }
      if (data) {
        this.metaCache.set(cacheKey, { at: Date.now(), data });
        return data;
      }
    } catch {
      // gh failed or offline
    }
    return null;
  }

  sortItems(list) {
    const finalMap = new Map();
    const rank = { branch: 3, pinned: 2, clicked: 1, mentioned: 0 };
    for (const item of list) {
      const prev = finalMap.get(item.key);
      if (!prev || (rank[item.source] ?? 0) > (rank[prev.source] ?? 0)) {
        finalMap.set(item.key, item);
      }
    }
    return [...finalMap.values()].sort((a, b) => {
      const rDiff = (rank[b.source] ?? 0) - (rank[a.source] ?? 0);
      if (rDiff !== 0) return rDiff;
      return (b.addedAt ?? 0) - (a.addedAt ?? 0);
    });
  }

  refresh(cx, force = false) {
    if (checking()) return;
    const sp = this.activeSpace();
    if (!sp) {
      this.items = [];
      this.spaceId = null;
      this.defaultRepo = null;
      cx.notify();
      return;
    }
    const gen = ++this.refreshGen;
    const spaceChanged = this.spaceId !== sp.id;
    this.spaceId = sp.id;

    // 0. Render saved items immediately on space switch (0ms)
    const initialStore = loadSpaceStore(sp.id);
    const initialDismissed = new Set(initialStore.dismissed);
    if (spaceChanged) {
      this.defaultRepo = null;
      this.items = this.sortItems(
        Object.entries(initialStore.items)
          .filter(([k]) => !initialDismissed.has(k))
          .map(([, v]) => ({ ...v }))
      );
      this.loading = true;
      cx.notify();
    } else if (force) {
      this.loading = true;
      cx.notify();
    }

    cx.spawn(async (cx) => {
      try {
        // 1. Fast local git remote + terminal scan + branch PR in parallel
        const [defaultRepo, branchPr] = await Promise.all([
          this.fetchRemoteRepo(sp),
          this.fetchBranchPr(sp),
        ]);
        if (gen !== this.refreshGen) return;
        this.defaultRepo = defaultRepo;

        const mentioned = await this.scanTerminals(sp, defaultRepo);
        if (gen !== this.refreshGen) return;

        const store = loadSpaceStore(sp.id);
        const dismissed = new Set(store.dismissed);
        const merged = new Map();

        for (const [k, v] of Object.entries(store.items)) {
          if (!dismissed.has(k)) merged.set(k, { ...v });
        }

        if (branchPr && !dismissed.has(branchPr.key)) {
          const prev = merged.get(branchPr.key);
          merged.set(branchPr.key, {
            ...branchPr,
            source: prev?.source === "pinned" ? "pinned" : "branch",
          });
        }

        for (const m of mentioned) {
          if (dismissed.has(m.key)) continue;
          const prAlt = linkKey(m.repo, "pr", m.number);
          const issueAlt = linkKey(m.repo, "issue", m.number);
          if (merged.has(prAlt) || merged.has(issueAlt) || dismissed.has(prAlt) || dismissed.has(issueAlt)) continue;
          merged.set(m.key, m);
        }

        let storeChanged = false;
        for (const [k, item] of merged.entries()) {
          if ((item.source === "mentioned" || item.source === "branch") && !store.items[k]) {
            store.items[k] = {
              key: item.key,
              repo: item.repo,
              kind: item.kind,
              number: item.number,
              url: item.url,
              title: item.title ?? null,
              state: item.state ?? null,
              isDraft: item.isDraft ?? false,
              source: item.source,
              addedAt: item.addedAt ?? Date.now(),
              ambiguousKind: item.ambiguousKind ?? false,
            };
            storeChanged = true;
          }
        }
        if (storeChanged) saveSpaceStore(sp.id, store);

        // Show discovered links immediately before waiting for gh metadata
        const list = [...merged.values()];
        this.items = this.sortItems(list);
        cx.notify();

        // 2. Enrich with gh metadata in parallel
        let metaUpdated = false;
        await Promise.all(
          list.map(async (item) => {
            if (item.title && item.state && !force) return;
            const meta = await this.fetchMeta(item, force);
            if (meta) {
              Object.assign(item, meta);
              if (store.items[item.key]) {
                store.items[item.key].title = meta.title;
                store.items[item.key].state = meta.state;
                store.items[item.key].isDraft = meta.isDraft;
                store.items[item.key].kind = meta.kind;
                store.items[item.key].url = meta.url;
              }
              metaUpdated = true;
            }
          })
        );
        if (gen !== this.refreshGen) return;
        if (metaUpdated) saveSpaceStore(sp.id, store);

        this.items = this.sortItems(list);
      } finally {
        if (gen === this.refreshGen) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  addFromInput(cx) {
    const sp = this.activeSpace();
    if (!sp) return;
    const raw = this.input.value().trim();
    const ref = parseGitHubRef(raw, this.defaultRepo);
    if (!ref) {
      notify({ title: "无法识别 PR / Issue 链接", body: "请输入 GitHub URL、owner/repo#123 或 #123", level: "warning", timeout: 2500 });
      return;
    }
    const store = loadSpaceStore(sp.id);
    store.items[ref.key] = { ...ref, source: "pinned", addedAt: Date.now() };
    store.dismissed = store.dismissed.filter((k) => k !== ref.key);
    saveSpaceStore(sp.id, store);
    this.input.set_value("", cx);
    this.refresh(cx, true);
  }

  removeItem(item, cx) {
    const sp = this.activeSpace();
    if (!sp) return;
    const store = loadSpaceStore(sp.id);
    delete store.items[item.key];
    if (!store.dismissed.includes(item.key)) store.dismissed.push(item.key);
    saveSpaceStore(sp.id, store);
    this.items = this.items.filter((x) => x.key !== item.key);
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const sp = this.activeSpace();
    if (sp && sp.id !== this.spaceId && !checking()) {
      this.refresh(cx, true);
    }

    const header = h_flex()
      .id("links-head")
      .h(32)
      .px(12)
      .items_center()
      .justify_between()
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(svg(`${MOD}/icons/link.svg`).size(13).text_color(t.dim))
          .child(div().text_size(12).font_medium().text_color(t.foreground).child("Session Links"))
          .when(this.items.length > 0, (el) =>
            el.child(
              div()
                .px(6)
                .py(1)
                .rounded_full()
                .bg(alpha(t.foreground, "12"))
                .text_size(11)
                .text_color(t.muted)
                .child(String(this.items.length))
            )
          )
      )
      .child(
        ghostButton(this, t, "links-refresh", {
          icon: `${MOD}/icons/refresh-cw.svg`,
          label: "Refresh links",
          size: "xs",
          surface: "chrome",
          act: (cx) => this.refresh(cx, true),
        })
      );

    const addBar = h_flex()
      .id("links-add-bar")
      .px(12)
      .pb(8)
      .gap(6)
      .items_center()
      .child(
        div()
          .flex_1()
          .min_w(0)
          .h(28)
          .px(8)
          .rounded(6)
          .bg(t.background)
          .border(1)
          .border_color(t.border)
          .flex()
          .items_center()
          .child(Input.new(this.input).w_full().text_size(12).text_color(t.foreground))
      )
      .child(
        div()
          .id("links-add-btn")
          .h(28)
          .px(10)
          .rounded(6)
          .bg(t.raised)
          .hover((s) => s.bg(t.hover))
          .flex()
          .items_center()
          .gap(4)
          .text_size(12)
          .text_color(t.foreground)
          .role("button")
          .on_click((_e, cx) => this.addFromInput(cx))
          .child(svg(`${MOD}/icons/plus.svg`).size(12).text_color(t.muted))
          .child("Add")
      );

    const row = (item, i) => {
      const badge = stateBadge(item, t);
      const isSameRepo = this.defaultRepo && item.repo.toLowerCase() === this.defaultRepo.toLowerCase();
      const refText = isSameRepo ? `#${item.number}` : `${item.repo}#${item.number}`;
      const iconPath = item.kind === "pr" ? `${MOD}/icons/git-pull-request.svg` : `${MOD}/icons/circle-dot.svg`;
      const rowId = `link-row-${i}`;
      const isHot = this.hot === rowId;

      return h_flex()
        .id(rowId)
        .w_full()
        .px(10)
        .py(8)
        .rounded(8)
        .bg(t.background)
        .border(1)
        .border_color(t.border)
        .hover((s) => s.bg(t.raised))
        .on_hover((h, cx) => {
          this.hot = h ? rowId : this.hot === rowId ? null : this.hot;
          cx.notify();
        })
        .on_click(() => openUrl(item.url))
        .gap(8)
        .items_start()
        .child(div().pt(2).child(svg(iconPath).size(14).text_color(badge.color)))
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(3)
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(div().text_size(11).font_medium().text_color(badge.color).child(badge.label))
                .child(div().text_size(11).text_color(t.muted).truncate().child(refText))
                .child(
                  div()
                    .px(5)
                    .py(0.5)
                    .rounded(4)
                    .bg(alpha(t.foreground, "0d"))
                    .text_size(10)
                    .text_color(t.dim)
                    .child(SOURCE_LABEL[item.source] ?? "Link")
                )
            )
            .child(
              div()
                .text_size(12)
                .font_medium()
                .text_color(t.foreground)
                .truncate()
                .child(item.title || item.url)
            )
        )
        .child(
          h_flex()
            .flex_none()
            .gap(2)
            .items_center()
            .when(isHot, (el) =>
              el
                .child(
                  ghostButton(this, t, `${rowId}-copy`, {
                    icon: `${MOD}/icons/copy.svg`,
                    label: "Copy URL",
                    size: "xs",
                    act: (cx) => {
                      cx.write_to_clipboard(item.url);
                      notify({ title: "已复制链接", body: item.url, level: "info", timeout: 1500 });
                    },
                  })
                )
                .child(
                  ghostButton(this, t, `${rowId}-open`, {
                    icon: `${MOD}/icons/external-link.svg`,
                    label: "Open in browser",
                    size: "xs",
                    act: () => openUrl(item.url),
                  })
                )
                .child(
                  ghostButton(this, t, `${rowId}-del`, {
                    icon: `${MOD}/icons/x.svg`,
                    label: "Remove link",
                    size: "xs",
                    act: (cx) => this.removeItem(item, cx),
                  })
                )
            )
        );
    };

    const body = this.items.length
      ? v_flex()
          .id("links-list")
          .flex_1()
          .min_h(0)
          .px(12)
          .pb(12)
          .gap(6)
          .overflow_y_scrollbar()
          .children(this.items.map(row))
      : v_flex()
          .id("links-empty")
          .flex_1()
          .min_h(0)
          .px(24)
          .items_center()
          .justify_center()
          .gap(6)
          .child(
            div()
              .text_size(13)
              .font_medium()
              .text_color(t.muted)
              .child(this.loading ? "Scanning session links..." : "No PR or Issue links in this session yet")
          )
          .child(
            div()
              .text_size(11)
              .text_color(t.dim)
              .child("Ctrl-click a GitHub link in terminal, or paste a URL / #123 above.")
          );

    return v_flex()
      .id("t3-links-root")
      .size_full()
      .bg(t.chrome)
      .track_focus(this.handle)
      .child(header)
      .child(addBar)
      .child(body);
  }
}
