import { ChevronDown, Globe2, Languages, Search, Star } from 'lucide-react'
import { useId, useRef, useState, type Ref } from 'react'
import { languages } from './data'
import { languageOption, t } from './i18n'
import { storage } from './storage'
import type { Locale } from './types'

function searchText(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
}

export function LanguageSelector({
  selectRef,
  locale,
  source = false,
  autoLabel,
  searchable = true,
  value,
  privateMode,
  onSelect,
}: {
  selectRef?: Ref<HTMLSelectElement>
  locale: Locale
  source?: boolean
  autoLabel?: string
  searchable?: boolean
  value: string
  privateMode: boolean
  onSelect: (code: string) => void
}) {
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const [favorites, setFavorites] = useState<string[]>([])
  const [recents, setRecents] = useState<string[]>([])
  const [saveFailed, setSaveFailed] = useState(false)
  const title = t(locale, source ? 'findSourceLanguage' : 'findTargetLanguage')
  const choices = languages.filter((item) => source || item.code !== 'auto')
  const optionLabel = (code: string) =>
    code === 'auto' && autoLabel ? autoLabel : languageOption(code, locale)
  const term = searchText(query.trim())
  const matches = choices.filter((item) =>
    [item.code, item.name, item.localName, optionLabel(item.code)].some((name) =>
      searchText(name).includes(term),
    ),
  )
  const recent = privateMode ? [] : recents.filter((code) => !favorites.includes(code))
  const sections = term
    ? [{ key: 'allLanguages' as const, items: matches }]
    : [
        {
          key: 'languageFavorites' as const,
          items: favorites.flatMap((code) => matches.filter((item) => item.code === code)),
        },
        {
          key: 'languageRecents' as const,
          items: recent.flatMap((code) => matches.filter((item) => item.code === code)),
        },
        {
          key: 'allLanguages' as const,
          items: matches.filter(
            (item) => !favorites.includes(item.code) && !recent.includes(item.code),
          ),
        },
      ]

  function open() {
    setQuery('')
    setSaveFailed(false)
    setFavorites(storage.favoriteLanguages())
    setRecents(privateMode ? [] : storage.recentLanguages())
    dialog.current?.showModal()
    search.current?.focus()
  }

  return (
    <div className={source ? 'language-side' : 'language-side target-side'}>
      <div className="language-select-wrap">
        {source ? <Globe2 size={16} aria-hidden /> : <Languages size={16} aria-hidden />}
        <select
          ref={selectRef}
          value={value}
          aria-label={t(locale, source ? 'sourceLanguage' : 'targetLanguage')}
          onChange={(e) => onSelect(e.target.value)}
        >
          {choices.map(({ code }) => (
            <option key={code} value={code}>
              {optionLabel(code)}
            </option>
          ))}
        </select>
        <ChevronDown size={14} aria-hidden />
      </div>
      {searchable && (
        <>
          <button
            ref={trigger}
            type="button"
            className="icon-button language-search-trigger"
            onClick={open}
            title={title}
            aria-label={title}
            aria-haspopup="dialog"
          >
            <Search size={16} aria-hidden />
          </button>
          <dialog
            className="language-dialog"
            ref={dialog}
            aria-labelledby={heading}
            onClose={() => trigger.current?.focus()}
          >
            <header>
              <h2 id={heading}>{title}</h2>
              <button
                type="button"
                className="outline-button"
                onClick={() => dialog.current?.close()}
              >
                {t(locale, 'closePanel')}
              </button>
            </header>
            <input
              ref={search}
              type="search"
              aria-label={t(locale, 'findLanguage')}
              placeholder={t(locale, 'findLanguage')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {saveFailed && <p role="alert">{t(locale, 'saveError')}</p>}
            <div className="language-list">
              {matches.length === 0 && <p role="status">{t(locale, 'noLanguages')}</p>}
              {sections
                .filter(({ items }) => items.length)
                .map(({ key, items }) => (
                  <section key={key}>
                    <h3>{t(locale, key)}</h3>
                    <ul>
                      {items.map(({ code }) => {
                        const label = optionLabel(code)
                        const pinned = favorites.includes(code)
                        const pinLabel =
                          t(locale, pinned ? 'unpinLanguage' : 'pinLanguage') + ' · ' + label
                        return (
                          <li key={code}>
                            <button
                              type="button"
                              className="language-choice"
                              aria-label={label}
                              aria-current={code === value ? 'true' : undefined}
                              onClick={() => {
                                onSelect(code)
                                dialog.current?.close()
                              }}
                            >
                              {label}
                              {code !== 'auto' && <small>{code.toUpperCase()}</small>}
                            </button>
                            {code !== 'auto' && (
                              <button
                                type="button"
                                className="icon-button language-pin"
                                title={pinLabel}
                                aria-label={pinLabel}
                                aria-pressed={pinned}
                                onClick={() => {
                                  if (storage.setFavoriteLanguage(code, !pinned)) {
                                    setFavorites(storage.favoriteLanguages())
                                    setSaveFailed(false)
                                    search.current?.focus()
                                  } else setSaveFailed(true)
                                }}
                              >
                                <Star
                                  size={16}
                                  fill={pinned ? 'currentColor' : 'none'}
                                  aria-hidden
                                />
                              </button>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                ))}
            </div>
          </dialog>
        </>
      )}
    </div>
  )
}
