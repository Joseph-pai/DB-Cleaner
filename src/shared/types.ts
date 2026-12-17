export type SortKey = 'name' | 'size' | 'mtime' | 'type'
export type SortOrder = 'asc' | 'desc'

export type DeviceKind = 'local' | 'removable' | 'network'

export interface DeviceInfo {
  id: string
  name: string
  path: string
  kind: DeviceKind
  removable: boolean
  totalBytes: number | null
  freeBytes: number | null
  readOnly?: boolean
}

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number | null
  mtime: number
  ext: string
}

export interface SearchRequest {
  root: string
  query: string
  includeHidden?: boolean
  maxResults?: number
}

export interface SearchResponse {
  items: FileEntry[]
  truncated: boolean
  cancelled: boolean
}

export type SkipReason = 'permission' | 'missing' | 'offline' | 'excluded' | 'error' | 'timeout'

export interface SkippedItem {
  path: string
  reason: SkipReason
  message?: string
}

export interface ReadDirResult {
  path: string
  entries: FileEntry[]
  skipped: SkippedItem[]
}

export interface CheckAccessResult {
  path: string
  ok: boolean
  reason?: SkipReason
  message?: string
}

export interface SortSpec {
  key: SortKey
  order: SortOrder
}

export interface ScanRequest {
  roots: string[]
  exclusions: string[]
  includeHidden: boolean
}

export interface ScanProgress {
  jobId: string
  root: string
  currentPath: string
  files: number
  folders: number
  bytes: number
}

export interface ScanResult {
  jobId: string
  roots: string[]
  files: number
  folders: number
  bytes: number
  skipped: SkippedItem[]
  folderSizes: Record<string, number>
  durationMs: number
}

export interface ScanErrorPayload {
  jobId: string
  message: string
}

export type ConflictPolicy = 'skip' | 'rename' | 'overwrite'
export type OperationAction =
  | 'create-folder'
  | 'rename'
  | 'copy'
  | 'move'
  | 'quarantine'
  | 'trash'
  | 'permanent-delete'
  | 'restore'
export type OperationStatus = 'success' | 'failed' | 'skipped' | 'requires-permanent'

export interface OperationItemResult {
  source: string
  destination?: string
  status: OperationStatus
  message?: string
}

export interface OperationBatchResult {
  batchId: string
  action: 'create-folder' | 'rename' | 'copy' | 'move' | 'delete' | 'restore'
  results: OperationItemResult[]
}

export interface OperationLogEntry {
  id: string
  batchId: string
  timestamp: number
  action: OperationAction
  source: string
  destination?: string
  quarantinePath?: string
  devicePath?: string
  size: number | null
  status: 'success' | 'failed' | 'skipped' | 'restored'
  message?: string
  /** 還原後的實際位置（保留原始 destination 以免遺失紀錄） */
  restoredTo?: string
}

export type RestoreAction = 'quarantine' | 'move'

/** 還原時目的地已有同名項目的處理方式 */
export type RestoreConflict = 'rename' | 'replace'

export interface RestoreConflictCheck {
  destination: string
  exists: boolean
  isDirectory: boolean
}

export interface RestoreCandidate {
  id: string
  action: RestoreAction
  source: string
  currentPath: string
  timestamp: number
  size: number | null
  devicePath?: string
  /** 是否可還原到原位置 */
  available: boolean
  reasons: string[]
}

export interface OperationGuardItem {
  path: string
  isDirectory: boolean
  size: number | null
  mtime: number
  /** 檔案內容雜湊；資料夾不比對 */
  hash?: string
  /** 快速清理專用：資料夾完整快照雜湊，提供時删除前复核整棵樹 */
  treeHash?: string
}

export interface OperationGuard {
  items: OperationGuardItem[]
  keeps: OperationGuardItem[]
}

export interface MoveRequest {
  sources: string[]
  destination: string
  conflict: ConflictPolicy
  overwriteConfirmed?: boolean
  guard?: OperationGuard
}

export interface CopyRequest {
  sources: string[]
  destination: string
  conflict: ConflictPolicy
  overwriteConfirmed?: boolean
}

