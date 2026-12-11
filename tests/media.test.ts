import { describe, expect, it } from 'vitest'
import {
  formatPlaybackTime,
  isAudioCandidate,
  isSupportedAudio,
  isSupportedImage,
  isSupportedVideo,
  isThumbnailSize,
  isVideoCandidate,
  mediaMimeType,
  resolveByteRange,
  THUMBNAIL_SIZES,
  unsupportedAudioMessage,
  unsupportedVideoMessage
} from '../src/shared/media'

describe('媒體格式白名單', () => {
  it('只允許規格中的圖片格式並忽略大小寫與前導點', () => {
    for (const extension of ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'tif', 'tiff', 'avif']) {
      expect(isSupportedImage(extension)).toBe(true)
    }
    expect(isSupportedImage('.JPG')).toBe(true)
    expect(isSupportedImage('svg')).toBe(false)
    expect(isSupportedImage('exe')).toBe(false)
  })

  it('辨識可播放與明確不支援的音訊', () => {
    for (const extension of ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus']) {
      expect(isSupportedAudio(extension)).toBe(true)
      expect(isAudioCandidate(extension)).toBe(true)
    }
    expect(isSupportedAudio('.MP3')).toBe(true)
    expect(isAudioCandidate('ape')).toBe(true)
    expect(isSupportedAudio('ape')).toBe(false)
    expect(unsupportedAudioMessage('wma')).toContain('不支援 WMA')
    expect(unsupportedAudioMessage('mp3')).toBeNull()
    expect(isAudioCandidate('txt')).toBe(false)
  })

  it('辨識可播放與明確不支援的影片', () => {
    for (const extension of ['mp4', 'm4v', 'mov', 'webm']) {
      expect(isSupportedVideo(extension)).toBe(true)
      expect(isVideoCandidate(extension)).toBe(true)
    }
    expect(isSupportedVideo('.MP4')).toBe(true)
    expect(isVideoCandidate('mkv')).toBe(true)
    expect(isSupportedVideo('mkv')).toBe(false)
    expect(unsupportedVideoMessage('avi')).toContain('不支援 AVI')
    expect(unsupportedVideoMessage('mp4')).toBeNull()
    expect(isVideoCandidate('txt')).toBe(false)
  })

  it('提供正確 MIME 與四段縮圖尺寸', () => {
    expect(mediaMimeType('mp3')).toBe('audio/mpeg')
    expect(mediaMimeType('.M4A')).toBe('audio/mp4')
    expect(mediaMimeType('jpg')).toBe('image/jpeg')
    expect(mediaMimeType('MP4')).toBe('video/mp4')
    expect(mediaMimeType('mov')).toBe('video/quicktime')
    expect(mediaMimeType('unknown')).toBe('application/octet-stream')
    expect(THUMBNAIL_SIZES).toEqual([96, 128, 192, 256])
    expect(isThumbnailSize(128)).toBe(true)
    expect(isThumbnailSize(120)).toBe(false)
  })
})

describe('resolveByteRange', () => {
  it('沒有 Range 時回傳完整內容', () => {
    expect(resolveByteRange(null, 1000)).toEqual({ status: 'full' })
  })

  it('支援固定範圍、開放結尾與 suffix range', () => {
    expect(resolveByteRange('bytes=100-199', 1000)).toEqual({ status: 'partial', start: 100, end: 199 })
    expect(resolveByteRange('bytes=900-', 1000)).toEqual({ status: 'partial', start: 900, end: 999 })
    expect(resolveByteRange('bytes=-100', 1000)).toEqual({ status: 'partial', start: 900, end: 999 })
    expect(resolveByteRange('bytes=-2000', 1000)).toEqual({ status: 'partial', start: 0, end: 999 })
  })

  it('將超出結尾的範圍截斷', () => {
    expect(resolveByteRange('bytes=900-2000', 1000)).toEqual({ status: 'partial', start: 900, end: 999 })
  })

  it.each([
    'bytes=1000-',
    'bytes=200-100',
    'bytes=0-1,4-5',
    'bytes=-0',
    'items=0-1',
    'bytes=abc-def',
    'bytes=-'
  ])('拒絕無效或多段 Range：%s', (header) => {
    expect(resolveByteRange(header, 1000)).toEqual({ status: 'invalid' })
  })

  it('空檔案不接受 Range', () => {
    expect(resolveByteRange('bytes=0-0', 0)).toEqual({ status: 'invalid' })
    expect(resolveByteRange(null, 0)).toEqual({ status: 'full' })
  })
})

describe('formatPlaybackTime', () => {
  it('格式化一般與超過一小時的時間', () => {
    expect(formatPlaybackTime(0)).toBe('00:00')
    expect(formatPlaybackTime(65.9)).toBe('01:05')
    expect(formatPlaybackTime(3661)).toBe('1:01:01')
    expect(formatPlaybackTime(Number.NaN)).toBe('00:00')
    expect(formatPlaybackTime(-5)).toBe('00:00')
  })
})
