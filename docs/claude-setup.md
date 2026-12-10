# Claude Code setup for SNJ Orders

Checked on 10 Dec 2026 with Claude Code 2.1.341. Everything below lives **in this repository**
(`.claude/`, `CLAUDE.md`), so every Claude session that opens the repo, in the cloud or on a laptop,
gets the same tools. Installing plugins only inside one cloud session would be lost when it ends.

## 1. Audit: what was there before

| Kind | Found | Verdict |
|---|---|---|
| Plugins | `cowork-plugin-management` (synced from claude.ai) | Not for coding. Leave it. |
| Account skills | docx, xlsx, pdf, pptx, skill-creator, deep-research, gstr2b-tally-reconcile, others | Useful for documents; none for building software. |
| Built-in commands | `/code-review`, `/security-review`, `/simplify`, `/init` | Good. They cover code review, so **no extra review plugin is needed**. |
| MCP servers | none configured | Gap: no browser testing, no live docs. |
| Subagents / hooks / CLAUDE.md | none in the repo | Gap: no project rules, no safety rails for Tally or secrets. |
| Environment | Node 22, Python 3.13, Docker, Playwright 1.63 + Chromium | Fine. |
| Tests | bridge/Python: 24 of 25 pass. One old `web/` test fails (`test_full_copy_goes_week_by_week_and_finishes`, KeyError `full`). Server: all 30 fail to start here because the cloud network blocks `fastdl.mongodb.org` (mongodb-memory-server download). | Fix network (see §5); look at the old test separately. |

## 2. Recommendations

All from Anthropic's official plugin directory unless noted. "Free" means no subscription beyond Claude.

### A. Essential (installed)

| Tool | What it does | Why SNJ needs it | Cost / dependencies / risk |
|---|---|---|---|
| **frontend-design** (Anthropic) | A skill that steers UI work to distinctive, production-grade design instead of the generic AI look. | The distributor portal has to beat a competitor's Frappe screens on feel and clarity. | Free. Just instructions, no code runs. |
| **playwright** (Microsoft MCP) | Lets Claude open a real browser, click, type, take screenshots. | "Never claim it works without testing it." This is how screens get tested like a user would. | Free, open source. Runs `npx @playwright/mcp@latest` (needs Node). Tested here: works. |
| **typescript-lsp** | Code intelligence for JS/TS (go to definition, errors as you type). | Fewer broken imports and wrong prop names in `mern/`. | Free. Needs `typescript-language-server` (auto-installed in cloud by the setup hook). |
| **pyright-lsp** | Same for Python. | The bridge is Python and runs where we can't debug easily. | Free. Needs `pyright` (auto-installed in cloud). |
| **security-guidance** (Anthropic) | Warns on risky code while editing, reviews the diff at the end of a turn, scans commits for live keys. | The site holds distributors' balances and logins; a leaked token reaches Tally. | Free; reviews use your Claude sign-in, so they count toward your Claude usage. Installs the Agent SDK with pip on first run. Turn off with `SECURITY_GUIDANCE_DISABLE=1`. |
| **context7** (Upstash MCP) | Fetches current docs for libraries (Express 5, React 19, Mongoose 9, Vite 8). | These versions are newer than much of Claude's training; stale examples cause bugs. | Free tier, hosted. **Blocked by this cloud's network right now**; see §5. |

### B. Recommended (not installed yet; each needs a key, account or a decision)

| Tool | What it does | Why | Cost / setup |
|---|---|---|---|
| **mongodb** (official MCP + skills) | Lets Claude look at the Atlas database: collections, indexes, slow queries. | Schema and index design, checking what the bridge actually stored. | Free. Needs a **read-only** Atlas user's connection string; you add it yourself, never in chat. |
| **render** (official) | Deploy logs, service status, `render.yaml` checks. | See why a deploy failed without copying logs by hand. | Free. Needs a Render API key (an env secret). |
| **modern-web-guidance** (Google Chrome team) | Current web best practices: performance, accessibility, PWA. | Distributors on slow phones; the portal is a home-screen app. | Free, open source. |
| **feature-dev** (Anthropic) | Explore → design → build → review agents. | Overlaps our own `product-workflow` skill; try it if ours feels thin. | Free. |
| **pr-review-toolkit** (Anthropic) | Extra review agents (tests, error handling, types). | Built-in `/code-review` already covers most of it. Add if reviews miss things. | Free. |

### C. Optional (for particular situations)

| Tool | When |
|---|---|
| **chrome-devtools-mcp** (Google) | Performance traces and network waterfalls when a page is slow. Overlaps Playwright for everything else. |
| **semgrep** | Rule-based security scanning in CI. Free tier needs a Semgrep account. |
| **claude-md-management**, **hookify** | Keep `CLAUDE.md` tidy; make new hooks from plain sentences. |
| **superpowers**, **mattpocock-skills** (community) | Opinionated TDD/brainstorm workflows. Popular, but they overlap ours; don't stack them. |
| **sentry** | Error tracking on the live site once there are real users. Free tier; needs an account. |
| **figma** | Only if a designer starts giving Figma files. |

