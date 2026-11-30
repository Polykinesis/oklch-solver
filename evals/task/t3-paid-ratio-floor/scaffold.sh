#!/usr/bin/env bash
# Stage the CLI that scripts/eval-stage.ts built, and stop npm's update check, which the
# sandbox blocks and reports to the agent. No fixture: the question needs no project.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
cp -R "$here/../../../../runtime/." .
printf 'update-notifier=false\n' > "$HOME/.npmrc"
