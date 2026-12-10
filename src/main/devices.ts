import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, readdir, realpath, statfs } from 'node:fs/promises'
import type { DeviceInfo } from '../shared/types'

const execFileAsync = promisify(execFile)

const CACHE_TTL_MS = 8000
let cachedDevices: DeviceInfo[] = []
let cachedAt = 0

async function volumeStats(path: string): Promise<{ totalBytes: number | null; freeBytes: number | null }> {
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

async function listMacDevices(): Promise<DeviceInfo[]> {
  const devices: DeviceInfo[] = []
  const rootStats = await volumeStats('/')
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
      const stats = await volumeStats(path)
      devices.push({ id: path, name, path, kind: 'removable', removable: true, ...stats })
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
    const driveType = row?.DriveType ?? 3
    const kind = driveType === 2 ? 'removable' : driveType === 4 ? 'network' : 'local'
    const stats = await volumeStats(path)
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
  const stats = await volumeStats('/')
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
