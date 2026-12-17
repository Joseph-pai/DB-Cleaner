import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, readdir, realpath, statfs } from 'node:fs/promises'
import type { DeviceInfo } from '../shared/types'

const execFileAsync = promisify(execFile)

const CACHE_TTL_MS = 8000
let cachedDevices: DeviceInfo[] = []
let cachedAt = 0

interface VolumeInfo {
  totalBytes: number | null
  freeBytes: number | null
}

async function volumeInfo(path: string): Promise<VolumeInfo> {
  try {
    const stats = await statfs(path)
    return {
      totalBytes: stats.bsize * stats.blocks,
      freeBytes: stats.bsize * stats.bavail
    }
  } catch {
    return { totalBytes: null, freeBytes: null }
  }
}

/** 唯讀卷與安裝映像無法清理，不列入裝置清單 */
export function shouldSkipVolume(input: { readOnly: boolean; diskImage: boolean }): boolean {
  return input.readOnly || input.diskImage
}

/** 由 diskutil 判斷掛載卷是否唯讀、為磁碟映像（DMG／ISO）或內接磁碟 */
async function volumeTraits(path: string): Promise<{ readOnly: boolean; diskImage: boolean; internal: boolean }> {
  try {
    const { stdout } = await execFileAsync('diskutil', ['info', path], { timeout: 3000 })
    const internal = /Device Location:\s+Internal/i.test(stdout) && !/Removable Media:\s+(Yes|Removable)/i.test(stdout)
    return {
      readOnly: /Read-Only Volume:\s+Yes/i.test(stdout),
      diskImage: /Disk Image/i.test(stdout),
      internal
    }
  } catch {
    return { readOnly: false, diskImage: false, internal: false }
  }
}

async function listMacDevices(): Promise<DeviceInfo[]> {
  const devices: DeviceInfo[] = []
  const rootStats = await volumeInfo('/')
  devices.push({ id: '/', name: '本機磁碟', path: '/', kind: 'local', removable: false, ...rootStats })

  try {
    const names = await readdir('/Volumes')
    for (const name of names.sort((a, b) => a.localeCompare(b))) {
      if (name.startsWith('.')) continue
      const path = join('/Volumes', name)
      try {
        await access(path)
        // /Volumes 內的開機磁碟常為指向 / 的連結，避免重複顯示
        if ((await realpath(path)) === '/') continue
      } catch {
        continue // 已拔除的掛載點殘留
      }
      const traits = await volumeTraits(path)
      // 掛載的 DMG／唯讀安裝映像不列入，避免誤認為可清理的外接硬碟
      if (shouldSkipVolume(traits)) continue
      const stats = await volumeInfo(path)
      const isLocal = traits.internal
      devices.push({
        id: path,
        name,
        path,
        kind: isLocal ? 'local' : 'removable',
        removable: !isLocal,
        readOnly: traits.readOnly,
        ...stats
      })
    }
  } catch {
    // /Volumes 無法讀取時僅顯示本機磁碟
  }
  return devices
}

interface WindowsDiskRow {
  DeviceID?: string
  VolumeName?: string
  DriveType?: number
}

async function readWindowsDisks(): Promise<Map<string, WindowsDiskRow>> {
  const disks = new Map<string, WindowsDiskRow>()
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType | ConvertTo-Json -Compress'
      ],
      { windowsHide: true, timeout: 5000 }
    )
    const parsed = JSON.parse(stdout)
    const rows: WindowsDiskRow[] = Array.isArray(parsed) ? parsed : [parsed]
    for (const row of rows) {
      if (row.DeviceID) disks.set(row.DeviceID.toUpperCase(), row)
    }
  } catch {
    // PowerShell 不可用時退回逐個磁碟機探測
  }
  return disks
}

async function listWindowsDevices(): Promise<DeviceInfo[]> {
  const disks = await readWindowsDisks()
  const devices: DeviceInfo[] = []
  for (let code = 65; code <= 90; code += 1) {
    const letter = `${String.fromCharCode(code)}:`
    const row = disks.get(letter)
    // DriveType: 2=可移除, 3=本機磁碟, 4=網路磁碟
    if (row && row.DriveType !== undefined && ![2, 3, 4].includes(row.DriveType)) continue
    const path = `${letter}\\`
    try {
      await access(path)
    } catch {
      continue
    }
    const stats = await volumeInfo(path)
    const driveType = row?.DriveType ?? 3
    const kind = driveType === 2 ? 'removable' : driveType === 4 ? 'network' : 'local'
    devices.push({
      id: letter,
      name: row?.VolumeName ? `${row.VolumeName} (${letter})` : letter,
      path,
      kind,
      removable: driveType === 2,
      ...stats
    })
  }
  return devices
}

async function listLinuxDevices(): Promise<DeviceInfo[]> {
  const stats = await volumeInfo('/')
  return [{ id: '/', name: '根目錄', path: '/', kind: 'local', removable: false, ...stats }]
}

export async function listDevices(force = false): Promise<DeviceInfo[]> {
  const now = Date.now()
  if (!force && cachedDevices.length > 0 && now - cachedAt < CACHE_TTL_MS) return cachedDevices

  let devices: DeviceInfo[]
  if (process.platform === 'darwin') devices = await listMacDevices()
  else if (process.platform === 'win32') devices = await listWindowsDevices()
  else devices = await listLinuxDevices()

  cachedDevices = devices
  cachedAt = now
  return devices
}

export function getCachedDevices(): DeviceInfo[] {
  return cachedDevices
}
