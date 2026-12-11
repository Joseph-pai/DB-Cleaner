import { isLocale, type Locale } from './i18n'

export interface AppSettings {
  /** 隔離區保留天數，到期後自動清除 */
  quarantineRetentionDays: number
  /** 掃描與比對是否套用預設排除清單 */
  useDefaultExclusions: boolean
  /** 選取音訊時是否自動播放 */
  autoplayAudio: boolean
  /** 介面語言 */
  language: Locale
}

export const DEFAULT_SETTINGS: AppSettings = {
  quarantineRetentionDays: 30,
  useDefaultExclusions: true,
  autoplayAudio: true,
  language: 'zh-TW'
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function sanitizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const days = Number(input?.quarantineRetentionDays)
  return {
    quarantineRetentionDays: Number.isFinite(days)
      ? Math.min(365, Math.max(1, Math.round(days)))
      : DEFAULT_SETTINGS.quarantineRetentionDays,
    useDefaultExclusions: booleanOr(input?.useDefaultExclusions, DEFAULT_SETTINGS.useDefaultExclusions),
    autoplayAudio: booleanOr(input?.autoplayAudio, DEFAULT_SETTINGS.autoplayAudio),
    language: isLocale(input?.language) ? input.language : DEFAULT_SETTINGS.language
  }
}
