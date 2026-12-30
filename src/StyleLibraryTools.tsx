import { useState } from 'react'
import type { Locale, TranslationStyle } from './types'
import { t } from './i18n'
import { exportStyles, importStyles } from './domain/libraryTransfer'
import { parseStyles } from './domain/terminology'
import { readTextFile, saveTextFile } from './infrastructure/documentFiles'
import { newId } from './utils'
export function StyleLibraryTools({
  locale,
  styles,
  onChange,
}: {
  locale: Locale
  styles: TranslationStyle[]
  onChange: (next: TranslationStyle[]) => void
}) {
  const [error, setError] = useState(false)
  async function upload(file?: File) {
    if (!file) return
    try {
      const imported = importStyles(await readTextFile(file, 2 * 1024 * 1024))
      const next = parseStyles([
        ...styles,
        ...imported.map((s) => ({ ...s, id: newId('style'), isBuiltIn: false })),
      ])
      if (!window.confirm(t(locale, 'styleImportConfirm', { count: imported.length }))) return
      onChange(next)
      setError(false)
    } catch {
      setError(true)
    }
  }
  return (
    <>
      <div className="rules-toolbar">
        <label className="outline-button file-picker">
          {t(locale, 'styleImport')}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              void upload(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        <button
          className="outline-button"
          onClick={() => {
            try {
              void saveTextFile(exportStyles(styles), 'json', locale).catch(() => setError(true))
            } catch {
              setError(true)
            }
          }}
        >
          {t(locale, 'styleExport')}
        </button>
      </div>
      {error && <p role="alert">{t(locale, 'rulesInvalid')}</p>}
    </>
  )
}
