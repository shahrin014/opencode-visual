# opencode-visual

See what a session actually did: the session, every subagent it spawned, and the tools each one called — as a tree in
the terminal, a panel in OpenCode Desktop, or a self-contained interactive page you can open in a browser.

## Parts

One package, three parts, all built from the same graph model:

| Part | Export | Where it runs | What it adds |
| --- | --- | --- | --- |
| Server | `.` | OpenCode server | `visual_diagram` tool (`ascii`, `mermaid`, `html`) and a `visual-export` command |
| TUI | `./tui` | Terminal | `session.panel` diagram, `/visual`, `t e f q r` keys, local HTML export |
| GUI | `./gui-experimental` | Desktop / web | Side panel tab with a live tree, tool chips, node details, Mermaid copy, HTML save |

The desktop panel and the exported page read the same server data as the terminal, so they never disagree.

## Install

Build the desktop bundle once (the TUI and server parts load their TypeScript directly):

```sh
npm install --legacy-peer-deps
npm run build:gui
```

Then add the directory to `opencode.json(c)`:

```jsonc
{
  "plugins": ["./opencode-visual"]
}
```

Restart OpenCode. One entry loads all three parts; OpenCode Desktop only reads `opencode.json(c)`.

## Use

**Desktop / web side panel.** Run `/visual` in a session, or pick **Visualize session** in the command palette. The
panel lists the tree, the tool calls per session, token and cost totals, and a detail pane for the selected node.
It refreshes itself as the session runs. Buttons: `tools` (hide tool chips), `mermaid` (copy the flowchart),
`export` (save the interactive HTML page), `refresh`.

**Terminal.** Run `/visual` to open the diagram panel. Keys: `t` toggles tool calls, `e` exports HTML, `f`
fullscreen, `r` refresh, `q` close. `visual-export` (a server command) writes the HTML and posts its path into the
session.

**Agent tool.** The model can call `visual_diagram` with `format: "ascii" | "mermaid" | "html"` and an optional
`sessionID` to diagram another session.

## Exports

HTML exports go to `.opencode/visual/` and are self-contained: the d3 bundle is inlined, so the page works offline.
Open one in a browser to click nodes to fold, scroll to zoom, and drag to pan. Mermaid output is a `flowchart TD` you
can paste into any Markdown renderer.

## Preview the panel

`npm run preview:panel` builds the real panel against fixture data and serves it at
<http://localhost:5183>. The preview stubs `@opencode/plugin/gui` (the desktop app provides it at runtime), so it
exercises the same component, data loading, and CSS as the shipped bundle.

## Releases

Releases are cut automatically by [`.github/workflows/release.yml`](.github/workflows/release.yml) whenever a commit
is pushed to `main`. Before tagging, the workflow installs dependencies, typechecks every part, and builds the desktop
bundle, so a broken build never becomes a release.

- **Alpha channel.** While `package.json` names a prerelease such as `0.1.0-alpha.1`, every release advances the
  counter (`0.1.0-alpha.2`, ...) and keeps the base version, and GitHub publishes it as a **prerelease**, never as
  latest. Going stable means tagging a release whose version has no suffix; from then on bumps are `0.1.0` → `0.1.1`
  (fix) → `0.2.0` (feat) → `1.0.0` (breaking).
- The next version is computed from conventional commit subjects since the last `v*` tag: `feat:` → minor,
  `fix:`/`perf:`/`refactor:` → patch, `BREAKING CHANGE` or `!:` → major.
- Commits that are not user-facing (`docs:`, `ci:`, `chore:`, ...) do not produce a release. `release:` commits never
  trigger one, and a release pushed with the workflow token does not re-trigger it, so loops are impossible.
- A release bumps `package.json` (and `package-lock.json`), commits `release: vX.Y.Z`, tags it, and creates a GitHub
  release with generated notes.
- To force one, run the workflow manually (Actions → release → Run workflow) and pick a level.
- Nothing is published to npm yet — a release is just the git tag plus the GitHub release.

Preview the next version locally without touching any files:

```sh
npm run release:dry
```
