import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/shared/settings'

describe('sanitizeSettings', () => {
  it('無效值使用預設 30 天', () => {
    expect(sanitizeSettings(null).quarantineRetentionDays).toBe(DEFAULT_SETTINGS.quarantineRetentionDays)
    expect(sanitizeSettings({ quarantineRetentionDays: Number.NaN }).quarantineRetentionDays).toBe(30)
  })

  it('四捨五入並限制在 1–365 天', () => {
    expect(sanitizeSettings({ quarantineRetentionDays: 7.6 }).quarantineRetentionDays).toBe(8)
    expect(sanitizeSettings({ quarantineRetentionDays: 0 }).quarantineRetentionDays).toBe(1)
    expect(sanitizeSettings({ quarantineRetentionDays: 999 }).quarantineRetentionDays).toBe(365)
  })
})
