import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { lstat, mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  CompareRequest,
  CompareVerifyTarget,
  CopyRequest,
  DeleteRequest,
  FileEntry,
  MoveRequest,
  OperationBatchResult,
  OperationItemResult,
  OperationLogEntry,
  QuickCleanRequest,
  QuickFolderAnalysisRequest,
  QuickFolderAnalysisTarget,
  QuickFolderApplyRequest,
  QuickFolderApplyResult,
  SameNameCompareRequest,
  ReadDirResult,
  RestoreConflict,
  RestoreConflictCheck,
  ScanRequest,
  SearchRequest,
  SkippedItem
} from '../shared/types'
import { fileExtension } from '../shared/format'
import { findProtected } from '../shared/protection'
import { isProtectedPath } from '../shared/protected-path'
import { DEFAULT_EXCLUSIONS } from '../shared/exclusions'
import { ensureAuthorized, ensureMutable } from './authorization'
import { listDevices } from './devices'
import {
  copyItems,
  createFolder,
  deletePermanently,
  measureTree,
  moveItems,
  pathExists,
  quarantineItem,
  renameItem,
  transferItem,
  uniqueDestination
} from './file-operations'
import { appendOperationLogs, listOperationLogs, quarantineRoot, updateOperationLog } from './operation-log'
import { purgeExpiredQuarantine } from './quarantine'
import { loadSettings, updateSettings } from './settings'
import type { AppSettings } from '../shared/settings'
import { buildRestoreCandidates } from './restore-center'
import { buildHistoryCsv, restorableEntry } from '../shared/history'
import { restoreConflictAction } from '../shared/restore'
import { isPathWithin, normalizePath, removeNestedPaths } from './path-guard'
import { verifyOperationGuard } from './operation-guard'
import { cancelAllCompares, cancelCompare, startCompare, verifyCompareTargets } from './compare-manager'
import { cancelAllQuickCleans, cancelQuickClean, startQuickClean } from './quick-clean-manager'
import {
  allQuickFolderPaths,
  analyzeQuickFolderDifferences,
  executeQuickFolderMovePlan,
  hashExistingQuickFolders,
  planQuickFolderMoves,
  verifyQuickFolderAnalysis
} from './quick-folder-differences'
import { compareSameName } from './same-name-compare'
import { cancelAllScans, cancelScan, setMediaPlayback, startScan } from './scan-manager'
import { searchByName } from './search-engine'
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

/** 刪除資料夾時，若內部含有使用者設定的系統保護檔案，只展開刪除未受保護的子項目 */
async function expandDeletingPaths(paths: string[], protectedPaths: string[]): Promise<string[]> {
  const expanded: string[] = []
  const walk = async (target: string): Promise<void> => {
    const matched = findProtected(target, protectedPaths)
    if (!matched) {
      expanded.push(target)
      return
    }
    if (normalizePath(matched) === normalizePath(target)) {
      throw new Error(`受保護的項目不可刪除：${target}`)
    }
    const info = await lstat(target).catch(() => null)
    if (!info || !info.isDirectory()) return
    const entries = await readdir(target, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      await walk(join(target, entry.name))
    }
  }
  for (const path of paths) await walk(path)
  return expanded
}

