#!/usr/bin/env bash
# Stage the CLI that scripts/eval-stage.ts built, stop npm's update check (the sandbox blocks
# it and reports it to the agent), then lay the solved project over it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -P)"
cp -R "$here/../../../../runtime/." .
printf 'update-notifier=false\n' > "$HOME/.npmrc"
cp -R "$here/fixture/." .
