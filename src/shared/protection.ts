import { isSameOrWithin } from './compare-selection'

/**
 * 找出與目標路徑衝突的保護項目（雙向）。
 * 用於刪除／移動：目標在保護資料夾內，或目標是保護項目的上層（刪父層會連帶刪除保護項目）。
 */
export function findProtected(target: string, protectedPaths: readonly string[]): string | null {
  for (const root of protectedPaths) {
    if (isSameOrWithin(root, target) || isSameOrWithin(target, root)) return root
  }
  return null
}

/** 目標本身或位於保護資料夾內（含所有子資料夾與檔案） */
export function isProtected(target: string, protectedPaths: readonly string[]): boolean {
  return protectedPaths.some((root) => isSameOrWithin(root, target))
}