Not recommended: NestJS or Next.js tooling (the app is Express + Vite; a rewrite buys nothing now),
SEO tooling (the portal is behind a login, so search engines don't matter), paid review services
(CodeRabbit, Greptile, Qodo) until there's a team.

## 2b. Community skills for better coding (added after review)

Sidharth asked for community skills like taste-skill. Checked each repo's licence, last update,
scripts and hooks before adding.

| Skill / plugin | From | What it does for SNJ | Licence, cost, risk |
|---|---|---|---|
| **taste-skill** (design-taste-frontend) | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill), v2.5.1, updated Nov 2026 | Anti-"AI look" design rules with a real-browser checker. Best for **public marketing pages** (an SNJ company or catalogue site). | MIT, free. 40 MB of assets; scripts need Node 22 and Chromium; fetching extra photos uses the network. Its Stop hook only runs inside a taste-skill build. **Not for app screens**: its rules are for websites. |
| **superpowers** | [obra/superpowers](https://github.com/obra/superpowers), in Anthropic's directory | Planning, test-first coding, systematic debugging, finishing a branch cleanly. | MIT, free. Adds a start-of-session note telling Claude to use its skills. |
| **andrej-karpathy-skills** | [forrestchang/andrej-karpathy-skills](https://github.com/forrestchang/andrej-karpathy-skills) | Four behaviour rules: state assumptions, keep it simple, change only what's asked, check the result. | MIT, free, text only. |
| **web-design-guidelines**, **react-best-practices**, **composition-patterns** | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) (copied into `.claude/skills/`, see `VENDORED.md`) | UI audit against 100+ accessibility and UX rules with `file:line` findings; React speed rules; cleaner component design. | MIT, free, text only. Ignore the Next.js-only rules. |
| **web-quality-skills** | [addyosmani/web-quality-skills](https://github.com/addyosmani/web-quality-skills) | Performance, Core Web Vitals and accessibility audits, which matter on cheap phones on slow data. | MIT, free, text only. |

Considered and left out: mattpocock-skills and other workflow packs (they overlap superpowers),
anthropics/skills webapp-testing (overlaps `browser-qa` + Playwright), trailofbits/skills (CodeQL
audits; worth it later for a security pass), ui-ux-pro-max (large style database, overlaps taste-skill).
CLAUDE.md has a "Which skill when" table so they don't compete.

On a laptop these install the same way from the project settings; Claude Code offers to add the
three marketplaces the first time you open the repo.

## 3. What was created for SNJ

| File | What |
|---|---|
| `CLAUDE.md` | Project rules every session reads: Test-only Tally, no secrets, `mern` is live, layout, how to test. |
| `.claude/settings.json` | Turns on the 6 plugins, the two hooks, and blocks Claude from reading `.env` and `bridge/config.ini`. |
| `.claude/hooks/guard.py` | Blocks: pointing Tally at the real company; printing or editing secrets. Asks first: pushing to `mern`/`main`. Tested in `tests/test_claude_guard.py`. |
| `.claude/hooks/session-setup.sh` | Cloud sessions only: installs the language servers and project dependencies at start. |
| `.claude/skills/product-workflow` | The 10-step build process with a gate at each step. |
| `.claude/skills/browser-qa` (+ `check.cjs`) | Runs the site, screenshots phone and desktop, flags sideways scroll, small tap targets, unlabeled fields, console errors. Tested on the login page. |
| `.claude/skills/tally-safety` | Tally facts and a checklist for any bridge change. |
| `.claude/agents/product-strategist` | Attacks a feature idea before it's built, against the client deck and the Frappe competitor. |
| `.claude/agents/ux-reviewer` | Reviews screenshots for phone fit, polish, Hindi, accessibility. |
| `.claude/agents/tally-bridge-reviewer` | Strict review of anything that touches Tally. |

## 4. On your laptop

The cloud uses the directory named `anthropic-plugin-directory`. On a laptop the same plugins come
from `claude-plugins-official`. Once, in the repo folder:

```
claude plugin install frontend-design@claude-plugins-official --scope project
claude plugin install playwright@claude-plugins-official --scope project
claude plugin install typescript-lsp@claude-plugins-official --scope project
claude plugin install pyright-lsp@claude-plugins-official --scope project
claude plugin install security-guidance@claude-plugins-official --scope project
claude plugin install context7@claude-plugins-official --scope project
npm i -g typescript-language-server typescript pyright
```

Use `--scope local` instead if you don't want your laptop's choice written into the shared settings file.

## 5. Needs you (manual setup)

1. **Allow two hosts in the cloud environment's network settings:** `fastdl.mongodb.org` (so server
   tests and the full browser check can run) and `mcp.context7.com` (live docs).
2. **Optional:** a read-only MongoDB Atlas user and a Render API key, saved as environment secrets, if
   you want the mongodb and render plugins.

## Sources

- Anthropic official plugin directory: https://github.com/anthropics/claude-plugins-official (marketplace.json, 316 plugins, read 10 Dec 2026)
- Overview of official plugins: https://designrevision.com/blog/official-claude-code-plugins
- Playwright MCP: https://claude.com/marketplace/plugins/playwright
