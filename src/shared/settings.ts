import { isLocale, type Locale } from './i18n'
import { MAX_CUSTOM_TYPES, normalizeExtension } from './file-kind'

export interface AppSettings {
  /** 隔離區保留天數，到期後自動清除 */
  quarantineRetentionDays: number
  /** 掃描與比對是否套用預設排除清單 */
  useDefaultExclusions: boolean
  /** 選取音訊時是否自動播放 */
  autoplayAudio: boolean
  /** 介面語言 */
  language: Locale
  /** 比對篩選使用的自訂副檔名（不含點、小寫） */
  customFileTypes: string[]
}

export const DEFAULT_SETTINGS: AppSettings = {
  quarantineRetentionDays: 30,
  useDefaultExclusions: true,
  autoplayAudio: true,
  language: 'zh-TW',
  customFileTypes: []
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function sanitizeCustomTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const types: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const ext = normalizeExtension(item)
    if (!ext || types.includes(ext)) continue
    types.push(ext)
    if (types.length >= MAX_CUSTOM_TYPES) break
  }
  return types
}

export function sanitizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const days = Number(input?.quarantineRetentionDays)
  return {
    quarantineRetentionDays: Number.isFinite(days)
      ? Math.min(365, Math.max(1, Math.round(days)))
      : DEFAULT_SETTINGS.quarantineRetentionDays,
    useDefaultExclusions: booleanOr(input?.useDefaultExclusions, DEFAULT_SETTINGS.useDefaultExclusions),
    autoplayAudio: booleanOr(input?.autoplayAudio, DEFAULT_SETTINGS.autoplayAudio),
    language: isLocale(input?.language) ? input.language : DEFAULT_SETTINGS.language,
    customFileTypes: sanitizeCustomTypes(input?.customFileTypes)
  }
}
