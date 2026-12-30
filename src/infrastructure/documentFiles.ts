import { invoke, isTauri } from '@tauri-apps/api/core'
import { MAX_DOCUMENT_BYTES } from '../domain/documents'
export async function readTextFile(file: File, limit = MAX_DOCUMENT_BYTES) {
  if (file.size > limit) throw new Error('fileLarge')
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    )
  } catch {
    throw new Error('fileInvalid')
  }
}
export async function saveTextFile(content: string, extension: string, locale: 'vi' | 'en') {
  if (
    !['txt', 'md', 'srt', 'vtt', 'json', 'csv'].includes(extension) ||
    new TextEncoder().encode(content).length > 16 * 1024 * 1024
  )
    throw new Error('fileLarge')
  if (isTauri())
    return invoke<{ saved: boolean }>('file_request', {
      action: 'save',
      content,
      extension,
      locale,
    })
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = 'Quick-Translate-translated.' + extension
    a.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return { saved: true }
}
