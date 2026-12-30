import { z } from 'zod'
import catalog from '../../server/src/geminiModels.json'
import type { TranslationMode } from '../types'

export type ModelId = `gemini-${string}`
export type ModelRoute = { model: ModelId; mode: TranslationMode }
export const slots = ['fastModel', 'qualityModel', 'imageModel'] as const
export type ModelSlot = (typeof slots)[number]
export type ModelSelection = Record<ModelSlot, ModelId>

// Matching this shape only permits a local choice. Rust separately checks
// membership in Google's list for this credential before contacting a new ID.
const { discovery } = catalog
export const modelId = z.custom<ModelId>((id) => {
  if (typeof id !== 'string' || id.length > 64 || !id.startsWith('gemini-')) return false
  const parts = id.slice(7).split(/[.-]/)
  return (
    !['0', '1', '2'].includes(parts[0]) &&
    parts.every(
      (part) =>
        part.length > 0 && !/[^a-z0-9]/.test(part) && !discovery.excludedParts.includes(part),
    )
  )
})
export const modelOptions = Object.keys(catalog.models).map((id) => modelId.parse(id))
const isPackaged = (id: ModelId): id is keyof typeof catalog.models =>
  Object.hasOwn(catalog.models, id)
export const modelName = (id: ModelId) =>
  isPackaged(id)
    ? catalog.models[id].name
    : id
        .split('-')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ')
        .replace('Flash Lite', 'Flash-Lite')
export const priceDate = discovery.asOf
export const priceTier = (id: ModelId) =>
  discovery.freeTier.includes(id)
    ? 'modelsFreeTier'
    : discovery.paidOnly.includes(id)
      ? 'modelsPaidTier'
      : 'modelsUnknownTier'
export const supportsSlot = (id: ModelId, slot: ModelSlot) => {
  if (!isPackaged(id))
    return (
      modelId.safeParse(id).success && (slot !== 'imageModel' || discovery.imageInputs.includes(id))
    )
  const item = catalog.models[id]
  return (
    item.structuredOutput &&
    (slot === 'imageModel'
      ? item.inputs.includes('image')
      : item.inputs.includes('text') &&
        item.levels.includes(catalog.thinking[slot === 'fastModel' ? 'fast' : 'quality']))
  )
}
export function choicesFor(
  slot: ModelSlot,
  listed: ModelId[] | null,
  draft: ModelSelection,
  current: ModelSelection | null,
) {
  // Keep the saved and draft values available even if a refresh omits a retired ID.
  const options = [
    ...(listed ?? []),
    ...modelOptions,
    ...Object.values(draft),
    ...Object.values(current ?? {}),
  ]
  const allowed = Array.from(new Set<ModelId>(options)).filter((id) => supportsSlot(id, slot))
  if (listed === null) return [{ label: 'modelsBuiltIn' as const, options: allowed }]
  const present = new Set(listed)
  const labels = ['modelsFreeTier', 'modelsPaidTier', 'modelsUnknownTier', 'modelsAbsent'] as const
  return labels
    .map((label) => ({
      label,
      options: allowed.filter((id) => (present.has(id) ? priceTier(id) : 'modelsAbsent') === label),
    }))
    .filter((group) => group.options.length > 0)
}
export const modelSelection = z
  .object({ fastModel: modelId, qualityModel: modelId, imageModel: modelId })
  .strict()
  .refine((selection) => slots.every((slot) => supportsSlot(selection[slot], slot)))
export const defaultModels: ModelSelection = Object.freeze(modelSelection.parse(catalog.defaults))
export function sameModels(a: ModelSelection | null, b: ModelSelection | null) {
  return a === b || Boolean(a && b && slots.every((slot) => a[slot] === b[slot]))
}
export function modelRoute(models: ModelSelection, mode: TranslationMode): ModelRoute {
  return { mode, model: mode === 'fast' ? models.fastModel : models.qualityModel }
}
export function changesActiveModel(
  previous: ModelSelection | null,
  next: ModelSelection | null,
  mode: TranslationMode,
) {
  if (!previous || !next) return previous !== next
  return modelRoute(previous, mode).model !== modelRoute(next, mode).model
}
