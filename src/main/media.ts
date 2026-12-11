import { app, ipcMain, nativeImage, protocol } from 'electron'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  isSupportedAudio,
  isSupportedImage,
  isSupportedVideo,
  isThumbnailSize,
  mediaMimeType,
  resolveByteRange,
  unsupportedAudioMessage,
  unsupportedVideoMessage,
  type MediaSourceRequest,
  type MediaSource
} from '../shared/media'
import { fileExtension } from '../shared/format'
import { ensureAuthorized } from './authorization'
import { pruneThumbnailCache } from './media-cache'
import { createMediaUrl, parseMediaUrl, thumbnailCacheName, type MediaAsset } from './media-security'

const mediaSecret = randomBytes(32)
const thumbnailJobs = new Map<string, Promise<Buffer>>()
let activeThumbnails = 0
const thumbnailQueue: Array<() => void> = []
const MAX_CONCURRENT_THUMBNAILS = 2

function cacheDirectory(): string {
  return join(app.getPath('userData'), 'thumbnails')
}

async function acquireThumbnailSlot(): Promise<() => void> {
  if (activeThumbnails >= MAX_CONCURRENT_THUMBNAILS) {
    await new Promise<void>((resolve) => thumbnailQueue.push(resolve))
  }
  activeThumbnails += 1
  let released = false
  return () => {
    if (released) return
    released = true
    activeThumbnails -= 1
    thumbnailQueue.shift()?.()
  }
}

async function validateAsset(asset: MediaAsset): Promise<string> {
  const resolved = await ensureAuthorized(asset.path)
  if (resolved !== asset.path) throw new Error('媒體路徑已變更，請重新整理')
  const info = await stat(resolved)
  if (!info.isFile()) throw new Error('媒體來源不是檔案')
  if (info.size !== asset.size || info.mtimeMs !== asset.mtime) throw new Error('檔案已變更，請重新整理')
  const extension = fileExtension(resolved)
  if (asset.kind === 'audio' && !isSupportedAudio(extension)) throw new Error('不支援的音訊格式')
  if (asset.kind === 'video' && !isSupportedVideo(extension)) throw new Error('不支援的影片格式')
  if (asset.kind !== 'audio' && asset.kind !== 'video' && !isSupportedImage(extension)) {
    throw new Error('不支援的圖片格式')
  }
  return resolved
}

function streamResponse(
  path: string,
  fileSize: number,
  mimeType: string,
  rangeHeader: string | null,
  headOnly: boolean
): Response {
  const range = resolveByteRange(rangeHeader, fileSize)
  if (range.status === 'invalid') {
    return new Response('要求的媒體範圍無效', {
      status: 416,
      headers: { 'Content-Range': `bytes */${fileSize}` }
    })
  }

  const start = range.status === 'partial' ? range.start : 0
  const end = range.status === 'partial' ? range.end : Math.max(0, fileSize - 1)
  const headers: Record<string, string> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': mimeType,
    'Content-Length': String(range.status === 'full' ? fileSize : end - start + 1),
    'Cache-Control': 'private, max-age=3600'
  }
  if (range.status === 'partial') headers['Content-Range'] = `bytes ${start}-${end}/${fileSize}`
  if (headOnly) return new Response(null, { status: range.status === 'partial' ? 206 : 200, headers })

  const stream = createReadStream(path, range.status === 'partial' ? { start, end } : undefined)
  const body = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>
  return new Response(body, { status: range.status === 'partial' ? 206 : 200, headers })
}

async function generateThumbnail(asset: MediaAsset, sourcePath: string, cachePath: string): Promise<Buffer> {
  try {
    const cached = await readFile(cachePath)
    const now = new Date()
    await utimes(cachePath, now, now).catch(() => undefined)
    return cached
  } catch {
    // 快取不存在或無法讀取時重新產生
  }

  const existingJob = thumbnailJobs.get(cachePath)
  if (existingJob) return existingJob

  const job = (async () => {
    const release = await acquireThumbnailSlot()
    try {
      const image = await nativeImage.createThumbnailFromPath(sourcePath, { width: asset.width, height: asset.width })
      if (image.isEmpty()) throw new Error('此圖片無法產生縮圖，可能格式不受系統支援或檔案已損毀')
      const png = image.toPNG()
      await mkdir(cacheDirectory(), { recursive: true })
      const temporary = `${cachePath}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, png)
        await rename(temporary, cachePath)
      } finally {
        await unlink(temporary).catch(() => undefined)
      }
      void pruneThumbnailCache(cacheDirectory()).catch(() => undefined)
      return png
    } finally {
      release()
    }
  })()

  thumbnailJobs.set(cachePath, job)
  try {
    return await job
  } finally {
    thumbnailJobs.delete(cachePath)
  }
}

export async function handleMediaRequest(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('只允許讀取媒體', { status: 405, headers: { Allow: 'GET, HEAD' } })
  }

  try {
    const asset = parseMediaUrl(request.url, mediaSecret)
    const sourcePath = await validateAsset(asset)
    if (asset.kind !== 'thumbnail') {
      return streamResponse(
        sourcePath,
        asset.size,
        mediaMimeType(fileExtension(sourcePath)),
        request.headers.get('range'),
        request.method === 'HEAD'
      )
    }

    const cachePath = join(cacheDirectory(), thumbnailCacheName(asset))
    const thumbnail = await generateThumbnail(asset, sourcePath, cachePath)
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(thumbnail), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(thumbnail.byteLength),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const status = code === 'ENOENT' ? 404 : code === 'EACCES' || code === 'EPERM' ? 403 : 422
    return new Response((error as Error).message || '媒體讀取失敗', { status })
  }
}

export async function prepareMediaSource(request: MediaSourceRequest): Promise<MediaSource> {
  if (
    !request ||
    typeof request.path !== 'string' ||
    !['audio', 'image', 'thumbnail', 'video'].includes(request.kind)
  ) {
    throw new Error('無效的媒體參數')
  }
  if (request.kind === 'thumbnail' && !isThumbnailSize(request.size)) throw new Error('無效的縮圖尺寸')
  const resolved = await ensureAuthorized(request.path)
  const info = await stat(resolved)
  if (!info.isFile()) throw new Error('只能預覽檔案')
  const extension = fileExtension(resolved)

  if (request.kind === 'audio') {
    const unsupported = unsupportedAudioMessage(extension)
    if (unsupported) throw new Error(unsupported)
    if (!isSupportedAudio(extension)) throw new Error(`不支援 ${extension.toUpperCase() || '此'} 音訊格式`)
  } else if (request.kind === 'video') {
    const unsupported = unsupportedVideoMessage(extension)
    if (unsupported) throw new Error(unsupported)
    if (!isSupportedVideo(extension)) throw new Error(`不支援 ${extension.toUpperCase() || '此'} 影片格式`)
  } else if (!isSupportedImage(extension)) {
    throw new Error(`不支援 ${extension.toUpperCase() || '此'} 圖片格式`)
  }

  const width = request.kind === 'thumbnail' ? request.size! : 0
  const asset: MediaAsset = { path: resolved, kind: request.kind, size: info.size, mtime: info.mtimeMs, width }
  return {
    url: createMediaUrl(asset, mediaSecret),
    mimeType: request.kind === 'thumbnail' ? 'image/png' : mediaMimeType(extension)
  }
}

export function registerMediaProtocol(): void {
  protocol.handle('media', handleMediaRequest)
}

export function registerMediaIpc(): void {
  ipcMain.handle('media:source', (_event, request: MediaSourceRequest) => prepareMediaSource(request))
}
