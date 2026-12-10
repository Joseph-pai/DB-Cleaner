import { app, ipcMain } from 'electron'
import { readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileEntry, ReadDirResult, ScanRequest, SkippedItem } from '../shared/types'
import { fileExtension } from '../shared/format'
import { listDevices } from './devices'
import { cancelAllScans, cancelScan, startScan } from './scan-manager'
import { assertAbsolutePath, isPathWithin } from './path-guard'

async function ensureAuthorized(target: string): Promise<string> {
  assertAbsolutePath(target)
  const devices = await listDevices()
  if (devices.length === 0) throw new Error('無法取得任何儲存裝置')

  let resolvedTarget = target
  try {
    resolvedTarget = await realpath(target)
  } catch {
    // 目標不存在時保留原始路徑，交由後續 fs 操作回報錯誤
  }

  for (const device of devices) {
    let resolvedRoot = device.path
    try {
      resolvedRoot = await realpath(device.path)
    } catch {
      continue
    }
    if (isPathWithin(resolvedRoot, resolvedTarget)) return resolvedTarget
  }
  throw new Error(`未授權的路徑：${target}`)
}

async function readDirectory(target: string): Promise<ReadDirResult> {
  const resolved = await ensureAuthorized(target)
  const dirents = await readdir(resolved, { withFileTypes: true })
  const entries: FileEntry[] = []
  const skipped: SkippedItem[] = []

  const CHUNK = 48
  for (let index = 0; index < dirents.length; index += CHUNK) {
    const chunk = dirents.slice(index, index + CHUNK)
    const results = await Promise.all(
      chunk.map(async (dirent) => {
        const fullPath = join(resolved, dirent.name)
        try {
          const info = await stat(fullPath)
          return {
            entry: {
              name: dirent.name,
              path: fullPath,
              isDirectory: info.isDirectory(),
              size: info.isDirectory() ? null : info.size,
              mtime: info.mtimeMs,
              ext: info.isDirectory() ? '' : fileExtension(dirent.name)
            } satisfies FileEntry
          }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          skipped.push({
            path: fullPath,
            reason: code === 'EACCES' || code === 'EPERM' ? 'permission' : code === 'ENOENT' ? 'missing' : 'error',
            message: (error as Error).message
          })
          return null
        }
      })
    )
    for (const result of results) {
      if (result) entries.push(result.entry)
    }
  }

  return { path: resolved, entries, skipped }
}

export function registerIpc(): void {
  ipcMain.handle('app:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    homeDir: app.getPath('home')
  }))

  ipcMain.handle('devices:list', () => listDevices(true))

  ipcMain.handle('fs:read-dir', (_event, target: unknown) => {
    if (typeof target !== 'string') throw new Error('無效的路徑')
    return readDirectory(target)
  })

  ipcMain.handle('scan:start', async (event, request: ScanRequest) => {
    if (!request || !Array.isArray(request.roots) || request.roots.length === 0) {
      throw new Error('掃描來源不可為空')
    }
    for (const root of request.roots) {
      await ensureAuthorized(root)
    }
    return startScan(event.sender, {
      roots: request.roots,
      exclusions: request.exclusions ?? [],
      includeHidden: Boolean(request.includeHidden)
    })
  })

  ipcMain.handle('scan:cancel', (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false
    return cancelScan(jobId)
  })
}

export function disposeIpc(): void {
  cancelAllScans()
}
