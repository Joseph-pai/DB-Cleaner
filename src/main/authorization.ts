import { realpath } from 'node:fs/promises'
import { listDevices } from './devices'
import { assertAbsolutePath, assertMutablePath, isPathWithin } from './path-guard'

export async function ensureAuthorized(target: string): Promise<string> {
  assertAbsolutePath(target)
  const devices = await listDevices()
  if (devices.length === 0) throw new Error('無法取得任何儲存裝置')

  let resolvedTarget = target
  try {
    resolvedTarget = await realpath(target)
  } catch {
    // 目標不存在時保留原始路徑，交由後續 fs 操作回報錯誤
  }

  for (const device of devices) {
    let resolvedRoot = device.path
    try {
      resolvedRoot = await realpath(device.path)
    } catch {
      continue
    }
    if (isPathWithin(resolvedRoot, resolvedTarget)) return resolvedTarget
  }
  throw new Error(`未授權的路徑：${target}`)
}

export async function ensureMutable(target: string): Promise<string> {
  const resolved = await ensureAuthorized(target)
  const devices = await listDevices()
  assertMutablePath(resolved, devices.map((device) => device.path))
  return resolved
}
