# t3-links

A session-level GitHub PR and Issue link collector mod for Herdr App (`herdr-t3` Space panel). Instead of binding a session only to its current branch's PR, `t3-links` aggregates every related PR and Issue for the active space: the branch PR, GitHub URLs and `#123` references mentioned in terminal output, Ctrl-clicked links, and manually pinned entries.

![t3-links](preview.png)

## What you see

- **Header (`32px`)**: Link icon, `Session Links`, count pill, and a refresh button.
- **Add bar**: Input field (`Paste GitHub PR/Issue URL or #123...`) with an `+ Add` button.
- **Links list**: Scrollable cards on `background` with `1px` `border` and `8px` radius. Each row shows a PR/Issue icon tinted by state (`Open` in `done`, `Draft` in `dim`, `Merged` in `ansi5`, `Closed` in `blocked`/`ansi5`), the reference (`#123` or `owner/repo#123`), a source badge (`Branch`, `Session`, `Clicked`, `Pinned`), and the live title fetched from `gh`. Hovering reveals Copy URL, Open in browser, and Remove (`×`) buttons.

## How it behaves

- **Instant space switch**: Switching spaces renders cached entries from `localStorage` immediately, then scans in parallel.
- **Terminal scan**: Reads up to 200 lines from each live pane terminal in the active space via `hc read` every 15 seconds (when the window is visible) and extracts `github.com/<owner>/<repo>/pull|issues/<n>` URLs plus `#<n>` references against the repo's `origin` remote.
- **Ctrl-click capture (`link.js`)**: Intercepts GitHub PR/Issue URLs clicked in any terminal, records them in `localStorage` for that space, shows a toast, and passes the click through to open in the browser.
- **Branch PR**: Queries `gh pr view` in the space's working directory.
- **Manual add & dismiss**: Accepts full GitHub URLs, `owner/repo#123`, or `#123`. Removing an entry adds it to the space's `dismissed` list so auto-scan does not re-add it.

## Built from

- `mods/t3-links/mod.json` (`place: "none"`, `focusable: true`, `link_handlers` for GitHub PR/Issue URLs)
- `mods/t3-links/main.js`, `parse.js`, `link.js`, `panel.js`, `surfaces.js`, `store.js`, `button.js`, `tip.js`, `color.js`, `terminal-context.js`, `icons/*.svg`
- `herdr` APIs: `spaces`, `panes`, `terminals`, `focused`, `theme`, `exec`, `hc`, `window`, `nextCommand`, `notify`, `shared`, `setShared`
- External programs: `hc` (`read`), `git` (`remote get-url origin`), `gh` (`pr view`, `issue view`), system browser opener (`cmd /c start`, `open`, `xdg-open`)
- `keys.json`: `mod:t3-links` bindings (`cmd-t` surface menu, `cmd-w` / `ctrl-alt-shift-x` close tab)

## Watch out

- Requires GitHub CLI (`gh`) installed and authenticated (`gh auth status`) for live PR/Issue titles and states.
- `terminals()` does not include `space`; terminal addresses for a space must be gathered from `panes()`.
- `herdr-t3` integration requires adding a `links` block in `layouts/herdr-t3.json`'s `panel-body`, registering `links` in `t3-chrome/main.js`, and updating `panel.js` to route `"links"`.

## Done when

- `herdr-app check mods/t3-links` exits 0.
- `herdr-app status` reports `"errors": []`.
- Opening the Space panel `+ → Links` lists branch PRs, terminal-mentioned PRs/Issues, and Ctrl-clicked links for the active space, and clicking a row opens it in the browser.
