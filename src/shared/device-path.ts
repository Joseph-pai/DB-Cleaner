import type { DeviceInfo } from './types'

/** 依路徑長度找出最符合的裝置（外接磁碟優先於本機根目錄） */
export function findDeviceForPath(devices: DeviceInfo[], path: string): DeviceInfo | undefined {
  return devices
    .filter((device) => {
      const root = device.path
      const prefix = root.endsWith('/') || root.endsWith('\\') ? root : `${root}/`
      return path === root || path.startsWith(prefix) || path.startsWith(`${root}\\`)
    })
    .sort((a, b) => b.path.length - a.path.length)[0]
}

export function isExternalPath(devices: DeviceInfo[], path: string): boolean {
  const device = findDeviceForPath(devices, path)
  return Boolean(device && (device.removable || device.kind !== 'local'))
}
