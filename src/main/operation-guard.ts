import { lstat } from 'node:fs/promises'
import type { OperationGuard } from '../shared/types'
import { hashFile } from './compare-engine'
import { snapshotQuickFolder } from './quick-folder-differences'
import { isPathWithin, removeNestedPaths } from './path-guard'

/**
 * 清理前驗證：比對結果可能已過期，送出前重新檢查項目與保留份。
 * 任一項目變更、消失，或保留份落在清理範圍內，就中止整批操作。
 */
export async function verifyOperationGuard(guard: OperationGuard | undefined, targets: string[]): Promise<void> {
  if (!guard) return
  const problems: string[] = []
  const targetRoots = removeNestedPaths(targets)

  for (const keep of guard.keeps) {
    if (targetRoots.some((target) => isPathWithin(target, keep.path))) {
      problems.push(`主要保留項目位於清理範圍內：${keep.path}`)
    }
  }

  for (const item of [...guard.items, ...guard.keeps]) {
    try {
      const info = await lstat(item.path)
      if (item.isDirectory) {
        if (!info.isDirectory()) {
          problems.push(`項目類型已變更：${item.path}`)
          continue
        }
        if (item.treeHash) {
          const snapshot = await snapshotQuickFolder(item.path)
          if (snapshot.hash !== item.treeHash) problems.push(`資料夾內容已變更：${item.path}`)
        }
        continue
      }
      if (!info.isFile()) {
        problems.push(`項目已不是一般檔案：${item.path}`)
        continue
      }
      if (item.size !== null && info.size !== item.size) problems.push(`檔案大小已變更：${item.path}`)
      if (Math.abs(info.mtimeMs - item.mtime) > 1) problems.push(`修改時間已變更：${item.path}`)
      if (item.hash && /^[0-9a-f]{64}$/.test(item.hash)) {
        const hash = await hashFile(item.path)
        if (hash !== item.hash) problems.push(`檔案內容已變更：${item.path}`)
      }
    } catch {
      problems.push(`項目已不存在：${item.path}`)
    }
  }

  if (problems.length > 0) {
    throw new Error(`清理前驗證失敗，請重新比對後再試：${problems.slice(0, 3).join('；')}`)
  }
}
