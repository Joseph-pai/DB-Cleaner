import { describe, expect, it } from 'vitest'
import { isProtectedPath } from '../src/shared/protected-path'

describe('isProtectedPath', () => {
  it('磁碟根目錄一律受保護', () => {
    expect(isProtectedPath('/', 'darwin')).toBe(true)
    expect(isProtectedPath('C:\\', 'win32')).toBe(true)
  })

  it('macOS 系統目錄與其子項目受保護', () => {
    expect(isProtectedPath('/System', 'darwin')).toBe(true)
    expect(isProtectedPath('/System/Library/CoreServices', 'darwin')).toBe(true)
    expect(isProtectedPath('/Users/joseph/Documents', 'darwin')).toBe(false)
  })

  it('裝置掛載點本身受保護，但底下的使用者資料夾不受影響', () => {
    expect(isProtectedPath('/Volumes/USB', 'darwin', ['/Volumes/USB'])).toBe(true)
    expect(isProtectedPath('/Volumes/USB/Photos', 'darwin', ['/Volumes/USB'])).toBe(false)
  })

  it('避免 /foobar 被誤判為 /foo 的子路徑', () => {
    expect(isProtectedPath('/Library2', 'darwin')).toBe(false)
  })
})
