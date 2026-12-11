export const THUMBNAIL_SIZES = [96, 128, 192, 256] as const
export type ThumbnailSize = (typeof THUMBNAIL_SIZES)[number]
export type MediaKind = 'audio' | 'image' | 'thumbnail' | 'video'

export interface MediaSourceRequest {
  path: string
  kind: MediaKind
  size?: ThumbnailSize
}

export interface MediaSource {
  url: string
  mimeType: string
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'tif', 'tiff', 'avif'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'])
const UNSUPPORTED_AUDIO_EXTENSIONS = new Set(['ape', 'wma', 'dsd', 'dsf', 'dff', 'aiff'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm'])
const UNSUPPORTED_VIDEO_EXTENSIONS = new Set(['mkv', 'avi', 'wmv', 'flv'])

const MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm'
}

export function normalizeExtension(extension: string): string {
  return extension.trim().toLowerCase().replace(/^\./, '')
}

export function isSupportedImage(extension: string): boolean {
  return IMAGE_EXTENSIONS.has(normalizeExtension(extension))
}

export function isSupportedAudio(extension: string): boolean {
  return AUDIO_EXTENSIONS.has(normalizeExtension(extension))
}

export function isSupportedVideo(extension: string): boolean {
  return VIDEO_EXTENSIONS.has(normalizeExtension(extension))
}

export function isVideoCandidate(extension: string): boolean {
  const normalized = normalizeExtension(extension)
  return VIDEO_EXTENSIONS.has(normalized) || UNSUPPORTED_VIDEO_EXTENSIONS.has(normalized)
}

export function unsupportedVideoMessage(extension: string): string | null {
  const normalized = normalizeExtension(extension)
  if (!UNSUPPORTED_VIDEO_EXTENSIONS.has(normalized)) return null
  return `不支援 ${normalized.toUpperCase()} 影片格式；支援 MP4、M4V、MOV 與 WEBM。`
}

export function isAudioCandidate(extension: string): boolean {
  const normalized = normalizeExtension(extension)
  return AUDIO_EXTENSIONS.has(normalized) || UNSUPPORTED_AUDIO_EXTENSIONS.has(normalized)
}

export function unsupportedAudioMessage(extension: string): string | null {
  const normalized = normalizeExtension(extension)
  if (!UNSUPPORTED_AUDIO_EXTENSIONS.has(normalized)) return null
  return `不支援 ${normalized.toUpperCase()} 音訊格式；支援 MP3、M4A、AAC、WAV、FLAC、OGG 與 OPUS。`
}

export function mediaMimeType(extension: string): string {
  return MIME_TYPES[normalizeExtension(extension)] ?? 'application/octet-stream'
}

const VIDEO_BADGE_EXTENSIONS = new Set([...VIDEO_EXTENSIONS, ...UNSUPPORTED_VIDEO_EXTENSIONS])

/** 檔案在 App 內能否預覽；資料夾與非媒體檔回傳 null（不顯示徽章） */
export function previewSupport(file: {
  isDirectory: boolean
  ext: string
}): 'ok' | 'unsupported' | null {
  if (file.isDirectory) return null
  if (isSupportedImage(file.ext) || isSupportedAudio(file.ext) || isSupportedVideo(file.ext)) return 'ok'
  if (isAudioCandidate(file.ext)) return 'unsupported'
  return VIDEO_BADGE_EXTENSIONS.has(normalizeExtension(file.ext)) ? 'unsupported' : null
}

export function isThumbnailSize(value: unknown): value is ThumbnailSize {
  return typeof value === 'number' && THUMBNAIL_SIZES.includes(value as ThumbnailSize)
}

export type ByteRangeResult =
  | { status: 'full' }
  | { status: 'partial'; start: number; end: number }
  | { status: 'invalid' }

/** 只接受單一 bytes range，讓音訊可拖曳進度而不需一次載入整個檔案。 */
export function resolveByteRange(header: string | null, fileSize: number): ByteRangeResult {
  if (!header) return { status: 'full' }
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || fileSize <= 0 || (!match[1] && !match[2])) return { status: 'invalid' }

  if (!match[1]) {
    const suffixLength = Number(match[2])
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { status: 'invalid' }
    const start = Math.max(0, fileSize - suffixLength)
    return { status: 'partial', start, end: fileSize - 1 }
  }

  const start = Number(match[1])
  const requestedEnd = match[2] ? Number(match[2]) : fileSize - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(requestedEnd) || start < 0 || start >= fileSize) {
    return { status: 'invalid' }
  }
  const end = Math.min(requestedEnd, fileSize - 1)
  if (end < start) return { status: 'invalid' }
  return { status: 'partial', start, end }
}

export function formatPlaybackTime(value: number): string {
  const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = String(seconds % 60).padStart(2, '0')
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${remainder}`
  return `${String(minutes).padStart(2, '0')}:${remainder}`
}
