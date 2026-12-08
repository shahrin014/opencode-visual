// Compute the next release version for opencode-visual and write it to
// package.json (and package-lock.json), or skip when nothing user-facing
// changed.
//
// Bump rules (conventional commits, applied to subjects since the last release tag):
//   major:  a "BREAKING CHANGE" line or "!:"
//   minor:  feat(scope)?:
//   patch:  fix:, perf:, refactor:
//   skip:   nothing above (e.g. docs:, ci:, chore:), or a "release:" commit
//
// Alpha channel: while the current version is a prerelease (e.g. 0.1.0-alpha.3),
// every release advances the prerelease counter (0.1.0-alpha.4) and keeps the
// base version, so the channel stays alpha until package.json names a stable
// version. Stable versions bump as usual (0.1.0 -> 0.1.1, 0.2.0, 1.0.0).
//
// Env:
//   INPUT_LEVEL   auto (default) | patch | minor | major
//   INPUT_FORCE   "true" makes INPUT_LEVEL override detection when INPUT_LEVEL != auto
//   GITHUB_OUTPUT populated -> writes new_version= / skip=true / prerelease=; else prints to stdout.
//   DRY_RUN       "true" (or the --dry-run flag) computes the version without writing files.
import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"

const root = process.cwd()
const manifest = "package.json"
const lockfile = "package-lock.json"
const dryRun = process.argv.includes("--dry-run") || process.env.DRY_RUN === "true"

function git(args) {
  // stderr is dropped on purpose: probing for tags/commits in a fresh repo
  // fails loudly ("No names found", "unknown revision 'HEAD'") and those
  // failures are expected, not errors worth printing.
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim()
}

// The repo may have no commits yet, and `git describe` fails until a tag
// exists, so both helpers degrade to "no tags" / "no subjects" instead of
// throwing.
function lastTag() {
  try {
    return git(["describe", "--tags", "--abbrev=0"]) || null
  } catch {
    return null
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n")
}

function prevVersion() {
  const tag = lastTag()
  if (tag) return tag.replace(/^v/, "")
  const pkg = readJson(manifest)
  return pkg.version ?? "0.0.0"
}

function subjectsSinceLastTag() {
  const tag = lastTag()
  const range = tag ? `${tag}..HEAD` : "HEAD"
  try {
    return git(["log", "--format=%s", range]).split(/\n/).filter(Boolean)
  } catch {
    return []
  }
}

function detectLevel(subjects) {
  const joined = subjects.join("\n")
  if (/breaking change/i.test(joined) || subjects.some((s) => /!:\s/.test(s))) return "major"
  if (subjects.some((s) => /^feat(\([^)]*\))?:/.test(s))) return "minor"
  if (subjects.some((s) => /^(fix|perf|refactor)(\([^)]*\))?:/.test(s))) return "patch"
  return "skip"
}

function bump(version, level) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(version)
  const [a, b, c] = match.slice(1, 4).map(Number)
  const prerelease = match[4]
  // Stay on the prerelease channel: advance alpha.N (or append .1 when the
  // tag has no counter yet) without touching the base version.
  if (prerelease) {
    const counted = /^(.*\.)?(\d+)$/.exec(prerelease)
    const next = counted ? `${counted[1] ?? ""}${Number(counted[2]) + 1}` : `${prerelease}.1`
    return `${a}.${b}.${c}-${next}`
  }
  if (level === "major") return `${a + 1}.0.0`
  if (level === "minor") return `${a}.${b + 1}.0`
  return `${a}.${b}.${c + 1}`
}

const isPrerelease = (version) => version.includes("-")

function emit(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
  else console.log(`${key}=${value}`)
}

const requested = process.env.INPUT_LEVEL || "auto"
const level = requested !== "auto"
  ? (process.env.INPUT_FORCE === "true" ? requested : detectLevel(subjectsSinceLastTag()) === "skip" ? "skip" : requested)
  : detectLevel(subjectsSinceLastTag())

if (level === "skip") {
  if (dryRun) console.error("[dry-run] nothing to release (skip)")
  emit("skip", "true")
  process.exit(0)
}

const next = bump(prevVersion(), level)

if (dryRun) {
  const also = existsSync(lockfile) ? ` and ${lockfile}` : ""
  console.error(`[dry-run] would set ${manifest}${also} to ${next} (no files written)`)
} else {
  const pkg = readJson(manifest)
  pkg.version = next
  writeJson(manifest, pkg)

  if (existsSync(lockfile)) {
    const lock = readJson(lockfile)
    lock.version = next
    if (lock.packages && typeof lock.packages[""] === "object") {
      lock.packages[""].version = next
    }
    writeJson(lockfile, lock)
  }
}

emit("prerelease", String(isPrerelease(next)))
emit("new_version", next)
