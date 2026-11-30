# herdr-t3-links

Session-level GitHub PR & Issue link collector mod for [Herdr](https://herdr.dev) (`herdr-t3` layout).

![t3-links](preview.png)

## Features

- Aggregates **all** PRs and Issues related to the active Space/session:
  - **Branch**: Current branch PR (`gh pr view`)
  - **Session**: GitHub PR/Issue URLs and `#123` references scanned from terminal output (`hc read`)
  - **Clicked**: Ctrl-clicked GitHub PR/Issue links in any terminal (`link_handlers`)
  - **Pinned**: Manually added via URL, `owner/repo#123`, or `#123`
- Live status & titles via `gh` CLI (`Open`, `Draft`, `Merged`, `Closed`).
- Instant space-switch rendering from `localStorage` cache + parallel background refresh.

## Requirements

- [Herdr](https://herdr.dev)
- [GitHub CLI (`gh`)](https://cli.github.com/) authenticated (`gh auth status`)

## Install with an agent

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/Doeye1997/herdr-t3-links
```
