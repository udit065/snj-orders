---
name: product-workflow
description: SNJ's 10-step way to build a feature end to end, from users and spec to browser test and review. Use for any feature, screen or flow bigger than a one-line fix.
---

# SNJ product workflow

Work through the steps in order. Each step has an **output** and a **gate**. Don't move on until
the gate passes. Scale it down for small work: a copy change needs steps 6 to 8 only.

## 1. Understand the users
Who uses this (staff, distributor, cutter/fabricator, packer, accountant)? What do they do today
(phone call, WhatsApp, Tally screen, paper pad)? What does it cost them?
**Output:** 3 to 5 lines: user, job, today's pain, how we'll know it's better.
**Gate:** you can name one real person or role who'd use it this week.

## 2. Requirements, challenged
Write the smallest version that solves the pain. List what's out of scope. Check it against the
client deck (`SNJ-Distributor-Portal-Presentation.pdf` in project files) and the competitor's
Frappe screens (`SN Jain Frappe Screenshots.pdf`): do better, not more. Ask the `product-strategist`
agent to attack it if the feature takes more than a day.
**Output:** a short spec in the PR description or `docs/specs/<feature>.md`.
**Gate:** every requirement says where its data comes from (Tally via bridge, or entered here).

## 3. Architecture and data
Decide: is Tally the source of truth, or this app? Anything that touches GST, ledgers or stock
stays in Tally; the app may *create* vouchers in `Test` only through `bridge/writer.py`.
Sketch the Mongo collections and indexes, the API routes, and what the bridge sends.
**Gate:** the `tally-safety` skill's checklist passes. Big changes (new service, new database,
paid hosting) need Sidharth's yes before you build.

## 4. UI/UX design
Load the `frontend-design` skill. Design phone-first at 360 px, then desktop. Use the existing
`mern/client/src/style.css` tokens and `components/ui.jsx` before inventing new ones. Every
screen needs its empty, loading, error and "data is N minutes old" states. Hindi strings go in
`i18n.jsx`.
**Gate:** you can describe the screen's one main action in a sentence.

## 5. Break it down
Split into PR-sized tasks (half a day each at most). Server and client can be separate PRs.

## 6. Build
Clean, small functions; match the code style around you. No new dependency without a reason.

## 7. Tests
Server: `node --test` with supertest in `mern/server/test/`. Bridge: pytest with
`tests/fake_tally.py`. Write the test that would have caught the bug, not one that restates
the code. Run only what failed while fixing.

## 8. Real browser check
Use the `browser-qa` skill: run the app, click through the flow on a phone-size and a desktop
viewport, look at the screenshots yourself, and fix what looks wrong.
**Gate:** no console errors, no horizontal scroll at 360 px, text readable, Hindi fits.

## 9. Review
Run `/code-review` and `/security-review` on the diff. For UI work, ask the `ux-reviewer` agent.
For any bridge or Tally change, ask the `tally-bridge-reviewer` agent.

## 10. Improve and ship
Fix what the reviews found, then write the PR: what changed for the user, how you tested,
screenshots, what's left. Open it into `mern`. After merge, check the live site.
