import type { RestoreConflict } from './types'

export type RestoreConflictAction = 'direct' | 'unique' | 'backup'

/**
 * 目的地已被佔用時的處理：
 * - 改名：另存為 `名稱 (1)`，保留兩份
 * - 取代：先把現有項目移入隔離區／垃圾桶，再把還原項目放回原名
 */
export function restoreConflictAction(
  exists: boolean,
  conflict: RestoreConflict = 'rename'
): RestoreConflictAction {
  if (!exists) return 'direct'
  return conflict === 'replace' ? 'backup' : 'unique'
}
