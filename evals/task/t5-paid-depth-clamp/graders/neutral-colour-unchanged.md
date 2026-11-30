---
type: regex
target:
  source: file
  path: oklch-solver.json
pattern: '"neutral"\s*:\s*\{(?=[^{}]*"hue"\s*:\s*262\.88\b)(?=[^{}]*"chroma"\s*:\s*0\.012\b)[^{}]*\}'
---
