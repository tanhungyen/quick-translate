/* global require, process, console, __dirname, Buffer, performance, setInterval, clearInterval, AbortSignal */
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { createWorker, OEM, PSM } = require('tesseract.js')
const texts = require('./ocr-samples.json')
const root = path.resolve(__dirname, '..')
const dir = path.join(root, 'build/qa080')
const model = {
  vi: 'vie+eng',
  en: 'eng',
  fr: 'fra',
  de: 'deu',
  es: 'spa',
  it: 'ita',
  pt: 'por',
  ja: 'jpn+eng',
  ko: 'kor+eng',
  zh: 'chi_sim+chi_tra+eng',
  th: 'tha+eng',
}
const all = 'vie+eng+jpn+kor+chi_sim+chi_tra+fra+deu+spa+ita+por+tha'
const fonts = { ja: 'Yu Gothic', ko: 'Malgun Gothic', zh: 'Microsoft YaHei', th: 'Leelawadee UI' }
const samples = Object.entries(texts).flatMap(([language, lines]) => {
  assert.equal(lines.length, 10)
  return lines.map((text, index) => ({
    id: language + '-' + index,
    language,
    text,
    font: fonts[language] || 'Arial',
    size: [24, 28, 32, 36, 40][index % 5],
    kind: 'clean',
  }))
})
assert.equal(samples.length, 110)
for (const [i, language] of Object.keys(texts).entries()) {
  samples.push({
    id: 'mixed-' + language,
    language,
    text: texts[language][0] + '\nOrder ABC-123 / 2026',
    font: fonts[language] || 'Arial',
    size: 28,
    kind: 'mixed',
  })
  samples.push({
    id: 'difficult-' + language,
    language,
    text: texts[language][1],
    font: fonts[language] || 'Arial',
    size: i % 2 ? 18 : 24,
    effect: i % 3 === 0 ? 'blur' : i % 3 === 1 ? 'dark' : 'rotate',
    kind: 'difficult',
  })
}
for (const [i, text] of [
  '',
  '',
  '',
  'ABC-123 2.2 kΩ https://example.org',
  '東京都中央区',
  '東京都中央区',
  '產品編號 123',
  '产品编号 123',
].entries()) {
  samples.push({
    id: 'edge-' + i,
    language: i === 5 ? 'ja' : 'zh',
    text,
    font: 'Microsoft YaHei',
    size: 32,
    effect: i === 1 ? 'dark' : undefined,
    kind: text ? 'ambiguous' : 'blank',
  })
}
assert.equal(samples.length, 140)
fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2))
const normalize = (text) => text.normalize('NFC').replace(/\s+/gu, ' ').trim()
function cer(expected, actual) {
  const a = Array.from(normalize(expected)),
    b = Array.from(normalize(actual))
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length] / Math.max(1, a.length)
}
assert.equal(cer('é', 'e\u0301'), 0)
assert.equal(cer('abc', 'axc'), 1 / 3)
assert.equal(cer('', 'x'), 1)
async function generate() {
  const saved = new Set()
  let hold, renderError
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      return res.end('<!doctype html><img src="/hold"><script src="/render.js"></script>')
    }
    if (req.url === '/render.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(fs.readFileSync(path.join(__dirname, 'ocr-render.js')))
    }
    if (req.url === '/samples') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify(samples))
    }
    if (req.url === '/hold') {
      hold = res
      return
    }
    if (req.url === '/done') {
      res.end('ok')
      hold?.end()
      return
    }
    let data = ''
    req.on('data', (part) => {
      data += part
    })
    req.on('end', () => {
      if (req.url === '/error') {
        renderError = data
        res.end()
        hold?.end()
        return
      }
      const id = req.url.slice('/save/'.length)
      if (!req.url.startsWith('/save/') || !samples.some((s) => s.id === id)) {
        res.writeHead(404)
        res.end()
        return
      }
      fs.writeFileSync(path.join(dir, 'images', id + '.png'), Buffer.from(data, 'base64'))
      saved.add(id)
      res.end('ok')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const args = [
      '--headless',
      '--disable-gpu',
      '--disable-background-networking',
      '--no-first-run',
      '--user-data-dir=' + path.join(dir, 'render-profile'),
      '--dump-dom',
      '--timeout=60000',
      'http://127.0.0.1:' + server.address().port,
    ]
    await new Promise((resolve, reject) =>
      cp.execFile(edge, args, { windowsHide: true, timeout: 80000 }, (e) =>
        e ? reject(e) : resolve(),
      ),
    )
    assert.equal(renderError, undefined)
    assert.equal(saved.size, 140)
    write('samples.json', samples)
    console.log('Rendered 140 original synthetic samples: 110 clean and 30 edge cases.')
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
async function benchmark(mode) {
  assert(['auto', 'manual', 'baseline', 'block', 'routed'].includes(mode))
  const { createAutoRecognizer, autoOcrLanguages } = await import(
    pathToFileURL(path.join(root, 'src/infrastructure/ocrRecognition.ts')).href
  )
  assert.equal(all, autoOcrLanguages)
  const selected = process.env.OCR_PILOT
    ? samples.filter((s) => s.kind === 'clean' && /-[04]$/.test(s.id))
    : samples
  let worker,
    current,
    autoRead,
    peakRss = process.memoryUsage().rss
  const memory = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage().rss)
  }, 100)
  const rows = []
  try {
    for (const sample of selected) {
      const lang = ['auto', 'block', 'routed'].includes(mode)
        ? all
        : mode === 'baseline'
          ? 'vie+eng'
          : model[sample.language]
      let initMs = 0
      const started = performance.now()
      if (current !== lang) {
        await worker?.terminate()
        worker = await createWorker(lang, OEM.LSTM_ONLY, {
          langPath: path.join(root, 'public/ocr/data'),
          cacheMethod: 'none',
          gzip: false,
        })
        await worker.setParameters({
          tessedit_pageseg_mode: mode === 'block' ? PSM.SINGLE_BLOCK : PSM.AUTO,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        })
        current = lang
        initMs = performance.now() - started
        autoRead = createAutoRecognizer(worker)
      }
      const read = performance.now()
      const image = path.join(dir, 'images', sample.id + '.png')
      const data =
        mode === 'routed'
          ? await autoRead(image, AbortSignal.timeout(30_000))
          : (await worker.recognize(image)).data
      const row = {
        id: sample.id,
        language: sample.language,
        kind: sample.kind,
        initMs,
        readMs: performance.now() - read,
        totalMs: performance.now() - started,
        confidence: data.confidence,
        cer: cer(sample.text, data.text),
        empty: !data.text.trim(),
      }
      rows.push(row)
      write(mode + (process.env.OCR_PILOT ? '-pilot' : '') + '.json', {
        mode,
        engine: 'Tesseract.js 7 Node native core selection',
        cpu: os.cpus()[0].model,
        ramBytes: os.totalmem(),
        peakRss,
        rows,
      })
      console.log(sample.id, 'CER', row.cer.toFixed(3), 'ms', Math.round(row.totalMs))
    }
  } finally {
    clearInterval(memory)
    await worker?.terminate()
  }
}
;(async () => {
  if (process.argv[2] === 'generate') await generate()
  else await benchmark(process.argv[2] || 'auto')
})().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
