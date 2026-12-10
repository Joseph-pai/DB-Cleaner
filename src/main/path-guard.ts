import { isAbsolute, resolve, sep } from 'node:path'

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
