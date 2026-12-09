// The token-anatomy page's client. The drawing lives in the reusable
// `<visual-token-anatomy>` element; this file only hands it the first snapshot
// and streams later ones in.
import "../components/index.js"

const snapshot = window.__ANATOMY__
const element = document.getElementById("anatomy")
if (!snapshot) throw new Error("visual: window.__ANATOMY__ is missing")
if (element) element.data = snapshot

function apply(next) {
  if (!next || !next.root) return
  if (element) element.data = next
  if (next.title) document.title = next.title + " · token anatomy"
}

apply(snapshot)

const live = window.__ANATOMY_LIVE__
const pill = document.getElementById("live")
const pillText = document.getElementById("live-text")
if (live && window.EventSource && pill) {
  pill.hidden = false
  const state = (value, text) => {
    pill.dataset.state = value
    pillText.textContent = text
  }
  state("connecting", "connecting…")
  const source = new EventSource(live.events)
  source.addEventListener("open", () => state("live", "live"))
  source.addEventListener("snapshot", (event) => {
    state("live", "live")
    try {
      apply(JSON.parse(event.data))
    } catch {
      state("reconnecting", "bad snapshot")
    }
  })
  source.addEventListener("error", () => state("reconnecting", "reconnecting…"))
}
