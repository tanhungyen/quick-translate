import type { AppSettings, ProviderMode } from '../types'
import type { ChatProfile } from './chat'

export type Destination = { providerMode: ProviderMode; profile?: ChatProfile }
export function serviceId(settings: Pick<AppSettings, 'providerMode' | 'customId'>) {
  return settings.customId ?? connectionId(settings.providerMode)
}
export function routeOnce<T extends Pick<AppSettings, 'providerMode' | 'customId'>>(
  settings: T,
  { providerMode, profile }: Destination,
) {
  return { settings: { ...settings, providerMode, customId: profile?.id }, profile }
}
export function originId(origin: { source: ProviderMode | 'chat'; profileId?: string }) {
  return origin.source === 'chat' ? origin.profileId : connectionId(origin.source)
}

// Stable identifiers for built-ins. The legacy mode stays readable by 0.5.0.
export const connections = [
  { id: 'builtin.google', mode: 'byok', kind: 'directApi' },
  { id: 'builtin.proxy', mode: 'managed-proxy', kind: 'viaProxy' },
  { id: 'builtin.mock', mode: 'mock', kind: 'offlineMode' },
] as const satisfies readonly { id: string; mode: ProviderMode; kind: string }[]
export function connectionId(mode: ProviderMode) {
  return connections.find((item) => item.mode === mode)!.id
}
export function providerForId(id: unknown) {
  return connections.find((item) => item.id === id)?.mode
}
