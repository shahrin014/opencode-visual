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

// Keyboard: switch views without going back to the header. Only the live page
// has somewhere to go; a static export keeps the keys for itself.
if (live) {
  const sessionID = snapshot.sessionID
  const go = (path) => {
    location.href = path + "?session=" + encodeURIComponent(sessionID)
  }
  document.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.target.closest?.("input, textarea, [contenteditable]")) return
    if (event.key === "1") go("/")
    else if (event.key === "2") go("/context")
    else if (event.key === "s") go("/sessions")
  })
}
