import { describe, expect, it } from 'vitest'
import { findProtected, isProtected, protectedRootOf } from '../src/shared/protection'

describe('protection', () => {
  it('同一路徑視為受保護', () => {
    expect(isProtected('/Users/me/Keep', ['/Users/me/Keep'])).toBe(true)
  })

  it('保護資料夾時，所有子資料夾與檔案都受保護', () => {
    expect(isProtected('/Users/me/Keep/a', ['/Users/me/Keep'])).toBe(true)
    expect(isProtected('/Users/me/Keep/a/b.txt', ['/Users/me/Keep'])).toBe(true)
  })

  it('保護項目位於目標內時，findProtected 會阻擋上層操作', () => {
    expect(findProtected('/Users/me', ['/Users/me/Keep'])).toBe('/Users/me/Keep')
    expect(isProtected('/Users/me', ['/Users/me/Keep'])).toBe(false)
  })

  it('相似前綴與無關路徑不受保護', () => {
    expect(isProtected('/Users/me/Keep2', ['/Users/me/Keep'])).toBe(false)
    expect(isProtected('/Users/me/Other', ['/Users/me/Keep'])).toBe(false)
  })

  it('findProtected 回傳命中的保護路徑', () => {
    expect(findProtected('/Users/me/Keep/a.txt', ['/x', '/Users/me/Keep'])).toBe('/Users/me/Keep')
    expect(findProtected('/Users/me/Other', ['/x'])).toBeNull()
  })

  it('protectedRootOf 回傳目標所屬的保護根路徑，用於提示解除保護', () => {
    expect(protectedRootOf('/Users/me/Downloads/a/b.txt', ['/Users/me/Downloads'])).toBe('/Users/me/Downloads')
    expect(protectedRootOf('/Users/me/Downloads', ['/Users/me/Downloads'])).toBe('/Users/me/Downloads')
    expect(protectedRootOf('/Users/me/Downloads/a', ['/Users/me/Downloads/Johnny'])).toBeNull()
  })
})