export interface DeleteRequest {
  paths: string[]
  permanentConfirmed: boolean
  guard?: OperationGuard
}

export type ComparePhase = 'scan' | 'quick' | 'hash' | 'folders'

/** 比對深度：none 只比名稱、quick 加前後 64KB 指紋、full 另算完整 SHA-256 */
export type CompareContentMode = 'none' | 'quick' | 'full'

/** 群組實際使用的分組依據 */
export type CompareHashKind = 'name' | 'quick' | 'sha'

export interface CompareRequest {
  sources: string[]
  /** 來源側根路徑；未提供時視為與 sources 相同 */
  sourceRoots?: string[]
  /** 目標側根路徑；留空表示在來源內自我比對 */
  targetRoots?: string[]
  /** 使用者明確排除的子路徑（在 includes 範圍內不掃描） */
  excludedPaths?: string[]
  /** 保護清單：這些路徑不參與比對 */
  protectedPaths?: string[]
  exclusions: string[]
  includeHidden: boolean
  includeFiles: boolean
  includeFolders: boolean
  maxDepth: number | null
  sameFolderName: boolean
  /** 是否計算完整 SHA-256 內容雜湊；false 時快速模式僅以 64KB 指紋 + 名稱 + 修改日期 + 大小分組 */
  hashContent?: boolean
  /** 比對深度；提供時優先於 hashContent */
  contentMode?: CompareContentMode
  /** 下層資料夾層數：只保留目標區此層數內的項目；0 或未提供表示不限 */
  subDepth?: number
}

export interface QuickCleanRequest {
  root: string
  includeHidden: boolean
  hashContent: boolean
  /** 比對深度；提供時優先於 hashContent */
  contentMode?: CompareContentMode
  /** 條件一：只比對檔案；預設 true */
  includeFiles?: boolean
  /** 條件一：只比對資料夾（含其子資料夾與檔案）；預設 true */
  includeFolders?: boolean
  /** 下層資料夾層數：只保留此層數內的項目；0 或未提供表示不限 */
  subDepth?: number
  exclusions: string[]
}

export interface QuickFolderAnalysisTarget {
  id: string
  keepPath: string
  sourcePaths: string[]
}

export interface QuickFolderAnalysisRequest {
  groups: QuickFolderAnalysisTarget[]
}

export type QuickFolderEntryKind = 'file' | 'folder' | 'symlink' | 'other'
export type QuickFolderDifferenceReason = 'unique' | 'content' | 'type' | 'unknown' | 'newer' | 'older'
export type QuickFolderDifferenceAction = 'move' | 'delete'

export interface QuickFolderDifferenceEntry {
  relativePath: string
  kind: QuickFolderEntryKind
  reason: QuickFolderDifferenceReason
  size: number | null
  /** 差異項目的修改時間（毫秒），供清單顯示 */
  mtime?: number | null
  message?: string
}

export interface QuickFolderKeepEntry {
  relativePath: string
  kind: QuickFolderEntryKind
  size: number | null
}

export interface QuickFolderSourceDifference {
  sourcePath: string
  differences: QuickFolderDifferenceEntry[]
  /** 僅保留份擁有，删除其他副本不會遺失，因此不需要搬移 */
  keepOnly: QuickFolderKeepEntry[]
}

export interface QuickFolderDifferenceGroup {
  id: string
  keepPath: string
  sources: QuickFolderSourceDifference[]
}

export interface QuickFolderAnalysisResult {
  analysisId: string
  /** 只回傳需要使用者決策的群組；完全相同的群組不會出現 */
  groups: QuickFolderDifferenceGroup[]
  folderHashes: Record<string, string>
}

export interface QuickFolderApplyRequest {
  analysisId: string
  actions: Record<string, QuickFolderDifferenceAction>
  destination: string
}

export interface QuickFolderApplyResult {
  deletePaths: string[]
  /** 整個來源資料夾已搬移，不再需要删除 */
  movedSourcePaths: string[]
  folderHashes: Record<string, string>
  moved: OperationItemResult[]
  failures: OperationItemResult[]
}

