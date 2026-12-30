import { describe, it, expect } from 'vitest'
import {
  parseDocument,
  protectText,
  restoreText,
  renderDocument,
  verifyProtectedContent,
} from './documents'
describe('document structure', () => {
  it('preserves long, unclosed and nested-looking Markdown fences locally', () => {
    const tick = String.fromCharCode(96)
    const code = tick.repeat(4) + 'js\n' + tick.repeat(3) + '\nsecret 12\n' + tick.repeat(4) + '\n'
    const text = 'Hello\n\n' + code + '\nWorld\n\n~~~\nlet z = 3'
    const doc = parseDocument('code.md', text)
    expect(doc.segments).toEqual(['Hello', 'World'])
    expect(renderDocument(doc, doc.segments)).toBe(text)
  })
  it.each(['txt', 'md', 'srt', 'vtt'])('round trips %s byte for byte', (ext) => {
    const samples: Record<string, string> = {
      txt: '\uFEFFHello\r\n\r\nWorld\r\n',
      md: '# Title\n\n~~~js\nlet a = 1\n~~~\n\nText **bold**.',
      srt: '7\r\n00:01:02,003 --> 00:01:04,005\r\nHello\r\nworld\r\n\r\n8\r\n00:01:04,005 --> 00:01:06,000\r\nNext\r\n',
      vtt: 'WEBVTT\n\nNOTE local metadata\nunchanged\n\nintro\n00:01.000 --> 00:02.000 align:start\n<v Tony>Hello</v>\n\nSTYLE\n::cue {color:red}\n',
    }
    const doc = parseDocument('sample.' + ext, samples[ext])
    expect(renderDocument(doc, doc.segments)).toBe(samples[ext])
  })
  it('preserves fenced Markdown and structural tokens', () => {
    const tick = String.fromCharCode(96),
      text =
        '# Heading\n\n' +
        tick.repeat(3) +
        'js\nlet x = 1\n' +
        tick.repeat(3) +
        '\n\nHello ' +
        tick +
        'code' +
        tick +
        ' https://example.org/a mail@site.com {{name}} AB-123 12 kg <b>bold</b>'
    const doc = parseDocument('a.md', text)
    expect(doc.segments.join('')).not.toContain('let x')
    const protectedText = protectText(doc.segments.at(-1)!, 3)
    expect(protectedText.text).not.toContain('12 kg')
    expect(restoreText(protectedText.text, protectedText)).toBe(doc.segments.at(-1))
    expect(() =>
      restoreText(protectedText.text.replace(protectedText.tokens[0].key, ''), protectedText),
    ).toThrow('fileTokens')
    expect(() =>
      restoreText(protectedText.text + protectedText.tokens[0].key, protectedText),
    ).toThrow('fileTokens')
  })
  it('splits long paragraphs without dropping whitespace or Unicode', () => {
    const text = 'Hello 😀 '.repeat(1500) + '\n' + ' '.repeat(4000) + 'end'
    const doc = parseDocument('a.txt', text)
    expect(doc.segments.every((s) => s.length <= 3000)).toBe(true)
    expect(renderDocument(doc, doc.segments)).toBe(text)
  })
  it.each([
    '1\n00:00:90,000 --> 00:01:00,000\nhello',
    '1\n00:00:02,000 --> 00:00:01,000\nhello',
    '00:00:01,000 --> 00:00:02,000\nhello',
  ])('rejects malformed SRT', (text) =>
    expect(() => parseDocument('a.srt', text)).toThrow('fileInvalid'),
  )
  it('blocks incomplete exports and injected subtitle blocks', () => {
    const d = parseDocument('a.srt', '1\n00:00:01,000 --> 00:00:02,000\nHello')
    expect(() => renderDocument(d, [])).toThrow('fileIncomplete')
    expect(() => renderDocument(d, ['Hello\n\n2'])).toThrow('fileTokens')
    expect(renderDocument(d, ['A sentence with many separate words to wrap safely'], 20)).toContain(
      'separate words to',
    )
  })
  it('rejects unsupported files, NUL and blank input', () => {
    expect(() => parseDocument('a.pdf', 'x')).toThrow('fileFormat')
    expect(() => parseDocument('a.txt', 'x\0')).toThrow('fileInvalid')
    expect(() => parseDocument('a.txt', ' ')).toThrow()
  })
})

it('rejects additional numbers and reordered HTML tags', () => {
  expect(() => verifyProtectedContent('There are 12 items', 'Có 12 và 13 mục')).toThrow(
    'fileTokens',
  )
  expect(() => verifyProtectedContent('<b>Hello</b>', '</b>Xin chào<b>')).toThrow('fileTokens')
})

it('keeps long leading whitespace byte-identical', () => {
  const text = ' '.repeat(7000) + 'end'
  const doc = parseDocument('a.txt', text)
  expect(renderDocument(doc, doc.segments)).toBe(text)
})
