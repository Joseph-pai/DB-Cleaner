import { lstat } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { OperationLogEntry, RestoreCandidate } from '../shared/types'
import { quarantineExpired, restorableEntry } from '../shared/history'
import { isPathWithin } from './path-guard'

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target)
    return true
  } catch {
    return false
  }
}

export interface RestoreCheckOptions {
  quarantineRoot: string
  retentionDays: number
  now?: number
  exists?: (target: string) => Promise<boolean>
}

/**
 * 檢查每筆可還原紀錄是否真的能還原：隔離項目存在、移動後的項目存在、
 * 原資料夾還在、裝置仍連線。任何一項不成立就標記不可還原並說明原因。
 */
export async function buildRestoreCandidates(
  entries: OperationLogEntry[],
  options: RestoreCheckOptions
): Promise<RestoreCandidate[]> {
  const exists = options.exists ?? pathExists
  const now = options.now ?? Date.now()
  const candidates: RestoreCandidate[] = []

  for (const entry of entries) {
    const target = restorableEntry(entry)
    if (!target) continue

    const reasons: string[] = []
    if (target.action === 'quarantine') {
      if (!isPathWithin(options.quarantineRoot, target.currentPath)) {
        reasons.push('隔離區路徑無效')
      } else if (quarantineExpired(entry, options.retentionDays, now)) {
        reasons.push('已超過隔離區保留期限')
      }
    }
    if (!(await exists(target.currentPath))) {
      reasons.push(target.action === 'quarantine' ? '隔離區項目已不存在' : '移動後的項目已不存在')
    }
    if (!(await exists(dirname(entry.source)))) reasons.push('原資料夾不存在')
    if (entry.devicePath && !(await exists(entry.devicePath))) reasons.push('裝置未連接')

    candidates.push({
      id: entry.id,
      action: target.action,
      source: entry.source,
      currentPath: target.currentPath,
      timestamp: entry.timestamp,
      size: entry.size,
      devicePath: entry.devicePath,
      available: reasons.length === 0,
      reasons
    })
  }

  return candidates
}
