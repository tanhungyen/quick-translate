import { it, expect } from 'vitest'
import { builtInStyles } from '../data'
import { applicableTerms, compileStyle, parseTerms, ruleWarnings } from './terminology'
import { importTerms, exportTerms, importStyles, exportStyles } from './libraryTransfer'
const term = {
  id: 'one',
  source: 'API',
  target: 'giao diện',
  sourceLanguage: 'en',
  targetLanguage: 'vi',
}
it('filters disabled, language mismatch and irrelevant data', () => {
  expect(
    applicableTerms([term, { ...term, id: 'two', source: 'secret note' }], 'API works', 'en', 'vi'),
  ).toEqual([{ source: 'API', target: 'giao diện' }])
  expect(applicableTerms([{ ...term, enabled: false }], 'API', 'en', 'vi')).toEqual([])
  expect(applicableTerms([term], 'API', 'ja', 'vi')).toEqual([])
  expect(applicableTerms([{ ...term, preserve: true }], 'API', 'en', 'vi')[0].target).toBe('API')
})
it('blocks duplicates, conflicts and oversized provider payloads', () => {
  expect(() => parseTerms([term, { ...term, id: 'two', source: 'api' }])).toThrow('rulesConflict')
  expect(() =>
    applicableTerms(
      [term, { ...term, id: 'two', sourceLanguage: 'fr', target: 'autre' }],
      'API',
      'auto',
      'vi',
    ),
  ).toThrow('invalidRequest')
})
it.each(['json', 'csv'] as const)(
  'roundtrips accented data, quotes, newline and formulas in %s',
  (format) => {
    const terms = [
      { ...term, source: '=SUM(1,2)', target: 'Tiếng Việt "đúng"\nxuống dòng', note: "'literal" },
    ]
    expect(importTerms(exportTerms(terms, format), format)).toEqual(terms)
  },
)
it('rejects malformed CSV and unknown fields', () => {
  expect(() => importTerms('id,source\n1,a', 'csv')).toThrow()
  expect(() => parseTerms([{ ...term, secret: 'x' }])).toThrow()
})
it('roundtrips custom styles and compiles preferences inside limits', () => {
  const style = {
    ...builtInStyles[0],
    isBuiltIn: false,
    rules: { address: 'anh/em', avoid: 'giao diện', length: 'short' as const },
  }
  expect(importStyles(exportStyles([style]))).toEqual([style])
  expect(compileStyle(style).instructions).toContain('anh/em')
  expect(ruleWarnings(style, [term])).toEqual(['API'])
  expect(() => compileStyle({ ...style, rules: { address: 'a'.repeat(1500) } })).toThrow(
    'invalidRequest',
  )
})
