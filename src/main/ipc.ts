import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { lstat, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  CompareRequest,
  CopyRequest,
  DeleteRequest,
  FileEntry,
  MoveRequest,
  OperationItemResult,
  OperationLogEntry,
  ReadDirResult,
  ScanRequest,
  SkippedItem
} from '../shared/types'
import { fileExtension } from '../shared/format'
import { ensureAuthorized, ensureMutable } from './authorization'
import { listDevices } from './devices'
import {
  copyItems,
  createFolder,
  deletePermanently,
  measureTree,
  moveItems,
  quarantineItem,
  renameItem,
  restoreQuarantined
} from './file-operations'
import { appendOperationLogs, listOperationLogs, quarantineRoot, updateOperationLog } from './operation-log'
import { purgeExpiredQuarantine } from './quarantine'
import { loadSettings, updateSettings } from './settings'
import type { AppSettings } from '../shared/settings'
import { isPathWithin, removeNestedPaths } from './path-guard'
import { verifyOperationGuard } from './operation-guard'
import { cancelAllCompares, cancelCompare, startCompare } from './compare-manager'
import { cancelAllScans, cancelScan, setMediaPlayback, startScan } from './scan-manager'
import { registerMediaIpc } from './media'

async function readDirectory(target: string, includeHidden = true): Promise<ReadDirResult> {
  const resolved = await ensureAuthorized(target)
  const allDirents = await readdir(resolved, { withFileTypes: true })
  const dirents = includeHidden ? allDirents : allDirents.filter((dirent) => !dirent.name.startsWith('.'))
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

async function itemSize(target: string): Promise<number | null> {
  try {
    const info = await lstat(target)
    return info.isDirectory() ? null : info.size
  } catch {
    return null
  }
}

async function deviceForPath(target: string) {
  const devices = await listDevices()
  return devices
    .filter((device) => isPathWithin(device.path, target))
    .sort((a, b) => b.path.length - a.path.length)[0]
}

function makeLog(
  batchId: string,
  action: OperationLogEntry['action'],
  source: string,
  result: OperationItemResult,
  extra: Partial<OperationLogEntry> = {}
): OperationLogEntry {
  return {
    id: randomUUID(),
    batchId,
    timestamp: Date.now(),
    action,
    source,
    destination: result.destination,
    size: null,
    status:
      result.status === 'success'
        ? 'success'
        : result.status === 'skipped'
          ? 'skipped'
          : 'failed',
    message: result.message,
    ...extra
  }
}

let backupSequence = 0

/** 覆蓋前備份目的地：本機進隔離區、外接進系統垃圾桶，失敗即中止該項目 */
async function backupDestination(
  target: string,
  batchId: string,
  logs: OperationLogEntry[]
): Promise<string> {
  const size = await itemSize(target)
  const device = await deviceForPath(target)
  const isExternal = Boolean(device && (device.removable || device.kind !== 'local'))
  if (isExternal) {
    await shell.trashItem(target)
    logs.push(
      makeLog(
        batchId,
        'trash',
        target,
        { source: target, status: 'success', message: '覆蓋前備份至系統垃圾桶' },
        { size, devicePath: device?.path }
      )
    )
    return '系統垃圾桶'
  }
  const backupPath = await quarantineItem(target, quarantineRoot(), batchId, backupSequence)
  backupSequence += 1
  logs.push(
    makeLog(
      batchId,
      'quarantine',
      target,
      { source: target, destination: backupPath, status: 'success', message: '覆蓋前備份，可還原' },
      { quarantinePath: backupPath, size, devicePath: device?.path }
    )
  )
  return backupPath
}

export function registerIpc(): void {
  registerMediaIpc()

  ipcMain.handle('app:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    homeDir: app.getPath('home')
  }))

  ipcMain.handle('devices:list', () => listDevices(true))

  ipcMain.handle('media:playback', (_event, active: unknown) => {
    setMediaPlayback(active === true)
  })

  ipcMain.handle('fs:read-dir', (_event, target: unknown, includeHidden: unknown) => {
    if (typeof target !== 'string') throw new Error('無效的路徑')
    return readDirectory(target, includeHidden !== false)
  })

  ipcMain.handle('fs:check-access', async (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      throw new Error('無效的權限檢查參數')
    }
    const results = []
    for (const path of paths as string[]) {
      try {
        const resolved = await ensureAuthorized(path)
        await readdir(resolved)
        results.push({ path, ok: true })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        results.push({
          path,
          ok: false,
          reason: code === 'EACCES' || code === 'EPERM' ? 'permission' : code === 'ENOENT' ? 'missing' : 'error',
          message: (error as Error).message
        })
      }
    }
    return results
  })

  ipcMain.handle('fs:measure', async (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      throw new Error('無效的容量計算參數')
    }
    const result: Record<string, { files: number; bytes: number }> = {}
    for (const path of removeNestedPaths(paths as string[])) {
      try {
        const resolved = await ensureAuthorized(path)
        result[path] = await measureTree(resolved)
      } catch {
        result[path] = { files: 0, bytes: 0 }
      }
    }
    return result
  })

  ipcMain.handle('dialog:choose-directory', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: '選擇目的地資料夾',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return ensureAuthorized(result.filePaths[0])
  })

  ipcMain.handle('fs:create-folder', async (_event, parent: unknown, name: unknown) => {
    if (typeof parent !== 'string' || typeof name !== 'string') throw new Error('無效的新增資料夾參數')
    const batchId = randomUUID()
    let target = parent
    try {
      const resolvedParent = await ensureMutable(parent)
      target = await createFolder(resolvedParent, name)
      const result: OperationItemResult = { source: target, destination: target, status: 'success' }
      await appendOperationLogs([makeLog(batchId, 'create-folder', target, result)]).catch(() => undefined)
      return { batchId, action: 'create-folder' as const, results: [result] }
    } catch (error) {
      const result: OperationItemResult = { source: target, status: 'failed', message: (error as Error).message }
      await appendOperationLogs([makeLog(batchId, 'create-folder', target, result)]).catch(() => undefined)
      return { batchId, action: 'create-folder' as const, results: [result] }
    }
  })

  ipcMain.handle('fs:rename', async (_event, source: unknown, newName: unknown) => {
    if (typeof source !== 'string' || typeof newName !== 'string') throw new Error('無效的重新命名參數')
    const batchId = randomUUID()
    let result: OperationItemResult
    try {
      const resolved = await ensureMutable(source)
      const destination = await renameItem(resolved, newName)
      result = { source, destination, status: 'success' }
    } catch (error) {
      result = { source, status: 'failed', message: (error as Error).message }
    }
    await appendOperationLogs([makeLog(batchId, 'rename', source, result)]).catch(() => undefined)
    return { batchId, action: 'rename' as const, results: [result] }
  })

  ipcMain.handle('fs:copy', async (_event, request: CopyRequest) => {
    if (!request || !Array.isArray(request.sources) || request.sources.length === 0) {
      throw new Error('複製來源不可為空')
    }
    if (request.conflict === 'overwrite' && !request.overwriteConfirmed) {
      throw new Error('覆蓋同名項目需要額外確認')
    }
    const batchId = randomUUID()
    const destination = await ensureMutable(request.destination)
    const sources = removeNestedPaths(request.sources)
    for (const source of sources) await ensureAuthorized(source)

    const sizes = new Map(await Promise.all(sources.map(async (source) => [source, await itemSize(source)] as const)))
    const backupLogs: OperationLogEntry[] = []
    const results = await copyItems(sources, destination, request.conflict, {
      backupOverwrite: (target) => backupDestination(target, batchId, backupLogs)
    })
    const logs = await Promise.all(
      results.map(async (result) =>
        makeLog(batchId, 'copy', result.source, result, {
          size: sizes.get(result.source) ?? null,
          devicePath: (await deviceForPath(result.source))?.path
        })
      )
    )
    await appendOperationLogs([...backupLogs, ...logs]).catch(() => undefined)
    return { batchId, action: 'copy' as const, results }
  })

  ipcMain.handle('fs:move', async (_event, request: MoveRequest) => {
    if (!request || !Array.isArray(request.sources) || request.sources.length === 0) {
      throw new Error('移動來源不可為空')
    }
    if (request.conflict === 'overwrite' && !request.overwriteConfirmed) {
      throw new Error('覆蓋同名項目需要額外確認')
    }
    const batchId = randomUUID()
    const destination = await ensureMutable(request.destination)
    const sources = removeNestedPaths(request.sources)
    for (const source of sources) await ensureMutable(source)
    await verifyOperationGuard(request.guard, sources)

    const sizes = new Map(await Promise.all(sources.map(async (source) => [source, await itemSize(source)] as const)))
    const backupLogs: OperationLogEntry[] = []
    const results = await moveItems(sources, destination, request.conflict, {
      backupOverwrite: (target) => backupDestination(target, batchId, backupLogs)
    })
    const logs = await Promise.all(
      results.map(async (result) =>
        makeLog(batchId, 'move', result.source, result, {
          size: sizes.get(result.source) ?? null,
          devicePath: (await deviceForPath(result.source))?.path
        })
      )
    )
    await appendOperationLogs([...backupLogs, ...logs]).catch(() => undefined)
    return { batchId, action: 'move' as const, results }
  })

  ipcMain.handle('fs:delete', async (_event, request: DeleteRequest) => {
    if (!request || !Array.isArray(request.paths) || request.paths.length === 0) {
      throw new Error('刪除來源不可為空')
    }
    const batchId = randomUUID()
    const paths = removeNestedPaths(request.paths)
    for (const path of paths) await ensureMutable(path)
    await verifyOperationGuard(request.guard, paths)

    const results: OperationItemResult[] = []
    const logs: OperationLogEntry[] = []
    for (let index = 0; index < paths.length; index += 1) {
      const source = paths[index]
      const size = await itemSize(source)
      const device = await deviceForPath(source)
      const isExternal = Boolean(device && (device.removable || device.kind !== 'local'))

      if (!isExternal) {
        try {
          const quarantinePath = await quarantineItem(source, quarantineRoot(), batchId, index)
          const result: OperationItemResult = {
            source,
            destination: quarantinePath,
            status: 'success',
            message: '已移至 App 隔離區，可還原'
          }
          results.push(result)
          logs.push(
            makeLog(batchId, 'quarantine', source, result, { quarantinePath, size, devicePath: device?.path })
          )
        } catch (error) {
          const result: OperationItemResult = { source, status: 'failed', message: (error as Error).message }
          results.push(result)
          logs.push(makeLog(batchId, 'quarantine', source, result, { size, devicePath: device?.path }))
        }
        continue
      }

      if (request.permanentConfirmed) {
        try {
          await deletePermanently(source)
          const result: OperationItemResult = {
            source,
            status: 'success',
            message: '已永久刪除，無法復原'
          }
          results.push(result)
          logs.push(makeLog(batchId, 'permanent-delete', source, result, { size, devicePath: device?.path }))
        } catch (error) {
          const result: OperationItemResult = { source, status: 'failed', message: (error as Error).message }
          results.push(result)
          logs.push(makeLog(batchId, 'permanent-delete', source, result, { size, devicePath: device?.path }))
        }
        continue
      }

      try {
        await shell.trashItem(source)
        const result: OperationItemResult = { source, status: 'success', message: '已移至系統垃圾桶' }
        results.push(result)
        logs.push(makeLog(batchId, 'trash', source, result, { size, devicePath: device?.path }))
      } catch (error) {
        results.push({
          source,
          status: 'requires-permanent',
          message: `無法移至系統垃圾桶：${(error as Error).message}`
        })
      }
    }

    await appendOperationLogs(logs).catch(() => undefined)
    void loadSettings()
      .then((settings) => purgeExpiredQuarantine(quarantineRoot(), settings.quarantineRetentionDays))
      .catch(() => undefined)
    return { batchId, action: 'delete' as const, results }
  })

  ipcMain.handle('settings:get', () => loadSettings())

  ipcMain.handle('settings:update', async (_event, patch: unknown) => {
    if (!patch || typeof patch !== 'object') throw new Error('無效的設定內容')
    const settings = await updateSettings(patch as Partial<AppSettings>)
    void purgeExpiredQuarantine(quarantineRoot(), settings.quarantineRetentionDays).catch(() => undefined)
    return settings
  })

  ipcMain.handle('history:list', () => listOperationLogs())

  ipcMain.handle('history:restore', async (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('無效的紀錄編號')
    const entry = (await listOperationLogs()).find((item) => item.id === id)
    if (!entry || entry.action !== 'quarantine' || entry.status !== 'success' || !entry.quarantinePath) {
      throw new Error('此項目不可還原或已還原')
    }
    if (!isPathWithin(quarantineRoot(), entry.quarantinePath)) throw new Error('隔離區路徑無效')
    await ensureMutable(entry.source)

    const batchId = randomUUID()
    const destination = await restoreQuarantined(entry.quarantinePath, entry.source)
    await updateOperationLog(entry.id, { status: 'restored', destination })
    const result: OperationItemResult = { source: entry.source, destination, status: 'success' }
    await appendOperationLogs([
      makeLog(batchId, 'restore', entry.source, result, {
        quarantinePath: entry.quarantinePath,
        size: entry.size,
        devicePath: entry.devicePath
      })
    ]).catch(() => undefined)
    return { batchId, action: 'restore' as const, results: [result] }
  })

  ipcMain.handle('history:open-trash', async (_event, devicePath: unknown) => {
    if (process.platform === 'win32') {
      await shell.openExternal('shell:RecycleBinFolder')
      return ''
    }
    const root = typeof devicePath === 'string' ? await ensureAuthorized(devicePath) : '/'
    const trashPath =
      root === '/' ? join(homedir(), '.Trash') : join(root, '.Trashes', String(process.getuid?.() ?? 0))
    return shell.openPath(trashPath)
  })

  ipcMain.handle('compare:start', async (event, request: CompareRequest) => {
    if (!request || !Array.isArray(request.sources) || request.sources.length === 0) {
      throw new Error('比對來源不可為空')
    }
    if (!request.includeFiles && !request.includeFolders) throw new Error('請至少選擇檔案或資料夾比對')
    const sources: string[] = []
    for (const source of request.sources) sources.push(await ensureAuthorized(source))
    return startCompare(
      event.sender,
      {
        sources,
        exclusions: Array.isArray(request.exclusions) ? request.exclusions : [],
        includeHidden: Boolean(request.includeHidden),
        includeFiles: Boolean(request.includeFiles),
        includeFolders: Boolean(request.includeFolders),
        maxDepth:
          request.maxDepth === null
            ? null
            : Number.isInteger(request.maxDepth) && Number(request.maxDepth) >= 0
              ? Number(request.maxDepth)
              : null,
        sameFolderName: request.sameFolderName !== false,
        strict: Boolean(request.strict)
      },
      join(app.getPath('userData'), 'hash-cache.json')
    )
  })

  ipcMain.handle('compare:cancel', (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false
    return cancelCompare(jobId)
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
  cancelAllCompares()
  cancelAllScans()
}
