import { describe, expect, it } from 'vitest'
import { matchesExtension, normalizeExtension } from '../src/shared/file-kind'

describe('normalizeExtension', () => {
  it('去除開頭的點、空白並轉小寫', () => {
    expect(normalizeExtension(' .PSD ')).toBe('psd')
    expect(normalizeExtension('rar')).toBe('rar')
  })

  it('拒絕空白、過長或含非法字元的輸入', () => {
    expect(normalizeExtension('')).toBeNull()
    expect(normalizeExtension('bad ext')).toBeNull()
    expect(normalizeExtension('a'.repeat(20))).toBeNull()
    expect(normalizeExtension('tar.gz')).toBeNull()
  })
})

describe('matchesExtension', () => {
  it('資料夾一律顯示', () => {
    expect(matchesExtension('Photos', true, 'psd')).toBe(true)
  })

  it('依副檔名比對且不分大小寫', () => {
    expect(matchesExtension('poster.PSD', false, 'psd')).toBe(true)
    expect(matchesExtension('poster.jpg', false, 'psd')).toBe(false)
    expect(matchesExtension('poster', false, 'psd')).toBe(false)
  })
})
