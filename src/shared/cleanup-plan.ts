import type { CompareItem, FileEntry } from './types'

/** 資料夾內「未納入比對內容」的處理方式 */
export type ExtraContentAction = 'keep' | 'delete' | 'move'

export interface CleanupPlan {
  /** 送交刪除的項目（可能是整個資料夾，或資料夾內與來源相符的檔案） */
  deleteEntries: FileEntry[]
  /** 需要先搬離的額外內容 */
  movePaths: string[]
}

export function hasExtraContent(item: CompareItem): boolean {
  return item.isDirectory && (item.ignoredFiles ?? 0) > 0
}

/** 拼接子路徑，沿用父路徑的分隔符 */
export function joinChildPath(parent: string, relative: string): string {
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/'
  return `${parent.replace(/[\\/]+$/, '')}${separator}${relative}`
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function toFolderEntry(item: CompareItem): FileEntry {
  return {
    name: item.name,
    path: item.path,
    isDirectory: true,
    size: null,
    mtime: item.mtime,
    ext: ''
  }
}

/**
 * 依使用者對每個資料夾「額外內容」的選擇，組出實際的刪除與搬移清單。
 * - delete：整個資料夾連同額外內容一起刪除
 * - keep：只刪除與來源相符的成員檔案，額外內容留在原位
 * - move：先搬移額外內容，再刪除與來源相符的成員檔案
 */
export function buildCleanupPlan(
  items: readonly CompareItem[],
  actions: Record<string, ExtraContentAction>
): CleanupPlan {
  const deleteEntries: FileEntry[] = []
  const movePaths: string[] = []
  for (const item of items) {
    if (!hasExtraContent(item)) {
      deleteEntries.push(toFolderEntry(item))
      continue
    }
    const action = actions[item.path] ?? 'keep'
    if (action === 'delete') {
      deleteEntries.push(toFolderEntry(item))
      continue
    }
    for (const member of item.members) {
      const path = joinChildPath(item.path, member.relativePath)
      deleteEntries.push({
        name: baseName(member.relativePath),
        path,
        isDirectory: false,
        size: member.size,
        mtime: item.mtime,
        ext: ''
      })
    }
    if (action === 'move') movePaths.push(...(item.ignoredItems ?? []).map((entry) => entry.path))
  }
  return { deleteEntries, movePaths }
}
