import { isSameOrWithin } from './compare-selection'

export interface CompareSelectionEntry {
  path: string
  isDirectory: boolean
}

export interface CompareSelection {
  /** 明確納入的根路徑（含其所有子項目） */
  includes: CompareSelectionEntry[]
  /** 明確排除的子路徑（僅在被 includes 涵蓋時生效） */
  excludes: string[]
}

export type CompareSelectionState = 'full' | 'partial' | 'none'

export const emptyCompareSelection: CompareSelection = { includes: [], excludes: [] }

/** 節點是否被某個排除路徑涵蓋 */
function isExcluded(excludes: string[], path: string): boolean {
  return excludes.some((ex) => isSameOrWithin(ex, path))
}

/** 勾選狀態：自己或父層被 includes 涵蓋且未被排除為 full；只有子項目被 includes 為 partial */
export function compareSelectionState(selection: CompareSelection, path: string): CompareSelectionState {
  const { includes, excludes } = selection
  if (isExcluded(excludes, path)) return 'none'
  if (includes.some((entry) => isSameOrWithin(entry.path, path))) return 'full'
  const hasIncludedDescendant = includes.some(
    (entry) => isSameOrWithin(path, entry.path) && !isExcluded(excludes, entry.path)
  )
  return hasIncludedDescendant ? 'partial' : 'none'
}

/**
 * 頂層裝置節點（如本機磁碟、外接磁碟）的勾選狀態：
 * 只認自己被明確選取，不繼承父層裝置的勾選，彼此互不連動。
 * 展開後勾選其下一般資料夾時仍顯示 partial。
 */
export function deviceSelectionState(
  selection: CompareSelection,
  path: string,
  devicePaths: string[]
): CompareSelectionState {
  if (isExcluded(selection.excludes, path)) return 'none'
  if (selection.includes.some((entry) => entry.path === path)) return 'full'
  const nestedDevices = devicePaths.filter((device) => device !== path && isSameOrWithin(path, device))
  const hasNonDeviceDescendant = selection.includes.some(
    (entry) =>
      isSameOrWithin(path, entry.path) &&
      !nestedDevices.some((device) => isSameOrWithin(device, entry.path)) &&
      !isExcluded(selection.excludes, entry.path)
  )
  return hasNonDeviceDescendant ? 'partial' : 'none'
}

/**
 * 勾選／取消勾選：
 * - full：若本身在 includes 中則移除；否則加入 excludes（只取消此子樹，其餘仍選取）
 * - partial/none：加入 includes，並清除其下的 includes 與 excludes
 */
export function toggleCompareSelection(
  selection: CompareSelection,
  path: string,
  isDirectory: boolean
): CompareSelection {
  const state = compareSelectionState(selection, path)
  if (state === 'full') {
    const direct = selection.includes.find((entry) => entry.path === path)
    if (direct) {
      return { ...selection, includes: selection.includes.filter((entry) => entry !== direct) }
    }
    return { ...selection, excludes: [...selection.excludes, path] }
  }
  return {
    includes: [
      ...selection.includes.filter((entry) => !isSameOrWithin(path, entry.path)),
      { path, isDirectory }
    ],
    excludes: selection.excludes.filter((ex) => !isSameOrWithin(path, ex))
  }
}

/** 實際掃描的根路徑（includes 的路徑） */
export function selectionPaths(selection: CompareSelection): string[] {
  return selection.includes.map((entry) => entry.path)
}

/** 需排除的子路徑 */
export function selectionExcludes(selection: CompareSelection): string[] {
  return selection.excludes
}
