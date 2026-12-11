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

  it('語言與開關使用預設值，非法語言回退繁中', () => {
    const settings = sanitizeSettings({ language: 'fr' as never, useDefaultExclusions: 'yes' as never })
    expect(settings.language).toBe('zh-TW')
    expect(settings.useDefaultExclusions).toBe(true)
    expect(settings.autoplayAudio).toBe(true)
  })

  it('保留合法的語言與開關設定', () => {
    const settings = sanitizeSettings({ language: 'en', useDefaultExclusions: false, autoplayAudio: false })
    expect(settings).toMatchObject({ language: 'en', useDefaultExclusions: false, autoplayAudio: false })
  })
})
