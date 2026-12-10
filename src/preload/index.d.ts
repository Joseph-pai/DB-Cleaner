import type {
  DeviceInfo,
  ReadDirResult,
  ScanErrorPayload,
  ScanProgress,
  ScanRequest,
  ScanResult
} from '../shared/types'

export interface DbCleanerApi {
  appInfo: () => Promise<{ platform: string; version: string; homeDir: string }>
  listDevices: () => Promise<DeviceInfo[]>
  readDir: (target: string) => Promise<ReadDirResult>
  startScan: (request: ScanRequest) => Promise<string>
  cancelScan: (jobId: string) => Promise<boolean>
  onScanProgress: (callback: (progress: ScanProgress) => void) => () => void
  onScanDone: (callback: (result: ScanResult) => void) => () => void
  onScanCancelled: (callback: (jobId: string) => void) => () => void
  onScanError: (callback: (payload: ScanErrorPayload) => void) => () => void
}

declare global {
  interface Window {
    api: DbCleanerApi
  }
}

export {}
