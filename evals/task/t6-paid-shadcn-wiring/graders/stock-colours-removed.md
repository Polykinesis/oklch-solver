---
type: regex
target:
  source: file
  path: app/globals.css
match: not_contains
pattern: '--[a-z0-9-]+\s*:\s*oklch\('
---
