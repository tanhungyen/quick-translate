export type DocumentFormat = 'txt' | 'md' | 'srt' | 'vtt'
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024
export const MAX_SEGMENT_CHARS = 3000
export const MAX_DOCUMENT_SEGMENTS = 1500
export type DocumentPart =
  { kind: 'raw'; text: string } | { kind: 'text'; text: string; index: number }
export interface TranslationDocument {
  name: string
  format: DocumentFormat
  parts: DocumentPart[]
  segments: string[]
  newline: string
  bom: boolean
}
export class DocumentError extends Error {
  constructor(
    readonly code: 'fileInvalid' | 'fileLarge' | 'fileFormat' | 'fileTokens' | 'fileIncomplete',
  ) {
    super(code)
  }
}
export function documentFormat(name: string): DocumentFormat {
  const ext = name.toLowerCase().split('.').at(-1)
  if (ext !== 'txt' && ext !== 'md' && ext !== 'srt' && ext !== 'vtt')
    throw new DocumentError('fileFormat')
  return ext
}
function validTime(value: string, vtt: boolean) {
  const parts = value.replace(',', '.').split(':')
  if (parts.length !== 3 && !(vtt && parts.length === 2)) throw new DocumentError('fileInvalid')
  const sec = Number(parts.at(-1)),
    min = Number(parts.at(-2)),
    hours = parts.length === 3 ? Number(parts[0]) : 0
  if (sec >= 60 || min >= 60 || !Number.isFinite(sec + min + hours))
    throw new DocumentError('fileInvalid')
  return hours * 3600 + min * 60 + sec
}
export function parseDocument(name: string, input: string): TranslationDocument {
  const format = documentFormat(name)
  if (
    input.length > MAX_DOCUMENT_BYTES ||
    new TextEncoder().encode(input).length > MAX_DOCUMENT_BYTES
  )
    throw new DocumentError('fileLarge')
  if (!input.trim() || input.includes('\0') || /\r(?!\n)/.test(input))
    throw new DocumentError('fileInvalid')
  const bom = input.startsWith('\uFEFF'),
    text = bom ? input.slice(1) : input
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const parts: DocumentPart[] = [],
    segments: string[] = []
  const raw = (value: string) => {
    if (value) parts.push({ kind: 'raw', text: value })
  }
  const add = (value: string, split = true) => {
    if (!value.trim()) return raw(value)
    if (!split && value.length > MAX_SEGMENT_CHARS) throw new DocumentError('fileLarge')
    while (value) {
      if (!value.trim()) {
        raw(value)
        break
      }
      let end = Math.min(value.length, MAX_SEGMENT_CHARS)
      if (end < value.length) {
        const boundary = Math.max(value.lastIndexOf('\n', end), value.lastIndexOf(' ', end))
        if (boundary > end / 2) end = boundary
        if (/[\uD800-\uDBFF]/.test(value[end - 1] ?? '')) end--
      }
      const chunk = value.slice(0, end),
        lead = chunk.match(/^\s*/)?.[0] ?? '',
        tail = chunk.match(/\s*$/)?.[0] ?? ''
      if (!chunk.trim()) {
        raw(chunk)
        value = value.slice(end)
        continue
      }
      raw(lead)
      const content = chunk.slice(lead.length, chunk.length - tail.length)
      if (content) {
        parts.push({ kind: 'text', text: content, index: segments.length })
        segments.push(content)
      }
      raw(tail)
      value = value.slice(end)
    }
  }
  if (format === 'srt' || format === 'vtt') {
    const blocks = text.split(/((?:\r?\n)[ \t]*(?:\r?\n)+)/)
    let cues = 0
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]
      if (i % 2 || !block.trim()) {
        raw(block)
        continue
      }
      if (format === 'vtt' && i === 0) {
        if (!/^WEBVTT(?:[ \t][^\r\n]*)?(?:\r?\n[^\r\n]*)*$/.test(block) || block.includes('-->'))
          throw new DocumentError('fileInvalid')
        raw(block)
        continue
      }
      if (format === 'vtt' && /^(NOTE(?:[ \t]|$)|STYLE(?:\r?\n|$)|REGION(?:\r?\n|$))/.test(block)) {
        raw(block)
        continue
      }
      const lines = block.split(/\r?\n/),
        at = lines[0]?.includes('-->') ? 0 : 1
      if (format === 'srt' && (at !== 1 || !/^\d+$/.test(lines[0])))
        throw new DocumentError('fileInvalid')
      const stamp = lines[at]?.match(
        /^((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3})(?:[ \t].*)?$/,
      )
      if (
        stamp &&
        (format === 'srt'
          ? stamp[1].includes('.') || stamp[2].includes('.')
          : stamp[1].includes(',') || stamp[2].includes(','))
      )
        throw new DocumentError('fileInvalid')
      if (!stamp || validTime(stamp[1], format === 'vtt') > validTime(stamp[2], format === 'vtt'))
        throw new DocumentError('fileInvalid')
      const match = block.match(at === 0 ? /^[^\r\n]*\r?\n/ : /^[^\r\n]*\r?\n[^\r\n]*\r?\n/)
      if (!match || !block.slice(match[0].length).trim()) throw new DocumentError('fileInvalid')
      raw(match[0])
      add(block.slice(match[0].length), false)
      cues++
    }
    if (!cues) throw new DocumentError('fileInvalid')
  } else {
    const prose = (value: string) =>
      value.split(/((?:\r?\n)[ \t]*(?:\r?\n)+)/).forEach((p, n) => (n % 2 ? raw(p) : add(p)))
    if (format === 'txt') prose(text)
    else {
      let pending = '',
        fence = '',
        fenceLength = 0
      const flush = () => {
        prose(pending)
        pending = ''
      }
      for (const line of text.match(/[^\n]*(?:\n|$)/g) ?? []) {
        if (!line) continue
        const marker = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/)
        if (fence) {
          raw(line)
          if (
            marker &&
            marker[1][0] === fence &&
            marker[1].length >= fenceLength &&
            line.slice(marker[0].length).trim() === ''
          )
            fence = ''
        } else if (marker) {
          flush()
          raw(line)
          fence = marker[1][0]
          fenceLength = marker[1].length
        } else if (/^(?: {4}|\t)/.test(line)) {
          flush()
          raw(line)
        } else pending += line
      }
      flush()
    }
  }
  if (segments.length > MAX_DOCUMENT_SEGMENTS) throw new DocumentError('fileLarge')
  return { name, format, parts, segments, newline, bom }
}
export interface ProtectedText {
  text: string
  tokens: { key: string; value: string }[]
}
export function protectText(
  text: string,
  index: number,
  unchanged: readonly string[] = [],
): ProtectedText {
  if (/QTKEEP\d+X\d+END/.test(text)) throw new DocumentError('fileTokens')
  const tokens: ProtectedText['tokens'] = []
  const token = (value: string) => {
    const key = 'QTKEEP' + index + 'X' + tokens.length + 'END'
    tokens.push({ key, value })
    return key
  }
  const alternatives = [...new Set(unchanged)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern =
    /`[^`\r\n]+`|(?:https?:\/\/|www\.)[^\s<>\])]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|<[^>\r\n]+>|\{\{[^}\r\n]+\}\}|\$\{[^}\r\n]+\}|\{[\w.:-]+\}|%(?:\d+\$)?[sdif]|\b[A-Z]+[-_][A-Z0-9_-]+\b|\b[A-Za-z]{1,8}\d+[A-Za-z0-9_-]*\b|\b\d+(?:[.,:/-]\d+)*(?:\s?(?:mm|cm|km|kg|mg|GB|MB|Hz|ms|kΩ|Ω|µF|mA|kW|V|A|W|°F|°C|%))?|^[ \t]*(?:#{1,6}[ \t]+|>[ \t]*|[-*+][ \t]+|\d+[.)][ \t]+)|(?<=\])\([^\r\n)]+\)|[*_~|[\]]/gim
  return {
    text: text.replace(
      alternatives.length
        ? new RegExp(alternatives.join('|') + '|' + pattern.source, pattern.flags)
        : pattern,
      (value) => {
        return token(value)
      },
    ),
    tokens,
  }
}
export function restoreText(value: string, protectedText: ProtectedText) {
  let result = value
  for (const { key, value: original } of protectedText.tokens) {
    if (result.split(key).length !== 2) throw new DocumentError('fileTokens')
    result = result.replace(key, () => original)
  }
  if (/QTKEEP\d+X\d+END/.test(result) || !result.trim()) throw new DocumentError('fileTokens')
  return result
}
export function verifyProtectedContent(source: string, translated: string) {
  const values = (text: string) =>
    protectText(text, 9999)
      .tokens.map((t) => t.value)
      .sort()
  if (JSON.stringify(values(source)) !== JSON.stringify(values(translated)))
    throw new DocumentError('fileTokens')
  const tags = (text: string) => text.match(/<[^>\r\n]+>/g) ?? []
  if (JSON.stringify(tags(source)) !== JSON.stringify(tags(translated)))
    throw new DocumentError('fileTokens')
}
function wrapCue(value: string, width: number, newline: string) {
  const rows: string[] = []
  for (const line of value.split(/\r?\n/)) {
    let row = ''
    for (const word of line.match(/(?:<[^>]*>|[^\s])+/g) ?? []) {
      const candidate = row ? row + ' ' + word : word
      if (row && Array.from(candidate.replace(/<[^>]*>/g, '')).length > width) {
        rows.push(row)
        row = word
      } else row = candidate
    }
    rows.push(row)
  }
  return rows.join(newline)
}
export function renderDocument(
  doc: TranslationDocument,
  translations: readonly (string | undefined)[],
  lineWidth = 0,
) {
  if (lineWidth !== 0 && (!Number.isInteger(lineWidth) || lineWidth < 20 || lineWidth > 100))
    throw new DocumentError('fileInvalid')
  return (
    (doc.bom ? '\uFEFF' : '') +
    doc.parts
      .map((p) => {
        if (p.kind === 'raw') return p.text
        const value = translations[p.index]
        if (!value?.trim()) throw new DocumentError('fileIncomplete')
        if (doc.format === 'srt' || doc.format === 'vtt') {
          if (value.includes('-->') || /\r?\n[ \t]*\r?\n/.test(value))
            throw new DocumentError('fileTokens')
          return lineWidth
            ? wrapCue(value, lineWidth, doc.newline)
            : value.replace(/\r?\n/g, doc.newline)
        }
        return value.replace(/\r?\n/g, doc.newline)
      })
      .join('')
  )
}
