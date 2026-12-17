import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { cp, lstat, mkdir, opendir, rename, rm, statfs } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { ConflictPolicy, OperationItemResult } from '../shared/types'
import { isPathWithin, normalizePath, removeNestedPaths } from './path-guard'

export async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target)
    return true
  } catch {
    return false
  }
}

export function validateFolderName(name: string): string {
  const normalized = name.trim()
  if (!normalized || normalized === '.' || normalized === '..') throw new Error('資料夾名稱不可為空或特殊路徑')
  if (/[/\\\0]/.test(normalized)) throw new Error('資料夾名稱不可包含路徑分隔符')
  return normalized
}

export async function createFolder(parent: string, name: string): Promise<string> {
  const target = join(parent, validateFolderName(name))
  await mkdir(target)
  return target
}

export async function uniqueDestination(target: string, isDirectory: boolean): Promise<string> {
  if (!(await pathExists(target))) return target
  const extension = isDirectory ? '' : extname(target)
  const stem = extension ? target.slice(0, -extension.length) : target
  for (let index = 1; index < 10000; index += 1) {
    const candidate = `${stem} (${index})${extension}`
    if (!(await pathExists(candidate))) return candidate
  }
  throw new Error(`無法產生可用檔名：${target}`)
}

export interface TreeStats {
  files: number
  bytes: number
}

/**
 * 計算資料夾容量。以有界併發走訪，單一項目讀取失敗（無權限、已消失）只略過，
 * 不讓整個計算失敗；避免 node_modules 這類大型資料夾卡住介面。
 */
export async function measureTree(target: string): Promise<TreeStats> {
  const info = await lstat(target).catch(() => null)
  if (!info) return { files: 0, bytes: 0 }
  if (!info.isDirectory()) return { files: 1, bytes: info.isFile() ? info.size : 0 }

  let files = 0
  let bytes = 0
  let queue = [target]
  while (queue.length > 0) {
    const batch = queue.splice(0, 32)
    const results = await Promise.all(
      batch.map(async (directory) => {
        const partial: TreeStats & { subdirectories: string[] } = { files: 0, bytes: 0, subdirectories: [] }
        let handle
        try {
          handle = await opendir(directory)
        } catch {
          return partial
        }
        try {
          for await (const entry of handle) {
            if (entry.isSymbolicLink()) continue
            const child = join(directory, entry.name)
            if (entry.isDirectory()) {
              partial.subdirectories.push(child)
            } else if (entry.isFile()) {
              try {
                const childInfo = await lstat(child)
                partial.files += 1
                partial.bytes += childInfo.size
              } catch {
                // 單一檔案讀取失敗不影響整體容量
              }
            }
          }
        } finally {
          await handle.close().catch(() => undefined)
        }
        return partial
      })
    )
    for (const result of results) {
      files += result.files
      bytes += result.bytes
      if (result.subdirectories.length > 0) queue = queue.concat(result.subdirectories)
    }
  }
  return { files, bytes }
}

