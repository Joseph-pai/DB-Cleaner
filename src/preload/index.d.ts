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

export interface DbCleanerApi {
  appInfo: () => Promise<{ platform: string; version: string; homeDir: string }>
  openPermissionSettings: () => Promise<boolean>
  listDevices: () => Promise<DeviceInfo[]>
  readDir: (target: string, includeHidden?: boolean) => Promise<ReadDirResult>
  existingPaths: (paths: string[]) => Promise<string[]>
  watchDirectories: (owner: string, paths: string[]) => Promise<void>
  onDirectoriesChanged: (callback: () => void) => () => void
  mediaSource: (request: MediaSourceRequest) => Promise<MediaSource>
  setMediaPlayback: (active: boolean) => Promise<void>
  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  chooseDirectory: () => Promise<string | null>
  measurePaths: (paths: string[]) => Promise<Record<string, { files: number; bytes: number }>>
  checkAccess: (paths: string[]) => Promise<CheckAccessResult[]>
  createFolder: (parent: string, name: string) => Promise<OperationBatchResult>
  moveItems: (request: MoveRequest) => Promise<OperationBatchResult>
  copyItems: (request: CopyRequest) => Promise<OperationBatchResult>
  renameItem: (source: string, newName: string) => Promise<OperationBatchResult>
  deleteItems: (request: DeleteRequest) => Promise<OperationBatchResult>
  listOperationLogs: () => Promise<OperationLogEntry[]>
  listRestorable: () => Promise<RestoreCandidate[]>
  checkRestoreConflict: (id: string, directory?: string) => Promise<RestoreConflictCheck>
  restoreOperation: (id: string, conflict?: RestoreConflict) => Promise<OperationBatchResult>
  restoreOperationTo: (id: string, directory: string, conflict?: RestoreConflict) => Promise<OperationBatchResult>
  exportHistory: () => Promise<string | null>
  openSystemTrash: (devicePath?: string) => Promise<string>
  startScan: (request: ScanRequest) => Promise<string>
  cancelScan: (jobId: string) => Promise<boolean>
  searchByName: (request: SearchRequest) => Promise<SearchResponse>
  cancelSearch: () => Promise<void>
  onScanProgress: (callback: (progress: ScanProgress) => void) => () => void
  onScanDone: (callback: (result: ScanResult) => void) => () => void
  onScanCancelled: (callback: (jobId: string) => void) => () => void
  onScanError: (callback: (payload: ScanErrorPayload) => void) => () => void
  startCompare: (request: CompareRequest) => Promise<string>
  cancelCompare: (jobId: string) => Promise<boolean>
  verifyCompare: (targets: CompareVerifyTarget[]) => Promise<CompareVerifyGroupResult[]>
  compareSameName: (request: SameNameCompareRequest) => Promise<SameNameCompareResult>
  onCompareProgress: (callback: (progress: CompareProgress) => void) => () => void
  onCompareDone: (callback: (result: CompareResult) => void) => () => void
  onCompareCancelled: (callback: (jobId: string) => void) => () => void
  onCompareError: (callback: (payload: CompareErrorPayload) => void) => () => void
  startQuickClean: (request: QuickCleanRequest) => Promise<string>
  cancelQuickClean: (jobId: string) => Promise<boolean>
  onQuickCleanProgress: (callback: (progress: CompareProgress) => void) => Unsubscribe
  onQuickCleanDone: (callback: (result: CompareResult) => void) => Unsubscribe
  onQuickCleanCancelled: (callback: (jobId: string) => void) => Unsubscribe
  onQuickCleanError: (callback: (payload: CompareErrorPayload) => void) => Unsubscribe
  analyzeQuickFolderDifferences: (request: QuickFolderAnalysisRequest) => Promise<QuickFolderAnalysisResult>
  applyQuickFolderDifferences: (request: QuickFolderApplyRequest) => Promise<QuickFolderApplyResult>
}

declare global {
  interface Window {
    api: DbCleanerApi
  }
}

export {}
