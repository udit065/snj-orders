#!/usr/bin/env python3
"""PreToolUse guard for SNJ Orders.

Stops the three mistakes that would hurt the business:
  1. Pointing Tally writes at the real company instead of "Test".
  2. Reading or printing secrets (.env, bridge/config.ini, tokens).
  3. Pushing straight to `mern` (Render deploys it to the live site) or `main`.
Reads the hook event as JSON on stdin and answers with a permission decision.
"""
import json
import re
import sys

REAL_COMPANY = re.compile(r"SN\s*JAIN\s*INDUSTRIES\s*PVT", re.I)
WRITE_KEY = re.compile(r"^\s*(write_company|company)\s*=\s*(.+)$", re.I | re.M)
SECRET_FILE = re.compile(r"(^|[/\\])(\.env(\.[\w-]+)?|config\.ini)$")
SECRET_READ = re.compile(
    r"(\b(cat|less|more|head|tail|type|bat|nl|sed|awk|grep|strings|xxd|base64)\b[^|;&]*"
    r"(\.env\b|bridge[/\\]config\.ini))"
    r"|\b(printenv|echo)\b[^|;&]*\b(BRIDGE_TOKEN|MONGODB_URI|SESSION_SECRET|STAFF_LOGINS)\b",
    re.I,
)
PROTECTED_PUSH = re.compile(r"\bgit\s+push\b.*\b(origin\s+)?(HEAD:)?(mern|main)\b(?!-)")


def decide(kind, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": kind,
        "permissionDecisionReason": reason,
    }}))
    sys.exit(0)


def check_text_for_real_company(text):
    for m in WRITE_KEY.finditer(text or ""):
        if REAL_COMPANY.search(m.group(2)):
            decide("deny", "SNJ rule: Tally reads/writes go to the company \"Test\" only. "
                           "Switching to the real company needs the accountant's check and Sidharth's "
                           "written go-ahead; do not change it here.")


def main():
    try:
        event = json.load(sys.stdin)
    except Exception:
        sys.exit(0)
    tool = event.get("tool_name", "")
    inp = event.get("tool_input") or {}

    if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        path = inp.get("file_path") or inp.get("notebook_path") or ""
        if SECRET_FILE.search(path) and not path.endswith("config.example.ini"):
            decide("deny", f"SNJ rule: {path} holds secrets (tokens, passwords). "
                           "Edit the example file instead and tell the person what to change by hand.")
        texts = [inp.get("content"), inp.get("new_string")]
        texts += [e.get("new_string") for e in inp.get("edits") or []]
        for t in texts:
            check_text_for_real_company(t)

    if tool == "Bash":
        cmd = inp.get("command", "")
        if SECRET_READ.search(cmd):
            decide("deny", "SNJ rule: don't print secrets into the conversation. "
                           "Check that a setting exists (e.g. `test -n \"$BRIDGE_TOKEN\"`) instead of showing it.")
        check_text_for_real_company(cmd)
        if PROTECTED_PUSH.search(cmd):
            decide("ask", "Pushing to mern/main deploys the live website (Render). "
                          "Work on a claude/* branch and open a PR unless the person asked for this push.")
    sys.exit(0)


if __name__ == "__main__":
    main()
