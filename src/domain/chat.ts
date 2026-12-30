export type ChatConfig = { name: string; base: string; model: string; quality: string }
export type ChatProfile = { id: string; revision: string; configured: boolean; config: ChatConfig }
export const chatErrors = [
  'chatInvalid',
  'chatStore',
  'chatVault',
  'chatChanged',
  'chatResponse',
  'chatCancelled',
  'chatUrl',
  'chatDuplicate',
  'chatLimit',
  'chatBusy',
  'chatDenied',
  'chatNoList',
  'chatMissing',
  'chatGateway',
  'chatRate',
  'chatRedirect',
  'chatDown',
  'chatRejected',
  'chatShort',
  'chatRefused',
  'chatTimeout',
  'chatNetwork',
] as const
export const chatModel = (p: ChatProfile, quality: boolean) =>
  (quality && p.config.quality) || p.config.model
