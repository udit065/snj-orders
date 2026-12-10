---
name: tally-safety
description: Rules and checklist for any change that reads from or writes to Tally through the bridge. Use before editing bridge/, the /api/sync route, or anything that creates vouchers.
---

# Working safely with Tally

## Facts
- TallyPrime 7 (Edit Log) hosted on tallyprimecloud.in. Staff see a locked-down remote window.
- The bridge (`bridge/bridge.py`) runs there as a Windows scheduled task every 3 minutes
  (`install-task.cmd`), talks to `http://localhost:9565`, and sends JSON to the website over HTTPS.
- Companies: real `SN JAIN INDUSTRIES PVT LTD - (26-27)`; test copy `Test` (data folder 100008).
  The bridge skips a round when the configured company isn't open in Tally and logs which are.
- Tally returns **zero rows** for an unknown field. Keep the fallback field lists in `tally.py`.
- `config.ini` is read without `%` interpolation (`Sale Local 5%` broke it once).
- Sales ledger: `Sale Local 5%` for UP customers (GSTIN starts `09`), `Sale Central 5%` otherwise.
- Each new order is written once. If Tally's answer is lost the website shows "check Tally";
  never retry a write automatically.

## Checklist for a change
- [ ] Reads and writes still target `company = Test` / `write_company = Test`.
- [ ] Writes still need `allow_writes = yes` and go only through `bridge/writer.py`'s checks.
- [ ] No new inbound port, no Tally port exposed. Bridge only makes outgoing HTTPS calls.
- [ ] Works with Tally's real XML: add a fixture in `tests/fixtures/` from real (Test) output,
      with names and amounts made up if they're sensitive.
- [ ] A lost or repeated sync can't create a duplicate voucher (idempotent by order id).
- [ ] The bridge stays standard-library Python, so the server needs nothing installed.
- [ ] `python3 -m pytest -q tests` passes.
- [ ] The person who runs the bridge on the server knows which new file to copy there.

Ask the `tally-bridge-reviewer` agent to check the diff when the change is more than a few lines.
