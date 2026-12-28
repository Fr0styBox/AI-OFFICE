// Snapshot of repo metrics. GitHub keeps traffic for only 14 days, so run this weekly: npm run metrics
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"

const repo = "SOCRAMbt/AI-OFFICE"
const api = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" }))
const file = new URL("../docs/metrics/history.json", import.meta.url)
const history = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { days: {}, snapshots: {} }

for (const kind of ["views", "clones"]) {
  for (const d of api(`repos/${repo}/traffic/${kind}`)[kind]) {
    const day = d.timestamp.slice(0, 10)
    history.days[day] = { ...history.days[day], [kind]: d.count, [`${kind}Unique`]: d.uniques }
  }
}

const info = api(`repos/${repo}`)
const today = new Date().toISOString().slice(0, 10)
history.snapshots[today] = {
  stars: info.stargazers_count,
  forks: info.forks_count,
  watchers: info.subscribers_count,
  openIssuesAndPrs: info.open_issues_count,
  referrers: api(`repos/${repo}/traffic/popular/referrers`).map(({ referrer, uniques }) => ({ referrer, uniques })),
}
writeFileSync(file, `${JSON.stringify(history, null, 2)}\n`)

const rows = Object.entries(history.days).sort(([a], [b]) => b.localeCompare(a))
const snaps = Object.entries(history.snapshots).sort(([a], [b]) => b.localeCompare(a))
writeFileSync(
  new URL("../docs/metrics/README.md", import.meta.url),
  [
    "# Repository metrics",
    "",
    "Written by `npm run metrics`. Clones include CI runs and bots.",
    "",
    "| Snapshot | Stars | Forks | Watchers | Open issues and PRs | Referrers (unique) |",
    "|---|---|---|---|---|---|",
    ...snaps.map(([d, s]) => `| ${d} | ${s.stars} | ${s.forks} | ${s.watchers} | ${s.openIssuesAndPrs} | ${s.referrers.map((r) => `${r.referrer} ${r.uniques}`).join(", ")} |`),
    "",
    "| Day | Views | Unique visitors | Clones | Unique cloners |",
    "|---|---|---|---|---|",
    ...rows.map(([d, v]) => `| ${d} | ${v.views ?? 0} | ${v.viewsUnique ?? 0} | ${v.clones ?? 0} | ${v.clonesUnique ?? 0} |`),
    "",
  ].join("\n"),
)
console.log(`metrics saved: ${rows.length} days, ${info.stargazers_count} stars`)
