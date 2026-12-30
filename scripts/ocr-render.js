/* global document, fetch */
async function render() {
  const samples = await (await fetch('/samples')).json()
  for (const sample of samples) {
    const c = document.createElement('canvas')
    c.width = 1200
    c.height = 260
    const x = c.getContext('2d')
    x.fillStyle = sample.effect === 'dark' ? '#162030' : 'white'
    x.fillRect(0, 0, c.width, c.height)
    x.font = sample.size + 'px "' + sample.font + '", sans-serif'
    await document.fonts.load(x.font)
    x.fillStyle = sample.effect === 'dark' ? '#f8fafc' : '#111827'
    x.textBaseline = 'top'
    if (sample.effect === 'blur') x.filter = 'blur(0.7px)'
    if (sample.effect === 'rotate') {
      x.translate(12, 0)
      x.rotate(0.04)
    }
    let y = 36
    for (const paragraph of sample.text.split('\n')) {
      let line = ''
      for (const char of paragraph) {
        if (x.measureText(line + char).width > 1100) {
          x.fillText(line, 36, y)
          y += sample.size * 1.7
          line = ''
        }
        line += char
      }
      x.fillText(line, 36, y)
      y += sample.size * 1.7
    }
    const response = await fetch('/save/' + sample.id, {
      method: 'POST',
      body: c.toDataURL('image/png').split(',')[1],
    })
    if (!response.ok) throw Error('Save failed')
  }
  await fetch('/done', { method: 'POST' })
}
render().catch((e) => fetch('/error', { method: 'POST', body: String(e) }))
