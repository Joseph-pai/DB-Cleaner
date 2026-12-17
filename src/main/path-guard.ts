import { realpathSync } from 'node:fs'
import { isAbsolute, parse, resolve, sep } from 'node:path'

/** 正規化路徑；Windows 下轉小寫以支援不区分大小写比对 */
export function normalizePath(target: string): string {
  let normalized = resolve(target)
  if (process.platform === 'win32') normalized = normalized.toLowerCase()
  if (normalized.length > 1 && normalized.endsWith(sep)) normalized = normalized.slice(0, -1)
  return normalized
}

/** 判斷 target 是否落在 root 之內（含 root 本身），避免 /foo 誤配 /foobar */
export function isPathWithin(root: string, target: string): boolean {
  const normalizedRoot = normalizePath(root)
  const normalizedTarget = normalizePath(target)
  if (normalizedTarget === normalizedRoot) return true
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep
  return normalizedTarget.startsWith(prefix)
}

export function assertAbsolutePath(target: unknown): asserts target is string {
  if (typeof target !== 'string' || target.length === 0) throw new Error('路徑不可為空')
  if (!isAbsolute(target)) throw new Error(`路徑必須是絕對路徑：${target}`)
}

const POSIX_CRITICAL_PATHS = ['/System', '/bin', '/sbin', '/usr', '/etc', '/var', '/Library', '/Applications']
const WINDOWS_CRITICAL_PATHS = ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)']

/** 系統關鍵目錄與磁碟根目錄永久禁止修改 */
export function isSystemProtectedPath(target: string, deviceRoots: string[] = []): boolean {
  let resolvedTarget = target
  try {
    resolvedTarget = realpathSync(target)
  } catch {
    // 路徑尚未存在時退回原始路徑比對
  }
  const normalized = normalizePath(resolvedTarget)
  if (normalized === parse(normalized).root) return true
  if (deviceRoots.some((root) => normalizePath(root) === normalized)) return true
  const criticalPaths = process.platform === 'win32' ? WINDOWS_CRITICAL_PATHS : POSIX_CRITICAL_PATHS
  return criticalPaths.some((critical) => isPathWithin(critical, normalized))
}

export function assertMutablePath(target: string, deviceRoots: string[] = []): void {
  if (isSystemProtectedPath(target, deviceRoots)) {
    throw new Error(`系統保護路徑不可修改：${target}`)
  }
}

/** 去除巢狀來源，避免移動或刪除父資料夾後重複處理子項目 */
export function removeNestedPaths(paths: string[]): string[] {
  const sorted = [...new Set(paths.map(normalizePath))].sort((a, b) => a.length - b.length)
  const roots: string[] = []
  for (const path of sorted) {
    if (!roots.some((root) => isPathWithin(root, path))) roots.push(path)
  }
  return roots
}
