import { describe, expect, it } from 'vitest'
import { isLocale, LOCALE_LABELS, LOCALES, translate } from '../src/shared/i18n'

describe('translate', () => {
  it('三種語言都有主要畫面文字', () => {
    expect(translate('zh-TW', 'modeBrowse')).toBe('檔案瀏覽與整理')
    expect(translate('zh-CN', 'modeBrowse')).toBe('文件浏览与整理')
    expect(translate('en', 'modeBrowse')).toBe('Browse & organize')
  })

  it('每個語系都有全部字典鍵', () => {
    for (const locale of LOCALES) {
      expect(translate(locale, 'settingsTitle')).not.toBe('')
      expect(translate(locale, 'settingsSaved')).not.toBe('')
      expect(translate(locale, 'itemCount')).toContain('{count}')
    }
  })

  it('語系標籤齊全且可辨識合法值', () => {
    expect(LOCALES).toEqual(['zh-TW', 'zh-CN', 'en'])
    expect(LOCALE_LABELS.en).toBe('English')
    expect(isLocale('zh-CN')).toBe(true)
    expect(isLocale('ja')).toBe(false)
    expect(isLocale(undefined)).toBe(false)
  })
})
