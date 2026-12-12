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

  it('自訂副檔名會去點、轉小寫、去重並排除無效值', () => {
    const settings = sanitizeSettings({
      customFileTypes: ['.PSD', 'psd', '  .Rar ', 'bad ext!', 'a'.repeat(20), 123 as never]
    })
    expect(settings.customFileTypes).toEqual(['psd', 'rar'])
  })

  it('未提供自訂類型時為空陣列，最多保留 12 個', () => {
    expect(sanitizeSettings(null).customFileTypes).toEqual([])
    const many = Array.from({ length: 20 }, (_, index) => `t${index}`)
    expect(sanitizeSettings({ customFileTypes: many }).customFileTypes).toHaveLength(12)
  })

  it('保護清單只保留絕對路徑、去重並去除結尾分隔符', () => {
    const settings = sanitizeSettings({
      protectedPaths: ['/Users/me/Keep/', '/Users/me/Keep', 'relative/path', 42 as never, 'C:\\Data\\']
    })
    expect(settings.protectedPaths).toEqual(['/Users/me/Keep', 'C:\\Data'])
    expect(sanitizeSettings(null).protectedPaths).toEqual([])
  })

  it('系統保護豁免只保留絕對路徑並去重', () => {
    const settings = sanitizeSettings({
      systemProtectionExempt: ['/Applications/', '/Applications', 'relative', 7 as never]
    })
    expect(settings.systemProtectionExempt).toEqual(['/Applications'])
    expect(sanitizeSettings(null).systemProtectionExempt).toEqual([])
  })
})