/** 同名比對：只列目標側項目，來源側僅作為保留基準與狀態判斷 */
export type SameNameStatus = 'identical' | 'older' | 'newer' | 'different' | 'onlyTarget' | 'protected' | 'unreadable'

export interface SameNameNode {
  /** 目標側完整路徑，同時作為節點 id */
  path: string
  name: string
  kind: 'file' | 'folder'
  status: SameNameStatus
  size: number | null
  mtime: number
  /** 資料夾：遞迴統計的檔案數與總大小（來源側／目標側） */
  sourceFiles?: number
  targetFiles?: number
  sourceBytes?: number
  targetBytes?: number
  /** 檔案：來源側對應路徑，僅作說明，不列入刪除 */
  sourcePath?: string
  /** 內容雜湊；清理前供驗證 */
  hash?: string
  /** 命中保護清單，不可勾選 */
  protected?: boolean
  /** 預設是否勾選（表示目標這份可清理） */
  defaultChecked: boolean
  children?: SameNameNode[]
}

export interface SameNameCompareRequest {
  sourceRoot: string
  targetRoot: string
  includeHidden: boolean
  exclusions: string[]
}

export interface SameNameCompareResult {
  sourceRoot: string
  targetRoot: string
  nodes: SameNameNode[]
  /** 讀取失敗或權限不足而被跳過的路徑 */
  skipped: string[]
  protectedSkipped: number
  /** 節點過多時截斷 */
  truncated: boolean
}

export interface CompareMember {
  relativePath: string
  size: number
  hash: string
  physicalId: string
}

/** 資料夾內未納入比對、刪除時會受影響的項目 */
export interface IgnoredEntry {
  path: string
  size: number
  isDirectory: boolean
}

export interface CompareItem {
  path: string
  realPath: string
  physicalId: string
  name: string
  size: number
  mtime: number
  isDirectory: boolean
  /** 該項目屬於來源側或目標側 */
  side: 'source' | 'target'
  /** 從比對根目錄往下、不包含自己名稱的資料夾名稱序列 */
  relParents?: string[]
  members: CompareMember[]
  /** 受保護項目：參與比對但不入結果清單 */
  protected?: boolean
  /** 未納入比對但刪除時會一併移除的檔案數（資料夾） */
  ignoredFiles?: number
  /** 未納入比對但刪除時會一併移除的容量（資料夾） */
  ignoredBytes?: number
  /** 未納入比對的項目清單（用於保留／刪除／移動的判斷） */
  ignoredItems?: IgnoredEntry[]
}

export interface CompareGroup {
  id: string
  kind: 'file' | 'folder'
  hash: string
  size: number
  nameDiffers: boolean
  /** 分組依據：名稱／指紋／完整 SHA-256 */
  hashKind?: CompareHashKind
  /** 結果清單中的可清理項目 */
  items: CompareItem[]
  /** 僅供深度驗證的來源／受保護對照項目，不參與清理選擇 */
  referenceItems?: CompareItem[]
}

/** 使用者勾選後要求深度驗證的群組 */
export interface CompareVerifyTarget {
  id: string
  kind: 'file' | 'folder'
  paths: string[]
}

export interface CompareVerifyGroupResult {
  id: string
  /** 所有項目內容完全相同 */
  identical: boolean
  /** 驗證失敗或內容不同時的說明 */
  message?: string
}

export interface CompareProgress {
  jobId: string
  phase: ComparePhase
  currentPath: string
  processed: number
  total: number
  files: number
  folders: number
  cacheHits: number
}

export interface CompareResult {
  jobId: string
  sources: string[]
  /** 來源側根路徑（結果頁顯示用） */
  sourceRoots: string[]
  /** 目標側根路徑；空陣列表示來源內自我比對 */
  targetRoots: string[]
  excludedSources: string[]
  groups: CompareGroup[]
  skipped: SkippedItem[]
  /** 因保護清單而略過的項目數（檔案＋資料夾） */
  protectedSkipped: number
  /** 本次掃描中導致項目被排除的保護清單路徑 */
  protectedPaths?: string[]
  files: number
  folders: number
  cacheHits: number
  durationMs: number
}

export interface CompareErrorPayload {
  jobId: string
  message: string
}
