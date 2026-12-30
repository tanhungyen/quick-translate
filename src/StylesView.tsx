import { useState, type FormEvent } from 'react'
import { Check, Copy, MoreHorizontal, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { Locale, GlossaryTerm, TranslationStyle } from './types'
import { compileStyle, ruleWarnings } from './domain/terminology'
import { TerminologyPanel } from './TerminologyPanel'
import { StyleLibraryTools } from './StyleLibraryTools'
import './files.css'
import { getStyleName, t } from './i18n'
import { newId } from './utils'

export function StylesView({
  locale,
  styles,
  activeStyleId,
  onSelect,
  onNew,
  onEdit,
  onDuplicate,
  onDelete,
  glossary,
  onGlossaryChange,
  onStylesChange,
}: {
  locale: Locale
  styles: TranslationStyle[]
  activeStyleId: string
  onSelect: (id: string) => void
  onNew: () => void
  onEdit: (style: TranslationStyle) => void
  onDuplicate: (style: TranslationStyle) => void
  onDelete: (style: TranslationStyle) => void
  glossary: GlossaryTerm[]
  onStylesChange: (styles: TranslationStyle[]) => void
  onGlossaryChange: (terms: GlossaryTerm[]) => void
}) {
  const [search, setSearch] = useState('')
  const filtered = styles.filter((style) =>
    `${style.name} ${style.description} ${getStyleName(style, locale)}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )
  return (
    <div className="subpage">
      <section className="page-heading compact">
        <div>
          <h1>{t(locale, 'styles')}</h1>
          <p>{t(locale, 'styleHint')}</p>
        </div>
        <button className="translate-button" onClick={onNew}>
          <Plus size={16} /> {t(locale, 'createStyle')}
        </button>
      </section>
      {ruleWarnings(styles.find((s) => s.id === activeStyleId) ?? styles[0], glossary).length >
        0 && <p role="alert">{t(locale, 'rulesStyleConflict')}</p>}
      <StyleLibraryTools locale={locale} styles={styles} onChange={onStylesChange} />
      <div className="styles-layout">
        <div className="styles-panel">
          <div className="search-field">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label={t(locale, 'styleSearch')}
              placeholder={t(locale, 'styleSearch')}
            />
          </div>
          <div className="style-grid">
            {!filtered.length && <p>{t(locale, 'noStyles')}</p>}
            {filtered.map((style) => (
              <article
                className={`style-card ${activeStyleId === style.id ? 'selected' : ''}`}
                key={style.id}
              >
                <div className="style-card-top">
                  <span className={`style-symbol symbol-${style.formality}`}>
                    <Sparkles size={15} />
                  </span>
                  {activeStyleId === style.id && (
                    <span className="active-check">
                      <Check size={13} />
                    </span>
                  )}
                </div>
                <h3>
                  <button
                    className="select-style"
                    disabled={!style.isEnabled}
                    aria-pressed={activeStyleId === style.id}
                    onClick={() => onSelect(style.id)}
                  >
                    {getStyleName(style, locale)}
                  </button>
                </h3>
                <p>{style.description}</p>
                <div className="style-card-bottom">
                  <label>
                    <input
                      type="checkbox"
                      checked={style.isEnabled}
                      aria-label={t(locale, 'rulesEnabled') + ' ' + getStyleName(style, locale)}
                      disabled={style.isEnabled && styles.filter((s) => s.isEnabled).length === 1}
                      onChange={(e) =>
                        onStylesChange(
                          styles.map((s) =>
                            s.id === style.id ? { ...s, isEnabled: e.target.checked } : s,
                          ),
                        )
                      }
                    />
                    {t(locale, 'rulesEnabled')}
                  </label>
                  <span>{t(locale, style.isBuiltIn ? 'builtIn' : 'custom')}</span>
                  <div>
                    <button
                      className="icon-button"
                      onClick={() => onDuplicate(style)}
                      aria-label={t(locale, 'duplicate')}
                    >
                      <Copy size={14} />
                    </button>
                    {['up', 'down'].map((direction) => (
                      <button
                        key={direction}
                        className="icon-button"
                        aria-label={t(locale, direction === 'up' ? 'styleUp' : 'styleDown')}
                        disabled={
                          direction === 'up'
                            ? styles[0].id === style.id
                            : styles.at(-1)?.id === style.id
                        }
                        onClick={() => {
                          const next = [...styles],
                            i = next.findIndex((s) => s.id === style.id),
                            j = i + (direction === 'up' ? -1 : 1)
                          ;[next[i], next[j]] = [next[j], next[i]]
                          onStylesChange(next)
                        }}
                      >
                        {direction === 'up' ? '↑' : '↓'}
                      </button>
                    ))}
                    {!style.isBuiltIn && (
                      <button
                        className="icon-button danger-hover"
                        onClick={() => onDelete(style)}
                        aria-label={t(locale, 'delete')}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    {!style.isBuiltIn && (
                      <button
                        className="icon-button"
                        onClick={() => onEdit(style)}
                        aria-label={t(locale, 'editStyle')}
                      >
                        <MoreHorizontal size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
        <TerminologyPanel locale={locale} terms={glossary} onChange={onGlossaryChange} />
      </div>
    </div>
  )
}

export function StyleModal({
  locale,
  initial,
  onClose,
  onSave,
}: {
  locale: Locale
  initial?: TranslationStyle
  onClose: () => void
  onSave: (style: TranslationStyle) => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [instructions, setInstructions] = useState(initial?.instructions ?? '')
  const [formality, setFormality] = useState<TranslationStyle['formality']>(
    initial?.formality ?? 'neutral',
  )
  const [rules, setRules] = useState(initial?.rules ?? {})
  const [format, setFormat] = useState(initial?.preserveFormatting ?? true)
  const [invalid, setInvalid] = useState(false)
  const draftPreview = () =>
    compileStyle({
      ...initial,
      id: initial?.id ?? 'preview',
      name: name || 'Preview',
      description,
      instructions,
      formality,
      preferredTerms: initial?.preferredTerms ?? [],
      forbiddenTerms: initial?.forbiddenTerms ?? [],
      preserveSentenceLength: initial?.preserveSentenceLength ?? false,
      preserveFormatting: format,
      isBuiltIn: false,
      isEnabled: true,
      createdAt: initial?.createdAt ?? '',
      updatedAt: '',
      rules,
    })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim() || !description.trim() || !instructions.trim()) return
    try {
      draftPreview()
    } catch {
      setInvalid(true)
      return
    }
    const now = new Date().toISOString()
    onSave({
      id: initial?.id ?? newId('style'),
      name: name.trim(),
      description: description.trim(),
      instructions: instructions.trim(),
      formality,
      preferredTerms: initial?.preferredTerms ?? [],
      forbiddenTerms: initial?.forbiddenTerms ?? [],
      preserveSentenceLength: initial?.preserveSentenceLength ?? false,
      preserveFormatting: format,
      rules,
      isBuiltIn: false,
      isEnabled: true,
      createdAt: initial?.createdAt ?? now,
      updatedAt: now,
    })
  }
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="style-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <form className="style-modal" onSubmit={submit}>
        <div className="modal-heading">
          <div>
            <h2 id="style-title">{initial ? t(locale, 'editStyle') : t(locale, 'createStyle')}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label={t(locale, 'cancel')}
          >
            <X size={18} />
          </button>
        </div>
        <label>
          {t(locale, 'styleName')}
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            required
          />
        </label>
        <label>
          {t(locale, 'styleDescription')}
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={120}
            required
          />
        </label>
        <label>
          {t(locale, 'styleInstructions')}
          <textarea
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            maxLength={800}
            required
          />
        </label>
        <label>
          {t(locale, 'formality')}
          <select
            value={formality}
            onChange={(event) => setFormality(event.target.value as TranslationStyle['formality'])}
          >
            <option value="casual">{t(locale, 'casual')}</option>
            <option value="neutral">{t(locale, 'neutral')}</option>
            <option value="formal">{t(locale, 'formal')}</option>
            <option value="custom">{t(locale, 'custom')}</option>
          </select>
        </label>
        <div className="style-extra-options">
          {(['address', 'preferred', 'avoid', 'example'] as const).map((key) => (
            <label key={key}>
              {t(
                locale,
                (
                  {
                    address: 'styleAddress',
                    preferred: 'stylePreferred',
                    avoid: 'styleAvoid',
                    example: 'styleExample',
                  } as const
                )[key],
              )}
              <input
                maxLength={key === 'address' ? 160 : 200}
                value={rules[key] ?? ''}
                onChange={(e) => setRules({ ...rules, [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            {t(locale, 'styleLength')}
            <select
              value={rules.length ?? 'normal'}
              onChange={(e) =>
                setRules({ ...rules, length: e.target.value as 'normal' | 'short' | 'same' })
              }
            >
              <option value="normal">{t(locale, 'styleNormal')}</option>
              <option value="short">{t(locale, 'styleShort')}</option>
              <option value="same">{t(locale, 'styleSame')}</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={format} onChange={(e) => setFormat(e.target.checked)} />
            {t(locale, 'styleFormatting')}
          </label>
          <label>
            <input
              type="checkbox"
              checked={rules.preserveTerms !== false}
              onChange={(e) => setRules({ ...rules, preserveTerms: e.target.checked })}
            />
            {t(locale, 'styleKeepTerms')}
          </label>
        </div>
        <details>
          <summary>{t(locale, 'stylePreview')}</summary>
          <p>{t(locale, 'stylePreviewHint')}</p>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {(() => {
              try {
                return draftPreview().instructions
              } catch {
                return t(locale, 'invalidRequest')
              }
            })()}
          </pre>
        </details>
        {invalid && <p role="alert">{t(locale, 'invalidRequest')}</p>}
        <div className="modal-footer">
          <button type="button" className="outline-button" onClick={onClose}>
            {t(locale, 'cancel')}
          </button>
          <button
            type="submit"
            disabled={!name.trim() || !description.trim() || !instructions.trim()}
            className="translate-button"
          >
            <Check size={15} /> {t(locale, 'save')}
          </button>
        </div>
      </form>
    </div>
  )
}
