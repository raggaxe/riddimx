// npm run ui:audit — counts what in the CSS is off the design-system scales (src/ui/tokens.css).
// Prints totals per file and the worst offenders. Pass --strict to exit 1 when src/ui/ has any finding,
// so the base components stay clean while the old styles.css moves over.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const FS = new Set([9, 10, 11, 13, 16, 20])
const RADIUS = new Set(['0', '0px', '6px', '50%', '999px'])
const files = ['src/styles.css', ...readdirSync('src/ui').filter((f) => f.endsWith('.css')).map((f) => join('src/ui', f))]
const strict = process.argv.includes('--strict')
let uiFindings = 0

for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n')
  const isTokens = file.endsWith('tokens.css')
  const hex = new Map()
  const fonts = new Map()
  const radii = new Map()
  const small = []
  lines.forEach((line, i) => {
    if (isTokens) return // tokens are where raw values belong
    for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) hex.set(m[0].toLowerCase(), (hex.get(m[0].toLowerCase()) ?? 0) + 1)
    const fs = line.match(/font-size:\s*([\d.]+)px/)
    if (fs) {
      const v = Number(fs[1])
      if (v < 9) small.push(`${file}:${i + 1}  ${v}px`)
      else if (!FS.has(v)) fonts.set(v, (fonts.get(v) ?? 0) + 1)
    }
    const r = line.match(/border-radius:\s*([^;]+);/)
    if (r && !r[1].includes('var(') && !r[1].includes('calc(')) {
      for (const part of r[1].trim().split(/\s+/)) if (!RADIUS.has(part)) radii.set(part, (radii.get(part) ?? 0) + 1)
    }
  })
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0)
  const total = sum(hex) + sum(fonts) + sum(radii) + small.length
  if (file.startsWith('src/ui/')) uiFindings += total
  console.log(`\n${file}  (${lines.length} lines)`)
  console.log(`  raw colours     ${sum(hex)} uses, ${hex.size} distinct`)
  console.log(`  font off scale  ${sum(fonts)}  ${[...fonts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v, n]) => `${v}px×${n}`).join(' ')}`)
  console.log(`  radius off      ${sum(radii)}  ${[...radii].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v, n]) => `${v}×${n}`).join(' ')}`)
  console.log(`  label < 9px     ${small.length}`)
  small.slice(0, 12).forEach((s) => console.log('    ' + s))
}
console.log(`\nsrc/ui findings: ${uiFindings}`)
if (strict && uiFindings) process.exit(1)