async function fileSha256(target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(target)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

async function verifyCopy(source: string, destination: string): Promise<void> {
  const [sourceStats, destinationStats] = await Promise.all([measureTree(source), measureTree(destination)])
  if (sourceStats.files !== destinationStats.files || sourceStats.bytes !== destinationStats.bytes) {
    throw new Error('複製驗證失敗：檔案數量或容量不一致')
  }
  const sourceInfo = await lstat(source)
  if (sourceInfo.isFile()) {
    const [srcHash, dstHash] = await Promise.all([fileSha256(source), fileSha256(destination)])
    if (srcHash !== dstHash) {
      throw new Error('複製驗證失敗：檔案內容雜湊不一致')
    }
  }
}

/** 同磁碟直接 rename；跨磁碟先檢查空間、複製驗證，成功後才刪除來源 */
export async function transferItem(source: string, destination: string): Promise<void> {
  const [sourceInfo, destinationParentInfo] = await Promise.all([lstat(source), lstat(dirname(destination))])
  if (sourceInfo.dev === destinationParentInfo.dev) {
    await rename(source, destination)
    return
  }

  const sourceStats = await measureTree(source)
  const volume = await statfs(dirname(destination))
  const freeBytes = volume.bsize * volume.bavail
  if (freeBytes < sourceStats.bytes) {
    throw new Error(`目的地空間不足，需要 ${sourceStats.bytes} bytes，可用 ${freeBytes} bytes`)
  }

  let copied = false
  try {
    await cp(source, destination, {
      recursive: true,
      force: false,
      errorOnExist: true,
      preserveTimestamps: true
    })
    copied = true
    await verifyCopy(source, destination)
    await rm(source, { recursive: true, force: false })
  } catch (error) {
    if (copied) await rm(destination, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

export interface MoveOptions {
  /** 覆蓋同名項目時先備份目的地（隔離區或系統垃圾桶），回傳備份位置；未提供則禁止覆蓋 */
  backupOverwrite?: (target: string) => Promise<string | null>
}

export async function moveItems(
  sources: string[],
  destination: string,
  conflict: ConflictPolicy,
  options: MoveOptions = {}
): Promise<OperationItemResult[]> {
  const results: OperationItemResult[] = []
  const destinationInfo = await lstat(destination)
  if (!destinationInfo.isDirectory()) throw new Error('移動目的地必須是資料夾')

  for (const source of removeNestedPaths(sources)) {
    let target = join(destination, basename(source))
    try {
      if (isPathWithin(source, destination)) throw new Error('目的地不可位於來源項目內')
      if (normalizePath(source) === normalizePath(target)) {
        results.push({ source, destination: target, status: 'skipped', message: '來源與目標相同' })
        continue
      }

      const sourceInfo = await lstat(source)
      if (await pathExists(target)) {
        if (conflict === 'skip') {
          results.push({ source, destination: target, status: 'skipped', message: '目的地已有同名項目' })
          continue
        }
        if (conflict === 'rename') {
          target = await uniqueDestination(target, sourceInfo.isDirectory())
        } else {
          if (!options.backupOverwrite) throw new Error('覆蓋同名項目需要備份機制')
          const backupPath = await options.backupOverwrite(target)
          if (!backupPath) throw new Error('無法備份目的地項目，已取消覆蓋')
        }
      }

      await transferItem(source, target)
      results.push({ source, destination: target, status: 'success' })
    } catch (error) {
      results.push({ source, destination: target, status: 'failed', message: (error as Error).message })
    }
  }
  return results
}

export async function renameItem(source: string, newName: string): Promise<string> {
  const destination = join(dirname(source), validateFolderName(newName))
  if (normalizePath(destination) === normalizePath(source)) return source
  if (await pathExists(destination)) throw new Error('同目錄已有相同名稱')
  await rename(source, destination)
  return destination
}

export async function copyItems(
  sources: string[],
  destination: string,
  conflict: ConflictPolicy,
  options: MoveOptions = {}
): Promise<OperationItemResult[]> {
  const results: OperationItemResult[] = []
  const destinationInfo = await lstat(destination)
  if (!destinationInfo.isDirectory()) throw new Error('複製目的地必須是資料夾')

  for (const source of removeNestedPaths(sources)) {
    let target = join(destination, basename(source))
    try {
      if (isPathWithin(source, destination)) throw new Error('目的地不可位於來源項目內')
      if (await pathExists(target)) {
        if (conflict === 'skip') {
          results.push({ source, destination: target, status: 'skipped', message: '目的地已有同名項目' })
          continue
        }
        if (conflict === 'rename') {
          target = await uniqueDestination(target, (await lstat(source)).isDirectory())
        } else {
          if (!options.backupOverwrite) throw new Error('覆蓋同名項目需要備份機制')
          const backupPath = await options.backupOverwrite(target)
          if (!backupPath) throw new Error('無法備份目的地項目，已取消覆蓋')
        }
      }

      let copied = false
      try {
        await cp(source, target, {
          recursive: true,
          force: false,
          errorOnExist: true,
          preserveTimestamps: true
        })
        copied = true
        await verifyCopy(source, target)
      } catch (error) {
        if (copied) await rm(target, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      results.push({ source, destination: target, status: 'success' })
    } catch (error) {
      results.push({ source, destination: target, status: 'failed', message: (error as Error).message })
    }
  }
  return results
}

export async function quarantineItem(
  source: string,
  quarantineRoot: string,
  batchId: string,
  index: number
): Promise<string> {
  const destination = join(quarantineRoot, batchId, `${String(index).padStart(3, '0')}-${basename(source)}`)
  await mkdir(dirname(destination), { recursive: true })
  await transferItem(source, destination)
  return destination
}

export async function restoreQuarantined(quarantinePath: string, originalPath: string): Promise<string> {
  const info = await lstat(quarantinePath)
  await mkdir(dirname(originalPath), { recursive: true })
  const destination = await uniqueDestination(originalPath, info.isDirectory())
  await transferItem(quarantinePath, destination)
  return destination
}

export async function deletePermanently(target: string): Promise<void> {
  await rm(target, { recursive: true, force: false })
}
