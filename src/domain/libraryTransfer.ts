import { z } from 'zod'
import { parseTerms, parseStyles } from './terminology'
import type { GlossaryTerm, TranslationStyle } from '../types'
const columns = [
  'id',
  'source',
  'target',
  'sourceLanguage',
  'targetLanguage',
  'enabled',
  'preserve',
  'note',
] as const
function csvRows(text: string) {
  const rows: string[][] = []
  let row: string[] = [],
    cell = '',
    quote = false,
    closed = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          quote = false
          closed = true
        }
      } else cell += c
      continue
    }
    if (c === '"') {
      if (cell || closed) throw new Error('fileInvalid')
      quote = true
      continue
    }
    if (c === ',' || c === '\n' || c === '\r') {
      row.push(cell)
      cell = ''
      closed = false
      if (c !== ',') {
        if (c === '\r' && text[i + 1] === '\n') i++
        rows.push(row)
        row = []
      }
      continue
    }
    if (closed) throw new Error('fileInvalid')
    cell += c
  }
  if (quote) throw new Error('fileInvalid')
  if (cell || row.length || closed) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}
const safe = (v: string) => (/^[=+@\-\t\r']/.test(v) ? "'" + v : v)
const unsafe = (v: string) => (/^'[=+@\-\t\r']/.test(v) ? v.slice(1) : v)
export function exportTerms(terms: GlossaryTerm[], format: 'json' | 'csv') {
  const parsed = parseTerms(terms)
  if (format === 'json') return JSON.stringify({ version: 1, terms: parsed }, null, 2)
  const quote = (s: string) => '"' + safe(s).replaceAll('"', '""') + '"'
  return [
    columns.join(','),
    ...parsed.map((t) => columns.map((k) => quote(String(t[k] ?? ''))).join(',')),
  ].join('\r\n')
}
export function importTerms(text: string, format: 'json' | 'csv') {
  if (text.length > 2 * 1024 * 1024) throw new Error('fileLarge')
  if (format === 'json') {
    const data = z
      .object({ version: z.literal(1), terms: z.unknown() })
      .strict()
      .parse(JSON.parse(text))
    return parseTerms(data.terms)
  }
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''))
  if (head?.join(',') !== columns.join(',')) throw new Error('fileInvalid')
  return parseTerms(
    rows
      .filter((r) => r.some(Boolean))
      .map((row) => {
        if (row.length !== columns.length) throw new Error('fileInvalid')
        const obj: Record<string, unknown> = {}
        columns.forEach((k, i) => {
          const value = unsafe(row[i])
          if (k === 'enabled' || k === 'preserve') {
            if (value !== 'true' && value !== 'false' && value !== '')
              throw new Error('fileInvalid')
            if (value) obj[k] = value === 'true'
          } else if (value || k === 'source' || k === 'target' || k === 'id') obj[k] = value
        })
        return obj
      }),
  )
}
export function exportStyles(styles: TranslationStyle[]) {
  return JSON.stringify({ version: 1, styles: parseStyles(styles) }, null, 2)
}
export function importStyles(text: string) {
  if (text.length > 2 * 1024 * 1024) throw new Error('fileLarge')
  const value = z
    .object({ version: z.literal(1), styles: z.unknown() })
    .strict()
    .parse(JSON.parse(text))
  return parseStyles(value.styles).map((s) => ({ ...s, isBuiltIn: false }))
}
