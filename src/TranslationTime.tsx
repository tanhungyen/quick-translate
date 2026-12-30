import { useId, useRef, useState, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Timer, X } from 'lucide-react'
import type { TranslationTiming } from './application/translationTiming'
import { t, type CopyKey } from './i18n'
import type { Locale } from './types'
import './translationTime.css'

export function TranslationTime({ locale, value }: { locale: Locale; value?: TranslationTiming }) {
  const [open, setOpen] = useState(false)
  if (!value) return null
  const { totalMs } = value
  const title = t(locale, 'timeTitle')
  const ms = (count: number) => t(locale, 'diagTime', { count })
  const total =
    totalMs < 1000
      ? ms(totalMs)
      : t(locale, 'timeSeconds', {
          duration: (totalMs / 1000).toLocaleString(locale, { maximumFractionDigits: 2 }),
        })
  return (
    <>
      <button
        type="button"
        className="translation-time"
        aria-haspopup="dialog"
        title={title}
        aria-label={title + ' · ' + total}
        onClick={() => setOpen(true)}
      >
        <Timer size={13} aria-hidden />
        {total}
      </button>
      {open &&
        createPortal(
          <TimingDialog
            locale={locale}
            value={value}
            total={total}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  )
}

function TimingDialog({
  locale,
  value,
  total,
  onClose,
}: {
  locale: Locale
  value: TranslationTiming
  total: string
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const { totalMs, prepareMs, ocrMs, headersMs, remainingMs, modelCached } = value
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])
  function stage(key: CopyKey, duration: number) {
    return (
      <div className="time-stage" key={key}>
        <dt>{t(locale, key)}</dt>
        <dd>{t(locale, 'diagTime', { count: duration })}</dd>
        <div className="time-track" aria-hidden="true">
          <span style={{ width: (duration / Math.max(totalMs, 1)) * 100 + '%' }} />
        </div>
      </div>
    )
  }
  return (
    <dialog
      ref={dialog}
      className="time-dialog"
      onClose={onClose}
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
      }}
    >
      <header>
        <Timer size={18} aria-hidden />
        <h2 id={id}>{t(locale, 'timeTitle')}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t(locale, 'closePanel')}
          onClick={() => dialog.current?.close()}
        >
          <X size={17} aria-hidden />
        </button>
      </header>
      <div className="time-total">
        <span>{t(locale, 'timeTotal')}</span>
        <strong>{total}</strong>
      </div>
      <dl>
        {stage('checkStage', prepareMs)}
        {typeof ocrMs === 'number' && stage('timeOcr', ocrMs)}
        {headersMs != null && stage('timeToHeaders', headersMs)}
        {stage(headersMs != null ? 'timeFinish' : 'generationStage', remainingMs)}
      </dl>
      {ocrMs === 'reused' && <p>{t(locale, 'timeReused')}</p>}
      {modelCached && <p>{t(locale, 'modelCheckReused')}</p>}
      {headersMs != null && <p className="time-hint">{t(locale, 'timeWaitHint')}</p>}
    </dialog>
  )
}
