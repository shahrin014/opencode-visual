# opencode-visual

See what a session actually did: the session, every subagent it spawned, and the tools each one called — as a tree in
the terminal, a panel in OpenCode Desktop, or an interactive page in a browser that updates while the session runs.

## Parts

One package, three parts, all built from the same graph model:

| Part | Export | Where it runs | What it adds |
| --- | --- | --- | --- |
| Server | `.` | OpenCode server | `visual_diagram` tool (`ascii`, `mermaid`, `html`), `/visual-server` to control the live page, and the page itself |
| TUI | `./tui` | Terminal | `session.panel` diagram, `/visual`, `t e f q r` keys, local HTML export |
| GUI | `./gui-experimental` | Desktop app windows | Side panel tab with a live tree, tool chips, node details, Mermaid copy, HTML save |

The desktop panel, the live page, and the exported page read the same server data as the terminal, so they never
disagree. The browser web UI served by `opencode serve` runs **built-in** plugin GUIs only, so the side panel is a
Desktop-app feature; use the [live page](#live-page-in-a-browser) on headless servers.

## Install

Add the directory (or the git URL) to `opencode.json(c)`:

```jsonc
{
  "plugins": ["./opencode-visual"]
}
```

Nothing needs building: the browser page (`dist/page.js`) and the desktop bundle (`dist/gui-experimental.cjs`) are
committed, so a clone or `github:` install works as-is. After changing their sources, rebuild them:

```sh
npm install --legacy-peer-deps
npm run build        # page bundle, then the desktop bundle (which embeds it)
```

Plugin options, `web` (the live page, on by default at `http://127.0.0.1:4319`):

```jsonc
{
  "plugins": [
    {
      "package": "./opencode-visual",
      "options": {
        "web": { "host": "0.0.0.0", "port": 4319 }  // or "web": false
      }
    }
  ]
}
```

`OPENCODE_VISUAL_WEB=0`, `OPENCODE_VISUAL_HOST`, and `OPENCODE_VISUAL_PORT` override it.

Restart OpenCode. One entry loads all three parts; OpenCode Desktop only reads `opencode.json(c)`.

## Use

**Desktop side panel.** Run `/visual` in a session, or pick **Visualize session** in the command palette. The
panel lists the tree, the tool calls per session, token and cost totals, and a detail pane for the selected node.
It refreshes itself as the session runs. Buttons: `tools` (hide tool chips), `mermaid` (copy the flowchart),
`export` (save the interactive HTML page), `refresh`.

**Terminal.** Run `/visual` to open the diagram panel. Keys: `t` toggles tool calls, `e` exports HTML, `f`
fullscreen, `r` refresh, `q` close. The export is written to `.opencode/visual/` next to the project and the panel
shows its path.

**Agent tool.** The model can call `visual_diagram` with `format: "ascii" | "mermaid" | "html"` and an optional
`sessionID` to diagram another session.

## Live page in a browser

The server part also hosts the graph itself, so a headless box has something to open:

```text
http://127.0.0.1:4319/                     the latest root session
http://127.0.0.1:4319/?session=<id>        that session's tree
http://127.0.0.1:4319/context?session=<id> the same session's tokens
http://127.0.0.1:4319/sessions              every session this server can draw
```

The three pages are one product, not three URLs:

- **A switch in the header** moves between the tokens view and the session tree. Tokens comes first. It carries
  `?session=`, so changing views keeps the session you were reading.
- **`sessions`** opens the picker, which lists one row per root with its subagent count, cost, tokens, status and age.
  Each row opens either view directly. A subagent is not a row of its own: opening it shows the tree it belongs to.
  From a page with a missing session, the picker (and the latest session) is the way out instead of a bare 404.
  The picker spans every location the server can read, and `/` means "the session that changed last", so one page
  covers all your projects rather than only the directory OpenCode happened to load the plugin from.
- **Keyboard**, since both views are mostly canvas: `1` tokens, `2` session tree, `s` sessions, `/` search, `f` fit,
  `e` / `c` expand or collapse all, `Escape` clears the search.

The page is the same d3 view as the export, plus **live updates**: it subscribes to server-sent events and redraws
whenever the session changes (a subagent spawning, a tool starting or finishing, tokens and cost moving). Collapsed
branches, zoom, and the search query survive a redraw; the view only refits when new sessions appear. A pill in the
header shows `live` / `reconnecting…`.

Endpoints, for scripts as well as the page:

| Route | Returns |
| --- | --- |
| `GET /` | the interactive page (HTML, d3 inlined) |
| `GET /context` | the tokens page (HTML, live) |
| `GET /sessions` | the session picker (HTML) |
| `GET /api/graph?session=` | the current snapshot as JSON |
| `GET /api/context?session=` | the tokens as JSON |
| `GET /api/sessions` | the picker's rows as JSON |
| `GET /api/events?session=` | server-sent events, one `snapshot` per change |
| `GET /api/context/events?session=` | the same stream for the tokens page |
| `GET /api/mermaid?session=` | the same graph as a Mermaid flowchart |
| `GET /api/text?session=` | the same graph as plain text |

A self-contained HTML export has none of this: no routes exist on disk, so it carries no view switch and no picker
link, and stays a single portable file.

**Controlling the page.** The server starts with the plugin; `/visual-server` manages it in place:

```text
/visual-server status     the URL, or why it is not running
/visual-server off        close the listener and free the port; every other feature keeps working
/visual-server on         reopen it (same host/port rules, env overrides still apply)
```

`on` / `start` / `up` and `off` / `stop` / `down` are accepted; an unknown word prints the usage line instead of
acting. Disabling the page outright is still a config matter (`OPENCODE_VISUAL_WEB=0` or `"web": false`), which
`on` respects: it reports the config reason rather than overriding it.

There is **one page per OpenCode process**. OpenCode loads the plugin once per location, so every location would
otherwise fight over the port: the first binds it and the rest reuse it. If a *different* process already holds the
default 4319, `on` (and startup) serve on an OS-assigned free port and say so — `status` always reports the URL that
actually exists. An explicitly configured port is never silently changed; it reports the conflict instead.

## Tokens

`/context` answers a different question from the session tree: *where did the context go?* It draws the tree as an
architecture diagram instead of a graph of sessions:

```text
user ──▶ agent infrastructure (main) ─┬─ model (served by your provider)
                                      ├─ system & tool schemas
                                      ├─ tools       (folded: calls, results enter the prompt)
                                      ├─ mcp         (folded: server · tool)
                                      ├─ skills      (folded: skills the user attached)
                                      ├─ conversation(folded: replies and reasoning)
                                      ├─ file system (the folder or worktree)
                                      └─ agent infrastructure (subagent) ─┬─ model, schemas, tools…
                                                                          ├─ …
                                                                          └─ file system (only for another worktree)
```

Every subagent is its own agent-infrastructure node, with the same model, schemas, tools and conversation treatment as
the main one. Sessions that work in the same folder or worktree share one `file system` zone; a subagent in a
different worktree gets its own, so two branches never look like they touched the same files.

Every zone, section and file row carries a bar split into input and output. Sections with children fold to one
summary row (`read ×5 · grep ×3 · bash ×3 · +4 more`) and expand to per-call rows. The `file system` zone builds a
real tree from the file paths, marks reads (`R2`) and writes (`W1`), and connects to its infrastructure zone with
`read` / `write` ports. Provider-reported numbers (the model branch) are unmarked; everything attributed from
message content is prefixed with `≈`.

**Folded (default)** — the zone stays one screen tall; each section shows its total and a preview of what is inside.

![The tokens page: user card, the agent-infrastructure zone with a model card and four folded sections, and the file-system zone connected by read and write ports](docs/token-anatomy-folded.png)

**Expanded** — `Expand all` opens every section into per-call rows, and the zone grows while the file system stays put.

![The same page with tools, MCP, skills and conversation expanded into rows for grep, bash, webfetch, glob, the MCP tool, the skill and the conversation parts](docs/token-anatomy-open.png)

The chart is a custom element, so other pages can reuse it:

```html
<script type="module" src="/elements.js"></script>
<visual-token-anatomy id="anatomy"></visual-token-anatomy>
<script type="module">
  const snapshot = await (await fetch("/api/context?session=<id>")).json()
  document.getElementById("anatomy").data = snapshot
</script>
<style>visual-token-anatomy { display: block; height: 640px }</style>
```

`dist/elements.js` registers `<visual-token-anatomy>` on its own; `dist/anatomy.js` is the built `/context` page that
wraps it with the nav and the live SSE hookup. The element keeps fold state and zoom across data updates, so a
streaming snapshot does not reset the view.

The server re-reads a changed tree at most every ~450 ms, and skips sessions whose `time.updated` did not move, so
a long run does not re-read every message per event. It binds `127.0.0.1` by default and has **no authentication**:
set `host` to `0.0.0.0` only on a network you trust.

## Exports

HTML exports go to `.opencode/visual/` and are self-contained: the d3 bundle is inlined, so the page works offline.
Open one in a browser to click nodes to fold, scroll to zoom, and drag to pan. Mermaid output is a `graph LR`
flowchart you can paste into any Markdown renderer.

## Preview the panel

`npm run preview:panel` builds the real panel against fixture data and serves it at
<http://localhost:5183>. The preview stubs `@opencode/plugin/gui` (the desktop app provides it at runtime), so it
exercises the same component, data loading, and CSS as the shipped bundle.

## Development

```sh
npm run dev:page     # the graph and tokens pages with hot reload, fixtures, live updates
npm test             # node --test: config parsing, graph model, anatomy, the HTTP + SSE surface
npm run build        # dist/page.js, dist/anatomy.js, dist/elements.js, then dist/gui-experimental.cjs
npm run preview:panel  # the desktop panel against fixtures
```

`npm run dev:page` serves <http://127.0.0.1:4319> from the same HTTP surface as production, with the page's modules
coming from Vite (`middlewareMode`, polling watcher for mounted filesystems), so editing `src/page/main.js` reloads
the browser on save. A fixture subagent arrives every 6 s (`--no-grow` stops it) so the live path is always exercised.
`--port` moves it.

Test data names `deepseek-v4.1-flash-free` (`demo/models.ts`), the free DeepSeek, and `test/fixtures.test.ts` fails if a
fixture names another vendor or model. `npm test` never calls a model, so tests do not depend on quota.

Anything that does drive a model in a check walks `TEST_MODELS`: the free tier first, then
`openrouter/deepseek/deepseek-v4.1-flash-1017` (the cheapest paid DeepSeek, $0.02/$0.20 per million) once the free
tier's daily limit is spent. `nextTestModel()` and `isQuotaError()` (`demo/models.ts`) decide that move, and
`test/models.test.ts` pins both — a limit error advances the chain, a 401 or a context overflow does not.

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
