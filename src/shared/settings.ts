export interface AppSettings {
  /** 隔離區保留天數，到期後自動清除 */
  quarantineRetentionDays: number
}

export const DEFAULT_SETTINGS: AppSettings = {
  quarantineRetentionDays: 30
}

export function sanitizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const days = Number(input?.quarantineRetentionDays)
  return {
    quarantineRetentionDays: Number.isFinite(days)
      ? Math.min(365, Math.max(1, Math.round(days)))
      : DEFAULT_SETTINGS.quarantineRetentionDays
  }
}
