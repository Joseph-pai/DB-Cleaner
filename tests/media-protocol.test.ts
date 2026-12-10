import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const electronMocks = vi.hoisted(() => ({
  getPath: vi.fn(),
  ipcHandle: vi.fn(),
  protocolHandle: vi.fn(),
  createThumbnailFromPath: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: electronMocks.getPath },
  ipcMain: { handle: electronMocks.ipcHandle },
  protocol: { handle: electronMocks.protocolHandle },
  nativeImage: { createThumbnailFromPath: electronMocks.createThumbnailFromPath }
}))

import { handleMediaRequest, prepareMediaSource } from '../src/main/media'

let directory = ''

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'db-cleaner-media-'))
  electronMocks.getPath.mockReturnValue(directory)
  electronMocks.createThumbnailFromPath.mockReset()
  electronMocks.createThumbnailFromPath.mockResolvedValue({
    isEmpty: () => false,
    toPNG: () => Buffer.from('fake-png')
  })
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('media protocol 音訊串流', () => {
  it('串流完整檔案與單一 Range，並提供正確標頭', async () => {
    const path = join(directory, 'sample.mp3')
    await writeFile(path, '0123456789')
    const source = await prepareMediaSource({ path, kind: 'audio' })

    const full = await handleMediaRequest(new Request(source.url))
    expect(full.status).toBe(200)
    expect(full.headers.get('Content-Type')).toBe('audio/mpeg')
    expect(full.headers.get('Accept-Ranges')).toBe('bytes')
    expect(await full.text()).toBe('0123456789')

    const partial = await handleMediaRequest(new Request(source.url, { headers: { Range: 'bytes=2-5' } }))
    expect(partial.status).toBe(206)
    expect(partial.headers.get('Content-Range')).toBe('bytes 2-5/10')
    expect(partial.headers.get('Content-Length')).toBe('4')
    expect(await partial.text()).toBe('2345')
  })

  it('拒絕無效 Range、非讀取方法與竄改網址', async () => {
    const path = join(directory, 'sample.mp3')
    await writeFile(path, '0123456789')
    const source = await prepareMediaSource({ path, kind: 'audio' })

    const invalidRange = await handleMediaRequest(new Request(source.url, { headers: { Range: 'bytes=99-' } }))
    expect(invalidRange.status).toBe(416)
    expect(invalidRange.headers.get('Content-Range')).toBe('bytes */10')

    const post = await handleMediaRequest(new Request(source.url, { method: 'POST' }))
    expect(post.status).toBe(405)

    const prefix = 'media://asset/'
    const tampered = `${prefix}${source.url[prefix.length] === 'A' ? 'B' : 'A'}${source.url.slice(prefix.length + 1)}`
    const rejected = await handleMediaRequest(new Request(tampered))
    expect(rejected.status).toBe(422)
  })

  it('檔案簽發後改變時拒絕沿用舊 URL', async () => {
    const path = join(directory, 'sample.mp3')
    await writeFile(path, 'before')
    const source = await prepareMediaSource({ path, kind: 'audio' })
    await writeFile(path, 'after-change')

    const response = await handleMediaRequest(new Request(source.url))
    expect(response.status).toBe(422)
    expect(await response.text()).toContain('檔案已變更')
  })

  it('不支援格式在發放 URL 前明確阻擋', async () => {
    const path = join(directory, 'sample.wma')
    await writeFile(path, 'not-audio')
    await expect(prepareMediaSource({ path, kind: 'audio' })).rejects.toThrow('不支援 WMA')
  })
})

describe('media protocol 縮圖快取', () => {
  it('相同檔案與尺寸只產生一次縮圖，mtime 改變後重新產生', async () => {
    const path = join(directory, 'photo.jpg')
    await writeFile(path, 'image-data')
    const firstSource = await prepareMediaSource({ path, kind: 'thumbnail', size: 128 })

    const first = await handleMediaRequest(new Request(firstSource.url))
    const cached = await handleMediaRequest(new Request(firstSource.url))
    expect(first.status).toBe(200)
    expect(first.headers.get('Content-Type')).toBe('image/png')
    expect(await first.text()).toBe('fake-png')
    expect(await cached.text()).toBe('fake-png')
    expect(electronMocks.createThumbnailFromPath).toHaveBeenCalledTimes(1)

    const future = new Date(Date.now() + 5000)
    await utimes(path, future, future)
    const refreshedSource = await prepareMediaSource({ path, kind: 'thumbnail', size: 128 })
    const refreshed = await handleMediaRequest(new Request(refreshedSource.url))
    expect(refreshed.status).toBe(200)
    expect(electronMocks.createThumbnailFromPath).toHaveBeenCalledTimes(2)
    expect((await readdir(join(directory, 'thumbnails'))).filter((name) => name.endsWith('.png'))).toHaveLength(2)
  })

  it('解碼失敗時回傳可理解的錯誤', async () => {
    electronMocks.createThumbnailFromPath.mockResolvedValue({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) })
    const path = join(directory, 'broken.heic')
    await writeFile(path, 'broken')
    const source = await prepareMediaSource({ path, kind: 'thumbnail', size: 256 })

    const response = await handleMediaRequest(new Request(source.url))
    expect(response.status).toBe(422)
    expect(await response.text()).toContain('無法產生縮圖')
  })
})
