import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileEntry, SearchResponse } from '../shared/types'
import { DEFAULT_EXCLUSIONS, isExcluded } from '../shared/exclusions'
import { fileExtension } from '../shared/format'

export interface SearchOptions {
  excludeNames?: string[]
  includeHidden?: boolean
  maxResults?: number
  shouldCancel?: () => boolean
}

/** 遞迴依名稱搜尋資料夾與檔案（不分大小寫、部分符合） */
export async function searchByName(
  root: string,
  query: string,
  options: SearchOptions = {}
): Promise<SearchResponse> {
  const needle = query.trim().toLowerCase()
  if (needle.length === 0) return { items: [], truncated: false, cancelled: false }

  const excludeNames = options.excludeNames ?? DEFAULT_EXCLUSIONS
  const includeHidden = options.includeHidden ?? false
  const maxResults = options.maxResults ?? 300
  const items: FileEntry[] = []
  const stack: string[] = [root]
  let visited = 0

  while (stack.length > 0) {
    if (options.shouldCancel?.()) return { items: [], truncated: false, cancelled: true }
    const directory = stack.pop()!
    let dirents
    try {
      dirents = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const dirent of dirents) {
      if (options.shouldCancel?.()) return { items: [], truncated: false, cancelled: true }
      if (dirent.isSymbolicLink()) continue
      if (!includeHidden && dirent.name.startsWith('.')) continue
      const path = join(directory, dirent.name)
      if (dirent.isDirectory()) {
        if (!isExcluded(dirent.name, excludeNames)) stack.push(path)
      }
      if (!dirent.name.toLowerCase().includes(needle)) continue
      if (items.length >= maxResults) return { items, truncated: true, cancelled: false }
      try {
        const info = await stat(path)
        items.push({
          name: dirent.name,
          path,
          isDirectory: dirent.isDirectory(),
          size: dirent.isDirectory() ? null : info.size,
          mtime: info.mtimeMs,
          ext: dirent.isDirectory() ? '' : fileExtension(dirent.name)
        })
      } catch {
        // 讀不到屬性的項目直接略過
      }
    }
    visited += 1
    if (visited % 64 === 0) await new Promise((resolve) => setImmediate(resolve))
  }

  return { items, truncated: false, cancelled: false }
}
