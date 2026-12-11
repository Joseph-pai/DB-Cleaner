import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 清除超過保留期限的隔離區批次。
 * 以批次資料夾的 mtime 作為最後活動時間；還原或新增項目都會更新它。
 */
export async function purgeExpiredQuarantine(
  root: string,
  retentionDays: number,
  now = Date.now()
): Promise<string[]> {
  let batches
  try {
    batches = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000
  const removed: string[] = []
  for (const batch of batches) {
    if (!batch.isDirectory()) continue
    const path = join(root, batch.name)
    try {
      const info = await stat(path)
      if (info.mtimeMs <= cutoff) {
        await rm(path, { recursive: true, force: true })
        removed.push(batch.name)
      }
    } catch {
      // 單一批次失敗不影響其他批次
    }
  }
  return removed
}
