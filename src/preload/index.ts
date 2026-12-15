import { contextBridge, ipcRenderer } from 'electron'
import type { MediaSource, MediaSourceRequest } from '../shared/media'
import type { AppSettings } from '../shared/settings'
import type {
  CheckAccessResult,
  CompareErrorPayload,
  CompareProgress,
  CompareRequest,
  CompareResult,
  CompareVerifyGroupResult,
  CompareVerifyTarget,
  CopyRequest,
  DeleteRequest,
  DeviceInfo,
  MoveRequest,
  OperationBatchResult,
  OperationLogEntry,
  QuickCleanRequest,
  QuickFolderAnalysisRequest,
  QuickFolderAnalysisResult,
  QuickFolderApplyRequest,
  QuickFolderApplyResult,
  ReadDirResult,
  RestoreCandidate,
  RestoreConflict,
  RestoreConflictCheck,
  SameNameCompareRequest,
  SameNameCompareResult,
  ScanErrorPayload,
  ScanProgress,
  ScanRequest,
  ScanResult,
  SearchRequest,
  SearchResponse
} from '../shared/types'

type Unsubscribe = () => void

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  appInfo: () => ipcRenderer.invoke('app:info') as Promise<{
    platform: string
    version: string
    homeDir: string
  }>,
  openPermissionSettings: () => ipcRenderer.invoke('app:open-permission-settings') as Promise<boolean>,
  listDevices: () => ipcRenderer.invoke('devices:list') as Promise<DeviceInfo[]>,
  readDir: (target: string, includeHidden = true) =>
    ipcRenderer.invoke('fs:read-dir', target, includeHidden) as Promise<ReadDirResult>,
  existingPaths: (paths: string[]) => ipcRenderer.invoke('fs:existing-paths', paths) as Promise<string[]>,
  watchDirectories: (owner: string, paths: string[]) =>
    ipcRenderer.invoke('fs:watch-directories', owner, paths) as Promise<void>,
  onDirectoriesChanged: (callback: () => void) => subscribe('fs:changed', callback),
  mediaSource: (request: MediaSourceRequest) => ipcRenderer.invoke('media:source', request) as Promise<MediaSource>,
  setMediaPlayback: (active: boolean) => ipcRenderer.invoke('media:playback', active) as Promise<void>,
  getSettings: () => ipcRenderer.invoke('settings:get') as Promise<AppSettings>,
  updateSettings: (patch: Partial<AppSettings>) =>
    ipcRenderer.invoke('settings:update', patch) as Promise<AppSettings>,
  chooseDirectory: () => ipcRenderer.invoke('dialog:choose-directory') as Promise<string | null>,
  measurePaths: (paths: string[]) =>
    ipcRenderer.invoke('fs:measure', paths) as Promise<Record<string, { files: number; bytes: number }>>,
  checkAccess: (paths: string[]) =>
    ipcRenderer.invoke('fs:check-access', paths) as Promise<CheckAccessResult[]>,
  createFolder: (parent: string, name: string) =>
    ipcRenderer.invoke('fs:create-folder', parent, name) as Promise<OperationBatchResult>,
  moveItems: (request: MoveRequest) => ipcRenderer.invoke('fs:move', request) as Promise<OperationBatchResult>,
  copyItems: (request: CopyRequest) => ipcRenderer.invoke('fs:copy', request) as Promise<OperationBatchResult>,
  renameItem: (source: string, newName: string) =>
    ipcRenderer.invoke('fs:rename', source, newName) as Promise<OperationBatchResult>,
  deleteItems: (request: DeleteRequest) =>
    ipcRenderer.invoke('fs:delete', request) as Promise<OperationBatchResult>,
  listOperationLogs: () => ipcRenderer.invoke('history:list') as Promise<OperationLogEntry[]>,
  listRestorable: () => ipcRenderer.invoke('history:availability') as Promise<RestoreCandidate[]>,
  checkRestoreConflict: (id: string, directory?: string) =>
    ipcRenderer.invoke('history:restore-check', id, directory) as Promise<RestoreConflictCheck>,
  restoreOperation: (id: string, conflict?: RestoreConflict) =>
    ipcRenderer.invoke('history:restore', id, conflict) as Promise<OperationBatchResult>,
  restoreOperationTo: (id: string, directory: string, conflict?: RestoreConflict) =>
    ipcRenderer.invoke('history:restore-to', id, directory, conflict) as Promise<OperationBatchResult>,
  exportHistory: () => ipcRenderer.invoke('history:export') as Promise<string | null>,
  openSystemTrash: (devicePath?: string) => ipcRenderer.invoke('history:open-trash', devicePath) as Promise<string>,
  startScan: (request: ScanRequest) => ipcRenderer.invoke('scan:start', request) as Promise<string>,
  cancelScan: (jobId: string) => ipcRenderer.invoke('scan:cancel', jobId) as Promise<boolean>,
  searchByName: (request: SearchRequest) => ipcRenderer.invoke('fs:search', request) as Promise<SearchResponse>,
  cancelSearch: () => ipcRenderer.invoke('fs:cancel-search') as Promise<void>,
  onScanProgress: (callback: (progress: ScanProgress) => void) => subscribe('scan:progress', callback),
  onScanDone: (callback: (result: ScanResult) => void) => subscribe('scan:done', callback),
  onScanCancelled: (callback: (jobId: string) => void) => subscribe('scan:cancelled', callback),
  onScanError: (callback: (payload: ScanErrorPayload) => void) => subscribe('scan:error', callback),
  startCompare: (request: CompareRequest) => ipcRenderer.invoke('compare:start', request) as Promise<string>,
  cancelCompare: (jobId: string) => ipcRenderer.invoke('compare:cancel', jobId) as Promise<boolean>,
  verifyCompare: (targets: CompareVerifyTarget[]) =>
    ipcRenderer.invoke('compare:verify', targets) as Promise<CompareVerifyGroupResult[]>,
  compareSameName: (request: SameNameCompareRequest) =>
    ipcRenderer.invoke('compare:same-name', request) as Promise<SameNameCompareResult>,
  onCompareProgress: (callback: (progress: CompareProgress) => void) => subscribe('compare:progress', callback),
  onCompareDone: (callback: (result: CompareResult) => void) => subscribe('compare:done', callback),
  onCompareCancelled: (callback: (jobId: string) => void) => subscribe('compare:cancelled', callback),
  onCompareError: (callback: (payload: CompareErrorPayload) => void) => subscribe('compare:error', callback),
  startQuickClean: (request: QuickCleanRequest) => ipcRenderer.invoke('quick-clean:start', request) as Promise<string>,
  cancelQuickClean: (jobId: string) => ipcRenderer.invoke('quick-clean:cancel', jobId) as Promise<boolean>,
  onQuickCleanProgress: (callback: (progress: CompareProgress) => void) => subscribe('quick-clean:progress', callback),
  onQuickCleanDone: (callback: (result: CompareResult) => void) => subscribe('quick-clean:done', callback),
  onQuickCleanCancelled: (callback: (jobId: string) => void) => subscribe('quick-clean:cancelled', callback),
  onQuickCleanError: (callback: (payload: CompareErrorPayload) => void) => subscribe('quick-clean:error', callback),
  analyzeQuickFolderDifferences: (request: QuickFolderAnalysisRequest) =>
    ipcRenderer.invoke('quick-clean:analyze-folders', request) as Promise<QuickFolderAnalysisResult>,
  applyQuickFolderDifferences: (request: QuickFolderApplyRequest) =>
    ipcRenderer.invoke('quick-clean:apply-folders', request) as Promise<QuickFolderApplyResult>
}

contextBridge.exposeInMainWorld('api', api)

export type DbCleanerApi = typeof api
