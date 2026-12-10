import { readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

export const THUMBNAIL_CACHE_MAX_BYTES = 256 * 1024 * 1024
export const THUMBNAIL_CACHE_MAX_FILES = 2000

/** 以最近使用時間保留快取；讀取命中時由呼叫端更新 mtime。 */
export async function pruneThumbnailCache(
  directory: string,
  maxBytes = THUMBNAIL_CACHE_MAX_BYTES,
  maxFiles = THUMBNAIL_CACHE_MAX_FILES
): Promise<void> {
  let names: string[]
  try {
    names = await readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }

  const files = await Promise.all(
    names
      .filter((name) => name.endsWith('.png'))
      .map(async (name) => {
        const path = join(directory, name)
        try {
          const info = await stat(path)
          return { path, size: info.size, mtime: info.mtimeMs }
        } catch {
          return null
        }
      })
  )
  const existing = files.filter((file): file is NonNullable<typeof file> => file !== null)
  let totalBytes = existing.reduce((total, file) => total + file.size, 0)
  let remaining = existing.length
  if (remaining <= maxFiles && totalBytes <= maxBytes) return

  existing.sort((a, b) => b.mtime - a.mtime)
  for (let index = existing.length - 1; index >= 0; index -= 1) {
    if (remaining <= maxFiles && totalBytes <= maxBytes) break
    const file = existing[index]
    try {
      await unlink(file.path)
      totalBytes -= file.size
      remaining -= 1
    } catch {
      // 已被其他程序清理的快取可略過
    }
  }
}
