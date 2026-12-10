import { describe, expect, it } from 'vitest'
import { createMediaUrl, parseMediaUrl, thumbnailCacheName, type MediaAsset } from '../src/main/media-security'

const secret = Buffer.alloc(32, 7)
const asset: MediaAsset = {
  path: '/Users/test/相片/範例 01.jpg',
  kind: 'thumbnail',
  size: 123456,
  mtime: 1765350000123.25,
  width: 128
}

describe('媒體 URL 憑證', () => {
  it('可還原主程序簽發的資產', () => {
    const url = createMediaUrl(asset, secret)
    expect(url.startsWith('media://asset/')).toBe(true)
    expect(parseMediaUrl(url, secret)).toEqual(asset)
  })

  it('阻擋竄改 payload 與不同密鑰', () => {
    const url = createMediaUrl(asset, secret)
    const prefix = 'media://asset/'
    const tampered = `${prefix}${url[prefix.length] === 'A' ? 'B' : 'A'}${url.slice(prefix.length + 1)}`
    expect(() => parseMediaUrl(tampered, secret)).toThrow('媒體憑證驗證失敗')
    expect(() => parseMediaUrl(url, Buffer.alloc(32, 8))).toThrow('媒體憑證驗證失敗')
  })

  it('拒絕非 media 資產網址', () => {
    expect(() => parseMediaUrl('https://example.com/file.jpg', secret)).toThrow('無效的媒體網址')
    expect(() => parseMediaUrl('media://other/abc', secret)).toThrow('無效的媒體網址')
  })
})

describe('縮圖快取鍵', () => {
  it('同一路徑、大小、mtime 與縮圖尺寸使用同一份快取', () => {
    expect(thumbnailCacheName(asset)).toBe(thumbnailCacheName({ ...asset }))
    expect(thumbnailCacheName(asset)).toMatch(/^[a-f0-9]{64}\.png$/)
  })

  it.each([
    [{ path: '/Users/test/相片/other.jpg' }],
    [{ size: 123457 }],
    [{ mtime: 1765350000999 }],
    [{ width: 192 }]
  ])('任一失效條件改變就產生新快取：%o', (change) => {
    expect(thumbnailCacheName({ ...asset, ...change })).not.toBe(thumbnailCacheName(asset))
  })
})
