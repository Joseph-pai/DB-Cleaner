export type SelectionState = 'full' | 'partial' | 'none'

/** 路徑是否等於根路徑或位於其下（含子資料夾與檔案） */
function isSameOrWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}/`) || target.startsWith(`${root}\\`)
}

/**
 * 勾選狀態採「根路徑 + 排除子路徑」模型：
 * - includes 內的路徑代表已勾選，並隱含勾選其下所有子項
 * - excludes 內的子路徑代表在已勾選範圍內被單獨取消
 */
export function pathSelectionState(includes: readonly string[], excludes: readonly string[], path: string): SelectionState {
  if (excludes.some((item) => isSameOrWithin(item, path))) return 'none'
  if (includes.some((item) => isSameOrWithin(item, path))) return 'full'
  // 只有子項被勾選時顯示部分勾選
  return includes.some((item) => isSameOrWithin(path, item)) ? 'partial' : 'none'
}

export function isPathSelected(includes: readonly string[], excludes: readonly string[], path: string): boolean {
  return pathSelectionState(includes, excludes, path) === 'full'
}

/**
 * 切換勾選：
 * - 已勾選且是明確根路徑：移除該根
 * - 已勾選但繼承自父層：加入排除，只取消此子樹
 * - 未勾選或部分勾選：加入根路徑，並清除其下的勾選與排除
 */
export function togglePathSelection(
  includes: readonly string[],
  excludes: readonly string[],
  path: string
): { includes: string[]; excludes: string[] } {
  const state = pathSelectionState(includes, excludes, path)
  if (state === 'full') {
    if (includes.includes(path)) {
      return {
        includes: includes.filter((item) => item !== path),
        excludes: excludes.filter((item) => !isSameOrWithin(path, item))
      }
    }
    return { includes: [...includes], excludes: [...excludes, path] }
  }
  return {
    includes: [...includes.filter((item) => !isSameOrWithin(path, item)), path],
    excludes: excludes.filter((item) => !isSameOrWithin(path, item))
  }
}
