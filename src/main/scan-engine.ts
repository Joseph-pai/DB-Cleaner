import { readdir, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import type { SkipReason, SkippedItem } from '../shared/types'
import { DEFAULT_EXCLUSIONS, isExcluded } from '../shared/exclusions'

export class ScanCancelledError extends Error {
  constructor() {
    super('SCAN_CANCELLED')
    this.name = 'ScanCancelledError'
  }
}

export interface ScanProgressInfo {
  currentPath: string
  files: number
  folders: number
  bytes: number
}

export interface ScanOptions {
  exclusions?: string[]
  includeHidden?: boolean
  onProgress?: (info: ScanProgressInfo) => void
  shouldCancel?: () => boolean
  shouldYieldToMedia?: () => boolean
  mediaDelayMs?: number
}

export interface ScanSummary {
  files: number
  folders: number
  bytes: number
  skipped: SkippedItem[]
  folderSizes: Record<string, number>
}

function classifyError(error: unknown): SkipReason {
  const code = (error as NodeJS.ErrnoException)?.code
  if (code === 'EACCES' || code === 'EPERM') return 'permission'
  if (code === 'ENOENT') return 'missing'
  if (code === 'ENODEV' || code === 'EIO' || code === 'ENXIO') return 'offline'
  return 'error'
}

function pathDepth(target: string): number {
  return target.split(sep).filter(Boolean).length
}

/** 遞迴掃描多個根目錄，回傳統計、略過清單與各資料夾遞迴大小 */
export async function scanRoots(roots: string[], options: ScanOptions = {}): Promise<ScanSummary> {
  const exclusions = options.exclusions ?? DEFAULT_EXCLUSIONS
  const includeHidden = options.includeHidden ?? false
  const skipped: SkippedItem[] = []
  const directBytes = new Map<string, number>()
  let files = 0
  let folders = 0
  let bytes = 0
  let lastReport = 0

  const report = (currentPath: string, force = false) => {
    const now = Date.now()
    if (!force && now - lastReport < 120) return
    lastReport = now
    options.onProgress?.({ currentPath, files, folders, bytes })
  }

  for (const root of roots) {
    const stack: string[] = [root]
    while (stack.length > 0) {
      if (options.shouldCancel?.()) throw new ScanCancelledError()
      if (options.shouldYieldToMedia?.()) {
        await new Promise((resolve) => setTimeout(resolve, options.mediaDelayMs ?? 24))
      }
      const dir = stack.pop()!
      let dirents
      try {
        dirents = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        skipped.push({ path: dir, reason: classifyError(error), message: (error as Error).message })
        continue
      }

      if (!directBytes.has(dir)) directBytes.set(dir, 0)

      for (const dirent of dirents) {
        // 大型資料夾逐檔處理時也要能取消
        if (options.shouldCancel?.()) throw new ScanCancelledError()
        if (!includeHidden && dirent.name.startsWith('.')) continue
        const full = join(dir, dirent.name)

        if (dirent.isSymbolicLink()) continue
        if (dirent.isDirectory()) {
          if (isExcluded(dirent.name, exclusions)) continue
          folders += 1
          stack.push(full)
        } else if (dirent.isFile()) {
          try {
            const info = await stat(full)
            files += 1
            bytes += info.size
            directBytes.set(dir, (directBytes.get(dir) ?? 0) + info.size)
          } catch (error) {
            skipped.push({ path: full, reason: classifyError(error), message: (error as Error).message })
          }
        }
      }
      report(dir)
    }
    report(root, true)
  }

  const folderSizes: Record<string, number> = {}
  const dirsByDepth = [...directBytes.keys()].sort((a, b) => pathDepth(b) - pathDepth(a))
  for (const dir of dirsByDepth) {
    const total = directBytes.get(dir) ?? 0
    folderSizes[dir] = total
    const parent = dirname(dir)
    if (directBytes.has(parent)) directBytes.set(parent, (directBytes.get(parent) ?? 0) + total)
  }

  return { files, folders, bytes, skipped, folderSizes }
}
