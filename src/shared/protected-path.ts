const POSIX_CRITICAL_PATHS = ['/System', '/bin', '/sbin', '/usr', '/etc', '/var', '/Library', '/Applications']
const WINDOWS_CRITICAL_PATHS = ['C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)']

function normalize(target: string, platform: string): string {
  const trimmed = target.length > 1 ? target.replace(/[\\/]+$/, '') : target
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

function isSameOrWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(`${root}/`) || target.startsWith(`${root}\\`)
}

/** 目前平台的系統保護路徑清單 */
export function systemProtectedPaths(platform: string): string[] {
  return platform === 'win32' ? [...WINDOWS_CRITICAL_PATHS] : [...POSIX_CRITICAL_PATHS]
}

/** 與 main process 相同的系統保護判定，僅供介面顯示徽章使用 */
export function isProtectedPath(
  target: string,
  platform: string,
  deviceRoots: string[] = [],
  exempt: string[] = []
): boolean {
  const normalized = normalize(target, platform)
  // 使用者已手動解除的系統保護路徑（含其子項）
  if (exempt.some((item) => isSameOrWithin(normalize(item, platform), normalized))) return false
  if (normalized === '/' || /^[a-zA-Z]:$/.test(normalized)) return true
  if (deviceRoots.some((root) => normalize(root, platform) === normalized)) return true
  const criticalPaths = platform === 'win32' ? WINDOWS_CRITICAL_PATHS : POSIX_CRITICAL_PATHS
  return criticalPaths.some((critical) => isSameOrWithin(normalize(critical, platform), normalized))
}
