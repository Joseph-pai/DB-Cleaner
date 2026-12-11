import type { OperationLogEntry } from './types'
import { formatDate } from './format'

const DAY_MS = 24 * 60 * 60 * 1000

export const ACTION_LABELS: Record<OperationLogEntry['action'], string> = {
  'create-folder': '新增資料夾',
  rename: '重新命名',
  copy: '複製',
  move: '移動',
  quarantine: '移至隔離區',
  trash: '移至垃圾桶',
  'permanent-delete': '永久刪除',
  restore: '還原'
}

export const STATUS_LABELS: Record<OperationLogEntry['status'], string> = {
  success: '成功',
  failed: '失敗',
  skipped: '略過',
  restored: '已還原'
}

export interface RestoreTarget {
  action: 'quarantine' | 'move'
  currentPath: string
}

/** 可還原的紀錄：隔離區項目還原回原位置；移動項目反向移回來源 */
export function restorableEntry(entry: OperationLogEntry): RestoreTarget | null {
  if (entry.status !== 'success') return null
  if (entry.action === 'quarantine' && entry.quarantinePath) {
    return { action: 'quarantine', currentPath: entry.quarantinePath }
  }
  if (entry.action === 'move' && entry.destination) {
    return { action: 'move', currentPath: entry.destination }
  }
  return null
}

/** 隔離區保留期限只適用於隔離項目，移動紀錄不受限制 */
export function quarantineExpired(
  entry: OperationLogEntry,
  retentionDays: number,
  now = Date.now()
): boolean {
  if (entry.action !== 'quarantine') return false
  return now - entry.timestamp > retentionDays * DAY_MS
}

function csvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return ''
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function buildHistoryCsv(entries: OperationLogEntry[]): string {
  const rows: string[][] = [
    ['時間', '操作', '來源路徑', '目的路徑', '大小(bytes)', '狀態', '裝置', '備註']
  ]
  for (const entry of entries) {
    rows.push([
      formatDate(entry.timestamp),
      ACTION_LABELS[entry.action],
      entry.source,
      entry.destination ?? entry.restoredTo ?? '',
      entry.size === null ? '' : String(entry.size),
      STATUS_LABELS[entry.status],
      entry.devicePath ?? '',
      entry.message ?? ''
    ])
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}
