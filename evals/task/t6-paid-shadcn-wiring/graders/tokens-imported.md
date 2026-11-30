---
type: regex
target:
  source: file
  path: app/globals.css
pattern: '^(?=[\s\S]*@import\s+(?:url\()?["''][^"'']*tokens\.css["''])(?=[\s\S]*@import\s+(?:url\()?["''][^"'']*tokens\.tailwind\.css["''])'
---
