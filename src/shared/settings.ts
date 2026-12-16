import { isLocale, type Locale } from './i18n'
import { MAX_CUSTOM_TYPES, normalizeExtension } from './file-kind'
import { DEFAULT_SAFETY_CONFIG, sanitizeSafetyConfig, type SafetyConfig } from './safety'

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
  /** 受保護的資料夾或檔案：不可刪除、移動，也不參與比對 */
  protectedPaths: string[]
  /** 使用者手動解除的系統保護路徑（含其子項） */
  systemProtectionExempt: string[]
  /** 安全分三組的比對條件設定 */
  safety: SafetyConfig
}

export const DEFAULT_SETTINGS: AppSettings = {
  quarantineRetentionDays: 30,
  useDefaultExclusions: true,
  autoplayAudio: true,
  language: 'zh-TW',
  customFileTypes: [],
  protectedPaths: [],
  systemProtectionExempt: [],
  safety: DEFAULT_SAFETY_CONFIG
}

/** 保護清單最多保留的路徑數量 */
export const MAX_PROTECTED_PATHS = 200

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
    customFileTypes: sanitizeCustomTypes(input?.customFileTypes),
    protectedPaths: sanitizeProtectedPaths(input?.protectedPaths),
    systemProtectionExempt: sanitizeProtectedPaths(input?.systemProtectionExempt),
    safety: sanitizeSafetyConfig(input?.safety)
  }
}

function sanitizeProtectedPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const paths: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    const absolute = trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)
    if (!trimmed || !absolute) continue
    const normalized = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed
    if (paths.some((path) => path.toLowerCase() === normalized.toLowerCase())) continue
    paths.push(normalized)
    if (paths.length >= MAX_PROTECTED_PATHS) break
  }
  return paths
}
