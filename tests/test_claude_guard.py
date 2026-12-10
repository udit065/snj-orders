"""The Claude Code guard hook (.claude/hooks/guard.py) blocks the risky steps."""
import json
import pathlib
import subprocess
import sys

GUARD = pathlib.Path(__file__).resolve().parents[1] / ".claude" / "hooks" / "guard.py"


def decision(tool, **tool_input):
    out = subprocess.run([sys.executable, str(GUARD)], input=json.dumps({"tool_name": tool, "tool_input": tool_input}),
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)["hookSpecificOutput"]["permissionDecision"] if out.strip() else None


def test_real_company_writes_are_denied():
    assert decision("Write", file_path="bridge/config.example.ini",
                    content="write_company = SN JAIN INDUSTRIES PVT LTD - (26-27)") == "deny"
    assert decision("Write", file_path="bridge/config.example.ini", content="write_company = Test") is None


def test_secrets_stay_out_of_the_chat():
    assert decision("Edit", file_path="mern/.env", new_string="x") == "deny"
    assert decision("Bash", command="cat bridge/config.ini") == "deny"
    assert decision("Bash", command="echo $BRIDGE_TOKEN") == "deny"
    assert decision("Bash", command='test -n "$BRIDGE_TOKEN"') is None


def test_pushing_to_the_live_branch_asks_first():
    assert decision("Bash", command="git push -u origin mern") == "ask"
    assert decision("Bash", command="git push origin HEAD:main") == "ask"
    assert decision("Bash", command="git push -u origin claude/project-thread-5lnd5o") is None
