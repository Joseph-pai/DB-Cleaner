import { contextBridge, ipcRenderer } from 'electron'
import type {
  DeviceInfo,
  ReadDirResult,
  ScanErrorPayload,
  ScanProgress,
  ScanRequest,
  ScanResult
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
  listDevices: () => ipcRenderer.invoke('devices:list') as Promise<DeviceInfo[]>,
  readDir: (target: string) => ipcRenderer.invoke('fs:read-dir', target) as Promise<ReadDirResult>,
  startScan: (request: ScanRequest) => ipcRenderer.invoke('scan:start', request) as Promise<string>,
  cancelScan: (jobId: string) => ipcRenderer.invoke('scan:cancel', jobId) as Promise<boolean>,
  onScanProgress: (callback: (progress: ScanProgress) => void) => subscribe('scan:progress', callback),
  onScanDone: (callback: (result: ScanResult) => void) => subscribe('scan:done', callback),
  onScanCancelled: (callback: (jobId: string) => void) => subscribe('scan:cancelled', callback),
  onScanError: (callback: (payload: ScanErrorPayload) => void) => subscribe('scan:error', callback)
}

contextBridge.exposeInMainWorld('api', api)

export type DbCleanerApi = typeof api