/** 保護清單內的項目（含其子項目與其上層）不可刪除或移動 */
async function assertNotProtected(paths: string[]): Promise<void> {
  const { protectedPaths, systemProtectionExempt } = await loadSettings()
  const deviceRoots = (await listDevices()).map((device) => device.path)
  const blocked = paths.filter(
    (path) =>
      findProtected(path, protectedPaths) !== null ||
      isProtectedPath(path, process.platform, deviceRoots, systemProtectionExempt)
  )
  if (blocked.length > 0) {
    throw new Error(`受保護的項目不可刪除或移動：${blocked.slice(0, 3).join('、')}`)
  }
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

/** 還原一筆紀錄：隔離項目回原位置、移動項目反向移回，可指定新資料夾與同名處理方式 */
async function restoreLogEntry(
  entry: OperationLogEntry,
  targetDirectory?: string,
  conflict: RestoreConflict = 'rename'
): Promise<OperationBatchResult> {
  const target = restorableEntry(entry)
  if (!target) throw new Error('此項目不可還原或已還原')
  const desired = targetDirectory ? join(targetDirectory, basename(entry.source)) : entry.source
  if (targetDirectory) await ensureMutable(targetDirectory)
  await ensureMutable(desired)

  if (target.action === 'quarantine') {
    if (!isPathWithin(quarantineRoot(), target.currentPath)) throw new Error('隔離區路徑無效')
    if (!(await pathExists(target.currentPath))) throw new Error('隔離區項目已不存在')
  } else {
    if (!(await pathExists(target.currentPath))) throw new Error('移動後的項目已不存在')
    await ensureAuthorized(target.currentPath)
  }

  const batchId = randomUUID()
  const info = await lstat(target.currentPath)
  const action = restoreConflictAction(await pathExists(desired), conflict)
  const backupLogs: OperationLogEntry[] = []
  let destination = desired
  if (action === 'unique') destination = await uniqueDestination(desired, info.isDirectory())
  if (action === 'backup') await backupDestination(destination, batchId, backupLogs)

  await mkdir(dirname(destination), { recursive: true })
  await transferItem(target.currentPath, destination)

  await updateOperationLog(entry.id, { status: 'restored', restoredTo: destination })
  const result: OperationItemResult = { source: entry.source, destination, status: 'success' }
  await appendOperationLogs([
    ...backupLogs,
    makeLog(batchId, 'restore', entry.source, result, {
      quarantinePath: target.action === 'quarantine' ? target.currentPath : entry.quarantinePath,
      size: entry.size,
      devicePath: entry.devicePath
    })
  ]).catch(() => undefined)
  return { batchId, action: 'restore' as const, results: [result] }
}

/** 還原前檢查目的地是否已有同名項目，讓使用者決定改名或先備份取代 */
async function checkRestoreConflict(
  entry: OperationLogEntry,
  targetDirectory?: string
): Promise<RestoreConflictCheck> {
  const target = restorableEntry(entry)
  if (!target) throw new Error('此項目不可還原或已還原')
  const desired = targetDirectory ? join(targetDirectory, basename(entry.source)) : entry.source
  let isDirectory: boolean
  try {
    isDirectory = (await lstat(target.currentPath)).isDirectory()
  } catch {
    isDirectory = false
  }
  return { destination: desired, exists: await pathExists(desired), isDirectory }
}

function parseRestoreConflict(value: unknown): RestoreConflict {
  return value === 'replace' ? 'replace' : 'rename'
}

async function findLogEntry(id: unknown): Promise<OperationLogEntry> {
  if (typeof id !== 'string') throw new Error('無效的紀錄編號')
  const entry = (await listOperationLogs()).find((item) => item.id === id)
  if (!entry) throw new Error('找不到這筆紀錄')
  return entry
}

/** 每個視窗的遞迴搜尋取消旗標 */
const searchTokens = new Map<number, { cancelled: boolean }>()

/** 每個視窗只監聽目前／已展開／已載入的目錄，不遞迴監聽整個裝置 */
interface DirectoryWatchState {
  owners: Map<string, Set<string>>
  requests: Map<string, number>
  watchers: Map<string, FSWatcher>
  timer: ReturnType<typeof setTimeout> | null
}

const directoryWatchStates = new Map<number, DirectoryWatchState>()

function clearDirectoryWatches(id: number): void {
  const state = directoryWatchStates.get(id)
  if (!state) return
  if (state.timer) clearTimeout(state.timer)
  for (const watcher of state.watchers.values()) watcher.close()
  directoryWatchStates.delete(id)
}

function queueDirectoryChange(sender: Electron.WebContents, state: DirectoryWatchState): void {
  if (state.timer) clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    state.timer = null
    if (!sender.isDestroyed()) sender.send('fs:changed')
  }, 250)
}

function syncDirectoryWatches(sender: Electron.WebContents, state: DirectoryWatchState): void {
  const desired = new Set<string>()
  for (const paths of state.owners.values()) {
    for (const path of paths) desired.add(path)
  }
  for (const [path, watcher] of state.watchers) {
    if (desired.has(path)) continue
    watcher.close()
    state.watchers.delete(path)
  }
  for (const path of desired) {
    if (state.watchers.has(path)) continue
    try {
      const watcher = watch(path, { persistent: false }, () => queueDirectoryChange(sender, state))
      state.watchers.set(path, watcher)
      watcher.on('error', () => {
        if (state.watchers.get(path) !== watcher) return
        watcher.close()
        state.watchers.delete(path)
        queueDirectoryChange(sender, state)
      })
    } catch {
      // 目錄可能剛被移除；讀取刷新會更新畫面，稍後同步時再嘗試監聽
    }
  }
}

