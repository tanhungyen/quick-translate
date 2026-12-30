import type { AppSettings, GlossaryTerm, Language, TranslationStyle } from './types'

export const languages: Language[] = [
  { code: 'auto', name: 'Auto detect', localName: 'Tự động nhận diện', flag: '✦' },
  { code: 'vi', name: 'Vietnamese', localName: 'Tiếng Việt', flag: '🇻🇳' },
  { code: 'en', name: 'English', localName: 'English', flag: '🇬🇧' },
  { code: 'ja', name: 'Japanese', localName: '日本語', flag: '🇯🇵' },
  { code: 'ko', name: 'Korean', localName: '한국어', flag: '🇰🇷' },
  { code: 'zh', name: 'Chinese', localName: '中文', flag: '🇨🇳' },
  { code: 'fr', name: 'French', localName: 'Français', flag: '🇫🇷' },
  { code: 'de', name: 'German', localName: 'Deutsch', flag: '🇩🇪' },
  { code: 'es', name: 'Spanish', localName: 'Español', flag: '🇪🇸' },
  { code: 'it', name: 'Italian', localName: 'Italiano', flag: '🇮🇹' },
  { code: 'pt', name: 'Portuguese', localName: 'Português', flag: '🇵🇹' },
  { code: 'th', name: 'Thai', localName: 'ไทย', flag: '🇹🇭' },
]

const now = new Date().toISOString()
const builtIn = (
  id: string,
  name: string,
  description: string,
  formality: TranslationStyle['formality'] = 'neutral',
): TranslationStyle => ({
  id,
  name,
  description,
  instructions: `Translate faithfully in a ${name.toLowerCase()} voice. Preserve meaning, formatting, and important terminology.`,
  formality,
  preferredTerms: [],
  forbiddenTerms: [],
  preserveSentenceLength: false,
  preserveFormatting: true,
  isBuiltIn: true,
  isEnabled: true,
  createdAt: now,
  updatedAt: now,
})

export const builtInStyles: TranslationStyle[] = [
  builtIn('neutral', 'Trung tính', 'Chính xác, rõ ràng, không thêm cảm xúc.'),
  builtIn('natural', 'Tự nhiên', 'Ưu tiên cách diễn đạt tự nhiên trong ngôn ngữ đích.'),
  builtIn('formal', 'Trang trọng', 'Lịch sự, chuyên nghiệp, phù hợp văn bản hành chính.', 'formal'),
  builtIn('friendly', 'Thân thiện', 'Gần gũi, dễ hiểu, không quá suồng sã.', 'casual'),
  builtIn('concise', 'Ngắn gọn', 'Giảm câu rườm rà nhưng giữ đủ ý chính.'),
  builtIn('academic', 'Học thuật', 'Thuật ngữ chính xác, lập luận rõ ràng.', 'formal'),
  builtIn(
    'business',
    'Kinh doanh',
    'Chuyên nghiệp, trực tiếp, phù hợp email và báo cáo.',
    'formal',
  ),
  builtIn('conversational', 'Hội thoại', 'Tự nhiên như lời nói, giữ mức độ thân mật.'),
  builtIn('literary', 'Văn học', 'Chú trọng nhịp điệu, sắc thái, hình ảnh và cảm xúc.'),
  builtIn('technical', 'Kỹ thuật', 'Giữ thuật ngữ kỹ thuật, cấu trúc và mã định danh.'),
  builtIn('clear', 'Dễ hiểu', 'Từ phổ thông, câu vừa phải, phù hợp người đọc không chuyên.'),
  builtIn('educational', 'Giáo dục', 'Trong sáng, mạch lạc, phù hợp tài liệu học tập.'),
  {
    ...builtIn(
      'preserve-terms',
      'Giữ nguyên thuật ngữ',
      'Dịch rõ ràng, giữ nguyên thuật ngữ và định dạng.',
    ),
    instructions:
      'Translate clearly. Preserve terminology marked as unchanged, proper names, identifiers, numbers and formatting.',
    rules: { preserveTerms: true },
  },
]

export const defaultGlossary: GlossaryTerm[] = [
  { id: '1', source: 'Quick Translate', target: 'Quick Translate', note: 'Tên sản phẩm' },
  { id: '2', source: 'Gemini', target: 'Gemini', note: 'Tên công nghệ' },
]

export const defaultSettings: AppSettings = {
  locale: 'vi',
  theme: 'light',
  sourceLanguage: 'auto',
  targetLanguage: 'vi',
  defaultStyleId: 'neutral',
  translationMode: 'fast',
  providerMode: 'mock',
  historyEnabled: false,
  privateMode: false,
  globalShortcut: 'Ctrl+Shift+Q',
  quickPopupEnabled: true,
}
