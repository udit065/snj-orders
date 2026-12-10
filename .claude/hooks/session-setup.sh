#!/usr/bin/env bash
# SessionStart: in Claude's cloud containers, install the few tools the plugins need.
# On a laptop it does nothing (install them once yourself; see docs/claude-setup.md).
[ -n "$CLAUDE_CODE_REMOTE" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
# Commits are udit065's, not Claude's (CLAUDE.md rule 6).
git config user.name "udit065"
git config user.email "72402491+udit065@users.noreply.github.com"
missing=()
command -v typescript-language-server >/dev/null || missing+=(typescript-language-server typescript)
command -v pyright-langserver >/dev/null || missing+=(pyright)
[ ${#missing[@]} -gt 0 ] && npm install -g --silent "${missing[@]}" >/dev/null 2>&1
python3 -c "import fastapi" 2>/dev/null || pip install -q -r requirements.txt >/dev/null 2>&1
for d in mern/server mern/client; do
  [ -d "$d/node_modules" ] || (cd "$d" && npm ci --silent >/dev/null 2>&1)
done
echo "SNJ setup ready: LSPs, Python and Node dependencies installed. Read CLAUDE.md first."
exit 0
