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
}

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number | null
  mtime: number
  ext: string
}

export type SkipReason = 'permission' | 'missing' | 'offline' | 'excluded' | 'error'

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
export type OperationAction = 'create-folder' | 'move' | 'quarantine' | 'trash' | 'permanent-delete' | 'restore'
export type OperationStatus = 'success' | 'failed' | 'skipped' | 'requires-permanent'

export interface OperationItemResult {
  source: string
  destination?: string
  status: OperationStatus
  message?: string
}

export interface OperationBatchResult {
  batchId: string
  action: 'create-folder' | 'move' | 'delete' | 'restore'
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
}

export interface MoveRequest {
  sources: string[]
  destination: string
  conflict: ConflictPolicy
  overwriteConfirmed?: boolean
}

export interface DeleteRequest {
  paths: string[]
  permanentConfirmed: boolean
}
