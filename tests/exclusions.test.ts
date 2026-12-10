import { describe, expect, it } from 'vitest'
import { DEFAULT_EXCLUSIONS, isExcluded, isHiddenName } from '../src/shared/exclusions'

describe('isExcluded', () => {
  it('排除內建清單中的目錄', () => {
    expect(isExcluded('node_modules')).toBe(true)
    expect(isExcluded('.git')).toBe(true)
    expect(isExcluded('System Volume Information')).toBe(true)
  })

  it('排除 App bundle 與照片圖庫等封裝目錄', () => {
    expect(isExcluded('Photos Library.photoslibrary')).toBe(true)
    expect(isExcluded('Visual Studio Code.app')).toBe(true)
    expect(isExcluded('MyFramework.framework')).toBe(true)
  })

  it('不誤排除一般資料夾', () => {
    expect(isExcluded('photos')).toBe(false)
    expect(isExcluded('my_app_backup')).toBe(false)
    expect(isExcluded('application')).toBe(false)
  })

  it('比對不区分大小写並支援自訂清單', () => {
    expect(isExcluded('NODE_MODULES')).toBe(true)
    expect(isExcluded('cache', ['Cache'])).toBe(true)
    expect(isExcluded('cache')).toBe(false)
  })

  it('預設清單包含 node_modules', () => {
    expect(DEFAULT_EXCLUSIONS).toContain('node_modules')
  })
})

describe('isHiddenName', () => {
  it('以點開頭視為隱藏', () => {
    expect(isHiddenName('.DS_Store')).toBe(true)
    expect(isHiddenName('report.txt')).toBe(false)
  })
})
