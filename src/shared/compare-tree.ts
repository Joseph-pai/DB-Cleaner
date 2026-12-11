import { isSameOrWithin } from './compare-selection'

export interface CompareSelectionEntry {
  path: string
  isDirectory: boolean
}

export type CompareSelectionState = 'full' | 'partial' | 'none'

/** 勾選狀態：自己或父層被選為 full；只有子項目被選為 partial */
export function compareSelectionState(selection: CompareSelectionEntry[], path: string): CompareSelectionState {
  if (selection.some((entry) => isSameOrWithin(entry.path, path))) return 'full'
  return selection.some((entry) => isSameOrWithin(path, entry.path)) ? 'partial' : 'none'
}

/** 勾選／取消勾選；勾選資料夾會取代其下已選的子項目，取消勾選會移除涵蓋它的父層選擇 */
export function toggleCompareSelection(
  selection: CompareSelectionEntry[],
  path: string,
  isDirectory: boolean
): CompareSelectionEntry[] {
  const covering = selection.find((entry) => isSameOrWithin(entry.path, path))
  if (covering) return selection.filter((entry) => entry !== covering)
  return [...selection.filter((entry) => !isSameOrWithin(path, entry.path)), { path, isDirectory }]
}

export function selectionPaths(selection: CompareSelectionEntry[]): string[] {
  return selection.map((entry) => entry.path)
}
