import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { SameNameCompareRequest, SameNameCompareResult, SameNameNode, SameNameStatus } from '../shared/types'
import { isExcluded } from '../shared/exclusions'
import { protectedRootOf } from '../shared/protection'
import { hashFile } from './compare-engine'

/** 節點上限，避免超大外接碟一次渲染過多項目 */
const MAX_NODES = 20000
const MAX_DEPTH = 64
const MTIME_TOLERANCE_MS = 1000

interface Counts {
  files: number
  bytes: number
}

interface Context {
  includeHidden: boolean
  exclusions: string[]
  protectedPaths: string[]
  skipped: Set<string>
  protectedSkipped: number
  count: number
  truncated: boolean
}

function skipName(name: string, context: Context): boolean {
  if (!context.includeHidden && name.startsWith('.')) return true
  return isExcluded(name, context.exclusions)
}

/** 遞迴統計資料夾內的檔案數與總大小；只計入可見且未被排除的一般檔案 */
async function measure(dir: string, context: Context): Promise<Counts> {
  let files = 0
  let bytes = 0
  const queue: string[] = [dir]
  while (queue.length > 0) {
    const current = queue.pop()
    if (!current) break
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      context.skipped.add(current)
      continue
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || skipName(entry.name, context)) continue
      const child = join(current, entry.name)
      if (entry.isDirectory()) {
        queue.push(child)
        continue
      }
      if (!entry.isFile()) continue
      try {
        const info = await lstat(child)
        files += 1
        bytes += info.size
      } catch {
        context.skipped.add(child)
      }
    }
  }
  return { files, bytes }
}

function folderStatus(children: SameNameNode[], sourceFiles: number, targetFiles: number): SameNameStatus {
  if (children.some((child) => child.status === 'newer')) return 'newer'
  if (children.some((child) => child.status === 'onlyTarget')) return 'different'
  if (children.some((child) => child.status === 'different' || child.status === 'unreadable' || child.status === 'protected')) {
    return 'different'
  }
  if (sourceFiles > targetFiles) return 'older'
  if (children.length === 0) return 'identical'
  if (children.every((child) => child.status === 'identical')) return 'identical'
  if (children.every((child) => child.status === 'identical' || child.status === 'older')) return 'older'
  return 'different'
}

interface FileComparison {
  status: SameNameStatus
  hash?: string
}

async function compareFiles(sourcePath: string, targetPath: string): Promise<FileComparison> {
  const [sourceInfo, targetInfo] = await Promise.all([lstat(sourcePath), lstat(targetPath)])
  if (sourceInfo.size !== targetInfo.size) return { status: 'different' }
  try {
    // 大小相同仍可能是不同內容，必須以 SHA-256 確認後才能標示「相同」
    const [sourceHash, targetHash] = await Promise.all([hashFile(sourcePath), hashFile(targetPath)])
    if (sourceHash !== targetHash) return { status: 'different' }
    const delta = sourceInfo.mtimeMs - targetInfo.mtimeMs
    if (Math.abs(delta) <= MTIME_TOLERANCE_MS) return { status: 'identical', hash: targetHash }
    return { status: delta > MTIME_TOLERANCE_MS ? 'older' : 'newer', hash: targetHash }
  } catch {
    return { status: 'unreadable' }
  }
}

interface DirResult {
  nodes: SameNameNode[]
  source: Counts
  target: Counts
}

