import { render } from "solid-js/web"
import { GraphPanel } from "../src/gui.tsx"
import { PANEL_CSS } from "../src/panel.tsx"
import { rootID, sessions } from "./fixture.ts"

const style = document.createElement("style")
style.textContent = PANEL_CSS
document.head.append(style)

const session = sessions.find((candidate) => candidate.id === rootID)!

render(
  () => (
    <div class="demo-shell">
      <GraphPanel session={session as never} />
    </div>
  ),
  document.getElementById("root")!,
)

// `?select=<session id>` opens that row's detail, so a screenshot can show it.
const target = new URLSearchParams(location.search).get("select")
if (target) {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`.ov-row[data-id="${target}"]`)?.click()
  })
}
