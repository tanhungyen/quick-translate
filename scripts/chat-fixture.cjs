/* global require, process, console */
/* eslint-disable @typescript-eslint/no-require-imports */
const https = require('node:https'),
  http = require('node:http'),
  fs = require('node:fs'),
  cp = require('node:child_process'),
  os = require('node:os'),
  path = require('node:path')
const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qt-chat-'))
const cert = path.join(d, 'cert.pem'),
  key = path.join(d, 'key.pem')
const openssl = fs.existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
  ? 'C:/Program Files/Git/usr/bin/openssl.exe'
  : 'openssl'
const run = (...args) => cp.execFileSync(openssl, args, { cwd: d, stdio: 'ignore' })
run(
  'req',
  '-new',
  '-x509',
  '-newkey',
  'rsa:2048',
  '-nodes',
  '-keyout',
  'root.key',
  '-out',
  'root.pem',
  '-days',
  '1',
  '-subj',
  '/CN=QT Test Root',
  '-addext',
  'basicConstraints=critical,CA:TRUE',
)
run(
  'req',
  '-new',
  '-newkey',
  'rsa:2048',
  '-nodes',
  '-keyout',
  'key.pem',
  '-out',
  'server.csr',
  '-subj',
  '/CN=127.0.0.1',
)
fs.writeFileSync(
  path.join(d, 'ext'),
  'subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n',
)
run(
  'x509',
  '-req',
  '-in',
  'server.csr',
  '-CA',
  'root.pem',
  '-CAkey',
  'root.key',
  '-CAcreateserial',
  '-out',
  'cert.pem',
  '-days',
  '1',
  '-extfile',
  'ext',
)
let bad = false,
  counts = [0, 0]
const sockets = new Set()
let measured = 0
const handler = (tls) => async (req, res) => {
  const post = req.method === 'POST'
  const timing = tls && post && req.url === '/measure/v1/chat/completions'
  const i = timing ? ++measured : ++counts[+tls]
  if (
    (!timing &&
      req.url !== (tls ? '/custom' : '/local') + '/v1/' + (post ? 'chat/completions' : 'models')) ||
    req.headers.authorization !== (tls ? 'Bearer ' + 'q'.repeat(32) : undefined)
  )
    bad = true
  let data = ''
  for await (const b of req) data += b
  if (post) {
    const payload = JSON.parse(data)
    if (payload.model !== 'team/m-1.2:fast' || payload.messages[0].content !== 'Hello!') bad = true
    if (timing) {
      sockets.add(req.socket)
      return res.end(JSON.stringify({ choices: [{ message: { content: 'Success' } }] }))
    }
    const parts = (...texts) => texts.map((text) => ({ type: 'text', text }))
    const content = tls
      ? i === 1
        ? 'Success'
        : parts('q'.repeat(16), 'q'.repeat(16))
      : parts('Xin ', 'chào')
    return res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  }
  if (!tls && i === 4) {
    res.writeHead(429, { 'Retry-After': '17' })
    return res.end('ignored')
  }
  if (i === 5) return
  if (!tls && i === 1) res.statusCode = 404
  res.end(JSON.stringify({ data: [{ id: tls ? 'q'.repeat(32) : 'team/m-1.2:fast' }] }))
}
const a = https.createServer(
    { cert: fs.readFileSync(cert), key: fs.readFileSync(key) },
    handler(true),
  ),
  b = http.createServer(handler(false))
a.listen(0, '127.0.0.1', () =>
  b.listen(0, '127.0.0.1', () => {
    const child = cp.spawn(
      'cargo',
      ['test', '--locked', 'chat::tests::loopback_servers', '--', '--ignored', '--nocapture'],
      {
        cwd: 'src-tauri',
        env: {
          ...process.env,
          QT_CA: path.join(d, 'root.pem'),
          QT_TLS: String(a.address().port),
          QT_HTTP: String(b.address().port),
        },
        stdio: 'inherit',
        windowsHide: true,
      },
    )
    child.on('exit', (code) => {
      a.close()
      b.close()
      a.closeAllConnections()
      b.closeAllConnections()
      for (const f of fs.readdirSync(d)) fs.unlinkSync(path.join(d, f))
      fs.rmdirSync(d)
      console.log({ counts, bad })
      console.log({ measured, sockets: sockets.size })
      // 21 fresh clients, one shared client, then one after clearing the slot.
      process.exitCode =
        code === 0 && !bad && counts.join() === '5,3' && measured === 43 && sockets.size === 23
          ? 0
          : 1
    })
  }),
)
