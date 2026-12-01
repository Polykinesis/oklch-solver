---
type: regex
target:
  source: file
  path: app/globals.css
match: not_contains
pattern: '--tw-ring-shadow|outline:\s*\d'
---
