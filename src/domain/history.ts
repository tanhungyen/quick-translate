import { z } from 'zod'
import { resultSchema } from './validation'
export const historyItemSchema = resultSchema
  .extend({
    id: z.string().min(1).max(128),
    sourceContent: z.string().min(1).max(100_000),
    sourceLanguage: z.string().min(2).max(20),
    mode: z.enum(['fast', 'quality']),
    styleName: z.string().min(1).max(100),
    inputType: z.enum(['text', 'image', 'screen', 'file']),
    createdAt: z.string().refine((v) => Number.isFinite(Date.parse(v))),
    isFavorite: z.boolean(),
  })
  .strict()
export const historyStatusSchema = z.object({
  supported: z.boolean(),
  enabled: z.boolean(),
  private: z.boolean(),
  locked: z.boolean(),
  hasPassword: z.boolean(),
  retentionDays: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).nullable(),
  count: z.number().int().nonnegative(),
})
export type HistoryStatus = z.infer<typeof historyStatusSchema>
export const historyQuerySchema = z.object({
  text: z.string().max(200),
  sourceLanguage: z.string().max(20),
  targetLanguage: z.string().max(20),
  inputType: z.enum(['', 'text', 'image', 'screen', 'file']),
  styleName: z.string().max(100),
  favoritesOnly: z.boolean(),
  page: z.number().int().nonnegative(),
  pageSize: z.literal(20),
})
export type HistoryQuery = z.infer<typeof historyQuerySchema>
export const defaultHistoryQuery: HistoryQuery = {
  text: '',
  sourceLanguage: '',
  targetLanguage: '',
  inputType: '',
  styleName: '',
  favoritesOnly: false,
  page: 0,
  pageSize: 20,
}
export const historyPageSchema = z.object({
  items: z.array(historyItemSchema).max(20),
  total: z.number().int().nonnegative(),
  page: z.number().int().nonnegative(),
  styles: z.array(z.string().max(100)).max(256),
  languages: z.array(z.string().max(20)).max(258),
})
export type HistoryPage = z.infer<typeof historyPageSchema>
