---
type: regex
target:
  source: file
  path: oklch-solver.json
pattern: '^(?=[\s\S]*?\{(?=[^{}]*"key"\s*:\s*"success")(?=[^{}]*"hue"\s*:\s*152\b)(?=[^{}]*"chroma"\s*:\s*0\.13\b)[^{}]*\})(?=[\s\S]*?\{(?=[^{}]*"key"\s*:\s*"warning")(?=[^{}]*"hue"\s*:\s*72\b)(?=[^{}]*"chroma"\s*:\s*0\.11\b)[^{}]*\})(?=[\s\S]*?\{(?=[^{}]*"key"\s*:\s*"danger")(?=[^{}]*"hue"\s*:\s*26\b)(?=[^{}]*"chroma"\s*:\s*0\.185\b)[^{}]*\})(?=[\s\S]*?\{(?=[^{}]*"key"\s*:\s*"info")(?=[^{}]*"hue"\s*:\s*265\b)(?=[^{}]*"chroma"\s*:\s*0\.03\b)[^{}]*\})'
---
