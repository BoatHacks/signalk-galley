// ARCHITECTURE.md 2.8: own webapp code targets Chromium 69 (ES2017, CSS
// without flexbox gap, :is(), :where(), :has(), aspect-ratio) and loads
// nothing from the internet.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')

const PUBLIC = path.join(__dirname, '../../public')

function files (dir, ext) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'vendor' ? [] : files(p, ext)
    return p.endsWith(ext) ? [p] : []
  })
}

test('own JavaScript avoids syntax and APIs newer than Chromium 69', () => {
  const banned = [
    [/\?\.[\w([]/, 'optional chaining'],
    [/\?\?/, 'nullish coalescing'],
    [/(\|\||&&)=/, 'logical assignment'],
    [/(^|[^\w$'"])#[a-zA-Z_]\w*\s*[=(;]/, 'private field'],
    [/structuredClone|\.at\(|Object\.fromEntries|allSettled|globalThis|matchAll|replaceAll|\.flat\(|\.flatMap\(/, 'runtime API']
  ]
  for (const f of files(path.join(PUBLIC, 'js'), '.js')) {
    const src = fs.readFileSync(f, 'utf8')
    src.split('\n').forEach((line, i) => {
      for (const [re, what] of banned) {
        assert.ok(!re.test(line), `${path.relative(PUBLIC, f)}:${i + 1} uses ${what}: ${line.trim()}`)
      }
    })
  }
})

test('CSS avoids flexbox gap and selectors newer than Chromium 69', () => {
  for (const f of files(path.join(PUBLIC, 'css'), '.css')) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(!/:is\(|:where\(|:has\(|aspect-ratio|@layer|@container/.test(src), f)
    const blocks = src.match(/[^{}]+\{[^{}]*\}/g) || []
    for (const b of blocks) {
      if (/display:\s*(inline-)?flex/.test(b)) assert.ok(!/(^|[\s;{])gap\s*:/.test(b), 'flex gap in: ' + b.trim().slice(0, 80))
      if (/clamp\(/.test(b)) {
        const prop = b.match(/([\w-]+)\s*:\s*clamp\(/)[1]
        assert.ok(new RegExp('(^|[\\s;{])' + prop + '\\s*:(?!\\s*clamp)').test(b), 'clamp() without a plain fallback: ' + b.trim().slice(0, 80))
      }
    }
  }
})

test('nothing is loaded from the internet', () => {
  const all = files(PUBLIC, '.js').concat(files(PUBLIC, '.css'), files(PUBLIC, '.html'))
  for (const f of all) {
    const src = fs.readFileSync(f, 'utf8')
    assert.ok(!/(src|href)\s*=\s*["']https?:|url\(["']?https?:|from\s*["']https?:/.test(src), f)
  }
})

test('vendored modules import only by relative path', () => {
  const vendor = path.join(PUBLIC, 'vendor')
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])
  for (const f of walk(vendor).filter(p => p.endsWith('.js'))) {
    const src = fs.readFileSync(f, 'utf8')
    const specs = (src.match(/(?:from|import)\s*["'][^"']+["']/g) || []).map(s => s.replace(/.*["']([^"']+)["']/, '$1'))
    for (const s of specs) assert.ok(s.startsWith('./') || s.startsWith('../'), `${path.relative(PUBLIC, f)} imports ${s}`)
  }
})