export function registerIpc(): void {
  registerMediaIpc()

  ipcMain.handle('app:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    homeDir: app.getPath('home')
  }))

  ipcMain.handle('app:open-permission-settings', async () => {
    if (process.platform === 'darwin') {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles')
      return true
    }
    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:privacy')
      return true
    }
    return false
  })

  ipcMain.handle('devices:list', () => listDevices(true))

  ipcMain.handle('media:playback', (_event, active: unknown) => {
    setMediaPlayback(active === true)
  })

  ipcMain.handle('fs:read-dir', (_event, target: unknown, includeHidden: unknown) => {
    if (typeof target !== 'string') throw new Error('無效的路徑')
    return readDirectory(target, includeHidden !== false)
  })

  ipcMain.handle('fs:existing-paths', async (_event, paths: unknown) => {
    if (!Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      throw new Error('無效的路徑檢查參數')
    }
    const existing = await Promise.all(
      (paths as string[]).map(async (path) => {
        try {
          await lstat(await ensureAuthorized(path))
          return path
        } catch {
          return null
        }
      })
    )
    return existing.filter((path): path is string => path !== null)
  })

  ipcMain.handle('fs:watch-directories', async (event, owner: unknown, paths: unknown) => {
    if (typeof owner !== 'string' || !Array.isArray(paths) || paths.some((path) => typeof path !== 'string')) {
      throw new Error('無效的目錄監聽參數')
    }
    let state = directoryWatchStates.get(event.sender.id)
    if (!state) {
      state = { owners: new Map(), requests: new Map(), watchers: new Map(), timer: null }
      directoryWatchStates.set(event.sender.id, state)
      event.sender.once('destroyed', () => clearDirectoryWatches(event.sender.id))
    }
    const request = (state.requests.get(owner) ?? 0) + 1
    state.requests.set(owner, request)
    const authorized = new Set<string>()
    await Promise.all(
      (paths as string[]).map(async (path) => {
        try {
          authorized.add(await ensureAuthorized(path))
        } catch {
          // 已移除或無權限的路徑不需監聽，刷新仍會由其他目錄事件觸發
        }
      })
    )
    if (event.sender.isDestroyed() || state.requests.get(owner) !== request) return
    if (authorized.size > 0) state.owners.set(owner, authorized)
    else state.owners.delete(owner)
    syncDirectoryWatches(event.sender, state)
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
    await Promise.all(
      removeNestedPaths(paths as string[]).map(async (path) => {
        try {
          const resolved = await ensureAuthorized(path)
          result[path] = await measureTree(resolved)
        } catch {
          result[path] = { files: 0, bytes: 0 }
        }
      })
    )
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
    await assertNotProtected(sources)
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
    const { protectedPaths } = await loadSettings()
    const rawPaths = removeNestedPaths(request.paths)
    for (const path of rawPaths) await ensureMutable(path)
    await verifyOperationGuard(request.guard, rawPaths)
    const paths = await expandDeletingPaths(rawPaths, protectedPaths)
    await assertNotProtected(paths)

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

  ipcMain.handle('history:availability', async () => {
    const [entries, settings] = await Promise.all([listOperationLogs(), loadSettings()])
    return buildRestoreCandidates(entries, {
      quarantineRoot: quarantineRoot(),
      retentionDays: settings.quarantineRetentionDays
    })
  })

  ipcMain.handle('history:restore-check', async (_event, id: unknown, directory: unknown) => {
    const targetDirectory = typeof directory === 'string' && directory.length > 0 ? directory : undefined
    return checkRestoreConflict(await findLogEntry(id), targetDirectory)
  })

  ipcMain.handle('history:restore', async (_event, id: unknown, conflict: unknown) =>
    restoreLogEntry(await findLogEntry(id), undefined, parseRestoreConflict(conflict))
  )

  ipcMain.handle('history:restore-to', async (_event, id: unknown, directory: unknown, conflict: unknown) => {
    if (typeof directory !== 'string' || directory.length === 0) throw new Error('請選擇還原的目的地資料夾')
    return restoreLogEntry(await findLogEntry(id), await ensureMutable(directory), parseRestoreConflict(conflict))
  })

  ipcMain.handle('history:export', async (event) => {
    const entries = await listOperationLogs()
    if (entries.length === 0) return null
    const now = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
    const options = {
      title: '匯出清理紀錄',
      defaultPath: join(app.getPath('downloads'), `DB-Cleaner-清理紀錄-${stamp}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }]
    }
    const window = BrowserWindow.fromWebContents(event.sender)
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, `\uFEFF${buildHistoryCsv(entries)}`, 'utf8')
    return result.filePath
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
    const sourceRoots: string[] = []
    for (const source of Array.isArray(request.sourceRoots) && request.sourceRoots.length > 0
      ? request.sourceRoots
      : request.sources) {
      sourceRoots.push(await ensureAuthorized(source))
    }
    const targetRoots: string[] = []
    if (Array.isArray(request.targetRoots)) {
      for (const target of request.targetRoots) targetRoots.push(await ensureAuthorized(target))
    }
    return startCompare(
      event.sender,
      {
        sources,
        sourceRoots,
        targetRoots,
        excludedPaths: Array.isArray(request.excludedPaths) ? request.excludedPaths : [],
        protectedPaths: (await loadSettings()).protectedPaths,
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
        hashContent: request.hashContent !== false,
        contentMode: request.contentMode,
        subDepth: Number.isFinite(request.subDepth) ? Number(request.subDepth) : 0
      },
      join(app.getPath('userData'), 'hash-cache.json')
    )
  })

  ipcMain.handle('compare:same-name', async (_event, request: SameNameCompareRequest) => {
    if (!request || typeof request.sourceRoot !== 'string' || typeof request.targetRoot !== 'string') {
      throw new Error('同名比對需要來源與目標各一個資料夾')
    }
    const sourceRoot = await ensureAuthorized(request.sourceRoot)
    const targetRoot = await ensureAuthorized(request.targetRoot)
    const settings = await loadSettings()
    return compareSameName(
      {
        sourceRoot,
        targetRoot,
        includeHidden: Boolean(request.includeHidden),
        exclusions: Array.isArray(request.exclusions) ? request.exclusions : []
      },
      { protectedPaths: settings.protectedPaths }
    )
  })

  ipcMain.handle('compare:cancel', (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false
    return cancelCompare(jobId)
  })

  ipcMain.handle('quick-clean:start', async (event, request: QuickCleanRequest) => {
    if (!request || typeof request.root !== 'string' || request.root.trim().length === 0) {
      throw new Error('快速清理根目錄不可為空')
    }
    const root = await ensureAuthorized(request.root)
    return startQuickClean(
      event.sender,
      {
        sources: [root],
        sourceRoots: [root],
        targetRoots: [],
        excludedPaths: [],
        protectedPaths: (await loadSettings()).protectedPaths,
        exclusions: Array.isArray(request.exclusions) ? request.exclusions : [],
        includeHidden: Boolean(request.includeHidden),
        includeFiles: request.includeFiles !== false,
        includeFolders: request.includeFolders !== false,
        maxDepth: null,
        sameFolderName: true,
        hashContent: Boolean(request.hashContent),
        contentMode: request.contentMode,
        subDepth: Number.isFinite(request.subDepth) ? Number(request.subDepth) : 0
      },
      join(app.getPath('userData'), 'hash-cache.json')
    )
  })

  ipcMain.handle('quick-clean:cancel', (_event, jobId: unknown) => {
    if (typeof jobId !== 'string') return false
    return cancelQuickClean(jobId)
  })

  ipcMain.handle('quick-clean:analyze-folders', async (_event, request: QuickFolderAnalysisRequest) => {
    if (!request || !Array.isArray(request.groups) || request.groups.length === 0) {
      throw new Error('資料夾差異分析來源不可為空')
    }
    const groups: QuickFolderAnalysisTarget[] = []
    for (const group of request.groups) {
      if (
        !group ||
        typeof group.id !== 'string' ||
        typeof group.keepPath !== 'string' ||
        !Array.isArray(group.sourcePaths) ||
        group.sourcePaths.length === 0
      ) {
        throw new Error('無效的資料夾差異分析參數')
      }
      const keepPath = await ensureAuthorized(group.keepPath)
      const sourcePaths: string[] = []
      for (const source of group.sourcePaths) {
        if (typeof source !== 'string') throw new Error('無效的資料夾差異分析來源')
        sourcePaths.push(await ensureAuthorized(source))
      }
      groups.push({ id: group.id, keepPath, sourcePaths: [...new Set(sourcePaths)] })
    }
    return analyzeQuickFolderDifferences({ groups })
  })

  ipcMain.handle('quick-clean:apply-folders', async (_event, request: QuickFolderApplyRequest) => {
    if (!request || typeof request.analysisId !== 'string' || !request.actions || typeof request.actions !== 'object') {
      throw new Error('無效的資料夾差異處理參數')
    }
    const { request: analysisRequest, result: analysis } = await verifyQuickFolderAnalysis(request.analysisId)
    const destination = typeof request.destination === 'string' && request.destination
      ? await ensureMutable(request.destination)
      : ''
    const plan = await planQuickFolderMoves(analysisRequest, analysis, request.actions, destination)
    for (const item of plan.moves) {
      await ensureMutable(item.source)
      await ensureMutable(item.target)
    }
    await assertNotProtected(plan.moves.map((item) => item.source))

    const execution = await executeQuickFolderMovePlan(plan)
    const batchId = randomUUID()
    const logs = await Promise.all(
      execution.moved.map(async (result) =>
        makeLog(batchId, 'move', result.source, result, {
          size: result.destination ? await itemSize(result.destination) : null,
          devicePath: (await deviceForPath(result.source))?.path
        })
      )
    )
    await appendOperationLogs(logs).catch(() => undefined)
    if (execution.failures.length > 0) {
      const result: QuickFolderApplyResult = {
        deletePaths: [],
        movedSourcePaths: [],
        folderHashes: {},
        moved: execution.moved,
        failures: execution.failures
      }
      return result
    }

    return {
      deletePaths: plan.deletePaths,
      movedSourcePaths: plan.movedSourcePaths,
      folderHashes: await hashExistingQuickFolders(allQuickFolderPaths(analysisRequest)),
      moved: execution.moved,
      failures: []
    } satisfies QuickFolderApplyResult
  })

  ipcMain.handle('compare:verify', async (_event, targets: unknown) => {
    if (!Array.isArray(targets)) return []
    const list: CompareVerifyTarget[] = []
    for (const item of targets) {
      if (!item || typeof item !== 'object') continue
      const target = item as { id?: unknown; kind?: unknown; paths?: unknown }
      if (typeof target.id !== 'string' || !Array.isArray(target.paths)) continue
      const paths = target.paths.filter((path): path is string => typeof path === 'string')
      if (paths.length < 2) continue
      for (const path of paths) await ensureAuthorized(path)
      list.push({ id: target.id, kind: target.kind === 'folder' ? 'folder' : 'file', paths })
    }
    return verifyCompareTargets(list, { concurrency: 4 })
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

  ipcMain.handle('fs:search', async (event, request: SearchRequest) => {
    const root = await ensureAuthorized(String(request?.root ?? ''))
    // 同一視窗只保留一次搜尋，新的搜尋會取消前一次
    const previous = searchTokens.get(event.sender.id)
    if (previous) previous.cancelled = true
    const token = { cancelled: false }
    searchTokens.set(event.sender.id, token)
    try {
      const exclusions = (await loadSettings()).useDefaultExclusions ? DEFAULT_EXCLUSIONS : []
      return await searchByName(root, String(request?.query ?? ''), {
        excludeNames: exclusions,
        includeHidden: Boolean(request?.includeHidden),
        maxResults: Number(request?.maxResults) || 300,
        shouldCancel: () => token.cancelled
      })
    } finally {
      if (searchTokens.get(event.sender.id) === token) searchTokens.delete(event.sender.id)
    }
  })

  ipcMain.handle('fs:cancel-search', (event) => {
    const token = searchTokens.get(event.sender.id)
    if (token) token.cancelled = true
  })
}

export function disposeIpc(): void {
  cancelAllCompares()
  cancelAllQuickCleans()
  cancelAllScans()
  for (const id of directoryWatchStates.keys()) clearDirectoryWatches(id)
}
