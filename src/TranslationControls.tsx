import { ChevronDown, Sparkles, Zap } from 'lucide-react'
import { getStyleName, t } from './i18n'
import type { AppSettings, TranslationStyle } from './types'

export function TranslationControls({
  settings,
  styles,
  styleId = settings.defaultStyleId,
  onUpdate,
  disabled = false,
}: {
  settings: AppSettings
  styles: TranslationStyle[]
  styleId?: string
  onUpdate: (patch: Partial<AppSettings>) => void
  disabled?: boolean
}) {
  const { locale } = settings
  return (
    <fieldset className="translation-controls" disabled={disabled}>
      <div className="toolbar-control">
        <span>{t(locale, 'mode')}</span>
        <div className="segmented">
          {(['fast', 'quality'] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={mode === settings.translationMode}
              className={mode === settings.translationMode ? 'selected' : ''}
              onClick={() => {
                if (mode !== settings.translationMode) onUpdate({ translationMode: mode })
              }}
            >
              {mode === 'fast' ? <Zap size={14} /> : <Sparkles size={14} />}
              {t(locale, mode)}
            </button>
          ))}
        </div>
      </div>
      <div className="toolbar-control style-control">
        <span>{t(locale, 'style')}</span>
        <div className="style-select">
          <span className="style-dot" />
          <select
            aria-label={t(locale, 'style')}
            value={styleId}
            onChange={(e) => onUpdate({ defaultStyleId: e.target.value })}
          >
            {styles
              .filter((item) => item.isEnabled)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {getStyleName(item, locale)}
                </option>
              ))}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>
    </fieldset>
  )
}
