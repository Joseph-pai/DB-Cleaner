import type { FileEntry, SortKey, SortOrder } from './types'

const collator = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' })

export function compareEntries(a: FileEntry, b: FileEntry, key: SortKey, order: SortOrder): number {
  // 資料夾永遠排在檔案前面，不受升降冪影響
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1

  let result: number
  switch (key) {
    case 'size':
      result = (a.size ?? -1) - (b.size ?? -1)
      break
    case 'mtime':
      result = a.mtime - b.mtime
      break
    case 'type':
      result = a.ext.localeCompare(b.ext)
      break
    default:
      result = 0
  }
  if (result === 0) result = collator.compare(a.name, b.name)
  return order === 'asc' ? result : -result
}

export function sortEntries(entries: FileEntry[], key: SortKey, order: SortOrder): FileEntry[] {
  return [...entries].sort((a, b) => compareEntries(a, b, key, order))
}
