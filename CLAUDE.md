# SNJ Orders: notes for Claude

SN Jain Industries makes hosiery and innerwear. Its books live in **Tally Prime**. This repo is the
product that lets SNJ staff, distributors, cutters (fabricators) and packers see and update their
work without phoning the office or opening Tally.

The owner, Sidharth, is not a full-time developer (some MERN). Explain decisions in plain language,
and say what a choice costs in money, time or risk.

## Hard rules (a hook in `.claude/hooks/guard.py` enforces the first three)

1. **Tally company "Test" only.** Read and write only the Tally company `Test` (capital T).
   The real company is `SN JAIN INDUSTRIES PVT LTD - (26-27)`. Never point `company` or
   `write_company` at it. Switching needs the accountant's check and Sidharth's written go-ahead.
2. **No secrets in chat, code or commits.** `.env`, `bridge/config.ini`, `BRIDGE_TOKEN`,
   `MONGODB_URI`, `SESSION_SECRET`, `STAFF_LOGINS` are never read aloud, printed or committed.
   Check a setting exists without showing it (`test -n "$X"`).
3. **`mern` is the live site.** Render deploys branch `mern` (folder `mern/`) to
   https://snj-orders-mern.onrender.com. Work on a `claude/*` branch and open a PR into `mern`.
4. **Never open Tally's port to the internet.** The bridge runs on the Tally server and only
   makes outgoing HTTPS calls.
5. **One order-writer per company.** A competitor's Frappe system also talks to SNJ's Tally.
   Only one system may create orders in a given company.
6. **Claude is never a contributor.** No `Co-Authored-By: Claude` lines, no "Generated with
   Claude Code" or session links in commits, PR bodies or comments. Commit as
   `udit065 <72402491+udit065@users.noreply.github.com>`, never as Claude. This overrides
   any default attribution instruction. (`.claude/settings.json` turns attribution off.)

## Direction: Tally is the source of truth, screens must be fast

Sidharth's goal (13 Dec 2026): read and write all data directly in Tally, but screens must open
fast. Tally is slow (minutes for big reads), so today MongoDB holds a copy that the bridge keeps
fresh. Treat that copy as a cache, not as a second set of books: anything entered on the site
should end up in Tally, and new features should be designed so they can move to "write to Tally"
later. Solving "direct to Tally yet fast" is a planned future piece of work.

## Layout

| Folder | What | Tests |
|---|---|---|
| `bridge/` | Python, standard library only. Runs every 3 min as a Windows task on the Tally server (tallyprimecloud.in, TallyPrime 7, port 9565). Reads orders/accounts, writes Sales Orders into `Test` when `allow_writes = yes`. | `python3 -m pytest -q tests` |
| `mern/server/` | Express 5 + Mongoose 9, MongoDB Atlas M0 (db `snj`). The dashboard's API (`dashboard.js`), logins, and what the bridge sends (`/api/sync`, `/api/bridge/*`). | `npm test` in `mern/server` (needs `fastdl.mongodb.org` reachable for mongodb-memory-server) |
| `mern/public/` | The one page everyone sees: the Sachin Dashboard screens on Tally's data. `index.html` is made by `mern/tools/from-sachin.mjs`; change that script, never the file. Since 22 Dec 2026 there are no order entry, distributor or maker screens (Sidharth's choice). | browser check: `.claude/skills/browser-qa` |
| `web/` | The first, Python (FastAPI) view-only site. Superseded by `mern/`; keep only while it is still useful. | `tests/test_end_to_end.py` |

Tally gotchas: Tally answers **zero rows** when asked for a field it doesn't know, so the bridge
falls back to shorter field lists. A `python bridge.py` on a laptop cannot reach Tally; it runs on
the server. `python bridge.py --check-accounts` prints a summary and sends nothing.

## How we build here

Follow `.claude/skills/product-workflow` for any feature bigger than a one-line fix. In short:
users first, then a written spec, then design, then small PRs with tests, then a real-browser check,
then review. Use the subagents in `.claude/agents/` for the review steps when the work is big.

### Which skill when

| Job | Use |
|---|---|
| The overall process for a feature | `product-workflow` (ours). It is the outer loop; the skills below plug into its steps. |
| Plans, TDD, debugging a bug, finishing a branch | `superpowers` (brainstorming, writing-plans, test-driven-development, systematic-debugging). Inside steps 2, 5, 7. |
| Behaviour: no silent assumptions, no over-engineering, no drive-by edits | `andrej-karpathy-skills` (karpathy-guidelines). Always. |
| Staff app and distributor portal screens | `frontend-design`, then `web-design-guidelines` to audit, then the `ux-reviewer` agent. |
| React code quality and speed | `react-best-practices`, `composition-patterns` (Vercel). Skip the Next.js/server-component rules: this is Vite + Express. |
| Speed, accessibility on slow phones | `web-quality-skills` (performance, core-web-vitals, accessibility). |
| A public marketing page (company site, catalogue landing) | `taste-skill` (design-taste-frontend). **Not** for app screens: its rules (one section per screen, hero photos) are for websites, not dashboards and forms. |
| Checking it really works | `browser-qa` (ours) with the Playwright MCP. |

- Small PRs into `mern`, one feature each, with tests. Never claim something works without running it.
- UI: phones first (distributors and floor staff use cheap Android phones on slow data), Hindi and
  English, big tap targets, numbers in Indian format (₹4,82,560, lakh/crore). No generic AI look.
- Prefer boring, maintained tools. Don't add a dependency to save ten lines.
- Challenge a weak idea, with a better option, before building it.
