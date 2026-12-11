import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { isThumbnailSize, type MediaKind } from '../shared/media'

export interface MediaAsset {
  path: string
  kind: MediaKind
  size: number
  mtime: number
  width: number
}

function signature(payload: string, secret: Buffer): Buffer {
  return createHmac('sha256', secret).update(payload).digest()
}

/** URL 只包含主程序簽發的資產，renderer 無法修改路徑後自行存取其他檔案。 */
export function createMediaUrl(asset: MediaAsset, secret: Buffer): string {
  const payload = Buffer.from(JSON.stringify(asset), 'utf8').toString('base64url')
  return `media://asset/${payload}.${signature(payload, secret).toString('base64url')}`
}

export function parseMediaUrl(value: string, secret: Buffer): MediaAsset {
  const url = new URL(value)
  if (url.protocol !== 'media:' || url.hostname !== 'asset') throw new Error('無效的媒體網址')
  const token = url.pathname.replace(/^\//, '')
  const [payload, encodedSignature, extra] = token.split('.')
  if (!payload || !encodedSignature || extra) throw new Error('無效的媒體憑證')

  const expected = signature(payload, secret)
  const actual = Buffer.from(encodedSignature, 'base64url')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error('媒體憑證驗證失敗')

  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown
  if (!parsed || typeof parsed !== 'object') throw new Error('媒體憑證內容無效')
  const asset = parsed as Partial<MediaAsset>
  if (
    typeof asset.path !== 'string' ||
    !asset.path ||
    !['audio', 'image', 'thumbnail', 'video'].includes(asset.kind ?? '') ||
    typeof asset.size !== 'number' ||
    !Number.isSafeInteger(asset.size) ||
    (asset.size ?? -1) < 0 ||
    typeof asset.mtime !== 'number' ||
    !Number.isFinite(asset.mtime) ||
    (asset.mtime ?? -1) < 0
  ) {
    throw new Error('媒體憑證內容無效')
  }
  if (asset.kind === 'thumbnail' ? !isThumbnailSize(asset.width) : asset.width !== 0) {
    throw new Error('媒體尺寸無效')
  }
  return asset as MediaAsset
}

export function thumbnailCacheName(asset: MediaAsset): string {
  const key = JSON.stringify([asset.path, asset.size, asset.mtime, asset.width])
  return `${createHash('sha256').update(key).digest('hex')}.png`
}
