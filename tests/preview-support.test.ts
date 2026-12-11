import { describe, expect, it } from 'vitest'
import { previewSupport } from '../src/shared/media'

describe('previewSupport', () => {
  it('資料夾與非媒體檔不顯示徽章', () => {
    expect(previewSupport({ isDirectory: true, ext: '' })).toBeNull()
    expect(previewSupport({ isDirectory: false, ext: 'pdf' })).toBeNull()
    expect(previewSupport({ isDirectory: false, ext: '' })).toBeNull()
  })

  it('可預覽的圖片與音訊視為支援', () => {
    expect(previewSupport({ isDirectory: false, ext: 'jpg' })).toBe('ok')
    expect(previewSupport({ isDirectory: false, ext: 'MP3' })).toBe('ok')
  })

  it('可預覽的影片視為支援', () => {
    expect(previewSupport({ isDirectory: false, ext: 'mp4' })).toBe('ok')
    expect(previewSupport({ isDirectory: false, ext: 'MOV' })).toBe('ok')
    expect(previewSupport({ isDirectory: false, ext: 'webm' })).toBe('ok')
  })

  it('不支援的音訊與影片格式標記為不支援', () => {
    expect(previewSupport({ isDirectory: false, ext: 'ape' })).toBe('unsupported')
    expect(previewSupport({ isDirectory: false, ext: 'mkv' })).toBe('unsupported')
    expect(previewSupport({ isDirectory: false, ext: 'avi' })).toBe('unsupported')
  })
})