async function compareDir(sourceDir: string, targetDir: string, depth: number, context: Context): Promise<DirResult> {
  const empty: DirResult = { nodes: [], source: { files: 0, bytes: 0 }, target: { files: 0, bytes: 0 } }
  let sourceEntries
  let targetEntries
  try {
    sourceEntries = await readdir(sourceDir, { withFileTypes: true })
  } catch {
    context.skipped.add(sourceDir)
    return empty
  }
  try {
    targetEntries = await readdir(targetDir, { withFileTypes: true })
  } catch {
    context.skipped.add(targetDir)
    return empty
  }

  const sourceMap = new Map<string, (typeof sourceEntries)[number]>()
  for (const entry of sourceEntries) {
    if (entry.isSymbolicLink() || skipName(entry.name, context)) continue
    if (!entry.isDirectory() && !entry.isFile()) continue
    sourceMap.set(entry.name, entry)
  }
  const targetNames = new Set<string>()
  for (const entry of targetEntries) {
    if (entry.isSymbolicLink() || skipName(entry.name, context)) continue
    if (!entry.isDirectory() && !entry.isFile()) continue
    targetNames.add(entry.name)
  }

  const result: DirResult = { nodes: [], source: { files: 0, bytes: 0 }, target: { files: 0, bytes: 0 } }

  // 來源獨有的項目不列入結果，但仍計入來源檔案數，才能標示「目標檔案較少」
  for (const [name, entry] of sourceMap) {
    if (targetNames.has(name)) continue
    const path = join(sourceDir, name)
    if (entry.isDirectory()) {
      const counts = await measure(path, context)
      result.source.files += counts.files
      result.source.bytes += counts.bytes
    } else {
      try {
        const info = await lstat(path)
        result.source.files += 1
        result.source.bytes += info.size
      } catch {
        context.skipped.add(path)
      }
    }
  }

  const ordered = targetEntries
    .filter((entry) => !entry.isSymbolicLink() && !skipName(entry.name, context) && (entry.isDirectory() || entry.isFile()))
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))

  for (const entry of ordered) {
    if (context.count >= MAX_NODES) {
      context.truncated = true
      break
    }
    const targetPath = join(targetDir, entry.name)
    const sourceEntry = sourceMap.get(entry.name)
    const protectedRoot = protectedRootOf(targetPath, context.protectedPaths)

    let info
    try {
      info = await lstat(targetPath)
    } catch {
      context.skipped.add(targetPath)
      continue
    }
    if (info.isSymbolicLink()) continue

    if (!sourceEntry) {
      if (info.isDirectory()) {
        const counts = await measure(targetPath, context)
        result.target.files += counts.files
        result.target.bytes += counts.bytes
        context.count += 1
        result.nodes.push({
          path: targetPath,
          name: entry.name,
          kind: 'folder',
          status: protectedRoot ? 'protected' : 'onlyTarget',
          size: null,
          mtime: info.mtimeMs,
          sourceFiles: 0,
          targetFiles: counts.files,
          sourceBytes: 0,
          targetBytes: counts.bytes,
          protected: protectedRoot !== null,
          defaultChecked: false
        })
        if (protectedRoot) context.protectedSkipped += 1
        continue
      }
      context.count += 1
      result.target.files += 1
      result.target.bytes += info.size
      result.nodes.push({
        path: targetPath,
        name: entry.name,
        kind: 'file',
        status: protectedRoot ? 'protected' : 'onlyTarget',
        size: info.size,
        mtime: info.mtimeMs,
        protected: protectedRoot !== null,
        defaultChecked: false
      })
      if (protectedRoot) context.protectedSkipped += 1
      continue
    }

    const sourcePath = join(sourceDir, entry.name)

    if (info.isDirectory() && sourceEntry.isDirectory()) {
      if (protectedRoot) {
        context.protectedSkipped += 1
        context.count += 1
        result.nodes.push({
          path: targetPath,
          name: entry.name,
          kind: 'folder',
          status: 'protected',
          size: null,
          mtime: info.mtimeMs,
          protected: true,
          defaultChecked: false
        })
        continue
      }
      const nested = depth >= MAX_DEPTH ? { nodes: [], source: { files: 0, bytes: 0 }, target: { files: 0, bytes: 0 } } : await compareDir(sourcePath, targetPath, depth + 1, context)
      result.source.files += nested.source.files
      result.source.bytes += nested.source.bytes
      result.target.files += nested.target.files
      result.target.bytes += nested.target.bytes
      const status = folderStatus(nested.nodes, nested.source.files, nested.target.files)
      context.count += 1
      result.nodes.push({
        path: targetPath,
        name: entry.name,
        kind: 'folder',
        status,
        size: null,
        mtime: info.mtimeMs,
        sourceFiles: nested.source.files,
        targetFiles: nested.target.files,
        sourceBytes: nested.source.bytes,
        targetBytes: nested.target.bytes,
        defaultChecked: status === 'identical' || status === 'older',
        children: nested.nodes
      })
      continue
    }

    if (info.isFile() && sourceEntry.isFile()) {
      result.source.files += 1
      result.target.files += 1
      try {
        const sourceInfo = await lstat(sourcePath)
        result.source.bytes += sourceInfo.size
      } catch {
        context.skipped.add(sourcePath)
      }
      result.target.bytes += info.size
      if (protectedRoot) {
        context.protectedSkipped += 1
        context.count += 1
        result.nodes.push({
          path: targetPath,
          name: entry.name,
          kind: 'file',
          status: 'protected',
          size: info.size,
          mtime: info.mtimeMs,
          protected: true,
          defaultChecked: false
        })
        continue
      }
      const comparison = await compareFiles(sourcePath, targetPath)
      context.count += 1
      result.nodes.push({
        path: targetPath,
        name: entry.name,
        kind: 'file',
        status: comparison.status,
        size: info.size,
        mtime: info.mtimeMs,
        sourcePath,
        hash: comparison.hash,
        defaultChecked: comparison.status === 'identical' || comparison.status === 'older'
      })
      continue
    }

    // 同名的類型不同（一邊檔案、一邊資料夾）
    context.count += 1
    result.nodes.push({
      path: targetPath,
      name: entry.name,
      kind: info.isDirectory() ? 'folder' : 'file',
      status: 'different',
      size: info.isDirectory() ? null : info.size,
      mtime: info.mtimeMs,
      defaultChecked: false
    })
  }

  return result
}

/** 同名資料夾比對：只回傳目標側的同名項目，並標示與來源的差異狀態 */
export async function compareSameName(
  request: SameNameCompareRequest,
  options: { protectedPaths?: string[] } = {}
): Promise<SameNameCompareResult> {
  const context: Context = {
    includeHidden: request.includeHidden,
    exclusions: request.exclusions ?? [],
    protectedPaths: options.protectedPaths ?? [],
    skipped: new Set(),
    protectedSkipped: 0,
    count: 0,
    truncated: false
  }
  const result = await compareDir(request.sourceRoot, request.targetRoot, 0, context)
  return {
    sourceRoot: request.sourceRoot,
    targetRoot: request.targetRoot,
    nodes: result.nodes,
    skipped: [...context.skipped],
    protectedSkipped: context.protectedSkipped,
    truncated: context.truncated
  }
}
