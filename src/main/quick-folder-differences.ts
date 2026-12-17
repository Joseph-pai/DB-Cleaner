import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type {
  OperationItemResult,
  QuickFolderAnalysisRequest,
  QuickFolderAnalysisResult,
  QuickFolderDifferenceAction,
  QuickFolderDifferenceEntry,
  QuickFolderDifferenceGroup,
  QuickFolderEntryKind,
  QuickFolderKeepEntry,
  QuickFolderSourceDifference
} from '../shared/types'
import { hashFile } from './compare-engine'
import { transferItem, uniqueDestination } from './file-operations'
import { isPathWithin, normalizePath } from './path-guard'

interface TreeRecord {
  kind: QuickFolderEntryKind
  size: number | null
  mtime: number
  hash?: string
  message?: string
}

interface StoredAnalysis {
  request: QuickFolderAnalysisRequest
  folderHashes: Record<string, string>
}

export interface QuickFolderMovePlanItem {
  source: string
  target: string
  sourcePath: string
}

export interface QuickFolderMovePlan {
  deletePaths: string[]
  movedSourcePaths: string[]
  moves: QuickFolderMovePlanItem[]
}

export interface QuickFolderMoveExecution {
  moved: OperationItemResult[]
  failures: OperationItemResult[]
}

const analyses = new Map<string, StoredAnalysis>()
const MAX_ANALYSES = 8

function recordHash(records: Map<string, TreeRecord>): string {
  const hash = createHash('sha256')
  for (const path of [...records.keys()].sort()) {
    const record = records.get(path)
    if (!record) continue
    hash.update(JSON.stringify([path, record.kind, record.size, record.mtime, record.hash, record.message]))
    hash.update('\n')
  }
  return hash.digest('hex')
}

/** 走訪完整資料夾樹；一律包含 hidden、空檔與空資料夾，symlink 只記錄本身、不跟隨。 */
export async function snapshotQuickFolder(root: string): Promise<{
  records: Map<string, TreeRecord>
  hash: string
}> {
  const records = new Map<string, TreeRecord>()
  const queue: Array<{ path: string; relativePath: string }> = []
  try {
    const info = await lstat(root)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      records.set('', { kind: 'other', size: null, mtime: info.mtimeMs, message: '根項目不是一般資料夾' })
    } else {
      records.set('', { kind: 'folder', size: null, mtime: info.mtimeMs })
      queue.push({ path: root, relativePath: '' })
    }
  } catch (error) {
    records.set('', { kind: 'other', size: null, mtime: 0, message: (error as Error).message })
  }

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) break
    let entries
    try {
      entries = await readdir(current.path, { withFileTypes: true })
    } catch (error) {
      const record = records.get(current.relativePath)
      if (record) record.message = (error as Error).message
      continue
    }

    for (const entry of entries) {
      const path = join(current.path, entry.name)
      const relativePath = current.relativePath ? `${current.relativePath}/${entry.name}` : entry.name
      try {
        const info = await lstat(path)
        if (info.isSymbolicLink()) {
          records.set(relativePath, { kind: 'symlink', size: null, mtime: info.mtimeMs })
        } else if (info.isDirectory()) {
          records.set(relativePath, { kind: 'folder', size: null, mtime: info.mtimeMs })
          queue.push({ path, relativePath })
        } else if (info.isFile()) {
          const record: TreeRecord = { kind: 'file', size: info.size, mtime: info.mtimeMs }
          records.set(relativePath, record)
          try {
            record.hash = await hashFile(path)
          } catch (error) {
            record.message = (error as Error).message
          }
        } else {
          records.set(relativePath, { kind: 'other', size: null, mtime: info.mtimeMs })
        }
      } catch (error) {
        records.set(relativePath, {
          kind: 'other',
          size: null,
          mtime: 0,
          message: (error as Error).message
        })
      }
    }
  }

  return { records, hash: recordHash(records) }
}

function compareSnapshots(
  sourcePath: string,
  source: Map<string, TreeRecord>,
  keep: Map<string, TreeRecord>
): QuickFolderSourceDifference {
  const differences: QuickFolderDifferenceEntry[] = []
  const keepOnly: QuickFolderKeepEntry[] = []
  const sourceRoot = source.get('')
  const keepRoot = keep.get('')
  if (
    !sourceRoot ||
    !keepRoot ||
    sourceRoot.kind !== 'folder' ||
    keepRoot.kind !== 'folder' ||
    sourceRoot.message ||
    keepRoot.message
  ) {
    differences.push({
      relativePath: '',
      kind: sourceRoot?.kind ?? 'other',
      reason: 'unknown',
      size: null,
      mtime: sourceRoot?.mtime ?? keepRoot?.mtime ?? null,
      message: sourceRoot?.message ?? keepRoot?.message ?? '無法確認資料夾內容'
    })
    return { sourcePath, differences, keepOnly }
  }

  const paths = [...new Set([...source.keys(), ...keep.keys()])].filter((path) => path !== '').sort()
  for (const relativePath of paths) {
    const sourceRecord = source.get(relativePath)
    const keepRecord = keep.get(relativePath)
    if (sourceRecord && !keepRecord) {
      differences.push({
        relativePath,
        kind: sourceRecord.kind,
        reason: sourceRecord.message || sourceRecord.kind === 'symlink' || sourceRecord.kind === 'other' ? 'unknown' : 'unique',
        size: sourceRecord.size,
        mtime: sourceRecord.mtime,
        message: sourceRecord.message
      })
      continue
    }
    if (!sourceRecord && keepRecord) {
      keepOnly.push({ relativePath, kind: keepRecord.kind, size: keepRecord.size })
      continue
    }
    if (!sourceRecord || !keepRecord) continue

    let reason: QuickFolderDifferenceEntry['reason'] | null = null
    if (sourceRecord.kind !== keepRecord.kind) reason = 'type'
    else if (sourceRecord.message || keepRecord.message) reason = 'unknown'
    else if (sourceRecord.kind === 'symlink' || sourceRecord.kind === 'other') reason = 'unknown'
    else if (sourceRecord.kind === 'file') {
      const contentSame = sourceRecord.size === keepRecord.size && sourceRecord.hash && sourceRecord.hash === keepRecord.hash
      if (contentSame) {
        if (sourceRecord.mtime > keepRecord.mtime + 1000) reason = 'newer'
        else if (sourceRecord.mtime + 1000 < keepRecord.mtime) reason = 'older'
      } else {
        reason = sourceRecord.hash && keepRecord.hash ? 'content' : 'unknown'
      }
    }

    if (reason) {
      differences.push({
        relativePath,
        kind: sourceRecord.kind,
        reason,
        size: sourceRecord.size,
        mtime: sourceRecord.mtime,
        message: sourceRecord.message ?? keepRecord.message
      })
    }
  }
  return { sourcePath, differences, keepOnly }
}

async function buildAnalysis(
  request: QuickFolderAnalysisRequest
): Promise<Omit<QuickFolderAnalysisResult, 'analysisId'>> {
  const groups: QuickFolderDifferenceGroup[] = []
  const folderHashes: Record<string, string> = {}
  for (const group of request.groups) {
    const keepSnapshot = await snapshotQuickFolder(group.keepPath)
    folderHashes[group.keepPath] = keepSnapshot.hash
    const sources: QuickFolderSourceDifference[] = []
    for (const sourcePath of group.sourcePaths) {
      const sourceSnapshot = await snapshotQuickFolder(sourcePath)
      folderHashes[sourcePath] = sourceSnapshot.hash
      const difference = compareSnapshots(sourcePath, sourceSnapshot.records, keepSnapshot.records)
      if (difference.differences.length > 0) sources.push(difference)
    }
    if (sources.length > 0) groups.push({ id: group.id, keepPath: group.keepPath, sources })
  }
  return { groups, folderHashes }
}

export async function analyzeQuickFolderDifferences(
  request: QuickFolderAnalysisRequest
): Promise<QuickFolderAnalysisResult> {
  const analysisId = randomUUID()
  const result = await buildAnalysis(request)
  analyses.set(analysisId, { request, folderHashes: result.folderHashes })
  while (analyses.size > MAX_ANALYSES) {
    const oldest = analyses.keys().next().value
    if (typeof oldest !== 'string') break
    analyses.delete(oldest)
  }
  return { analysisId, ...result }
}

/** 套用使用者決策前重新計算所有快照；任何變動都作廢本次分析，禁止沿用舊差異清單。 */
export async function verifyQuickFolderAnalysis(analysisId: string): Promise<{
  request: QuickFolderAnalysisRequest
  result: QuickFolderAnalysisResult
}> {
  const stored = analyses.get(analysisId)
  if (!stored) throw new Error('差異分析已過期，請重新分析')
  const result = await buildAnalysis(stored.request)
  const before = stored.folderHashes
  const after = result.folderHashes
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  if (paths.some((path) => before[path] !== after[path])) {
    analyses.delete(analysisId)
    throw new Error('資料夾在分析後已有變動，請重新分析')
  }
  return { request: stored.request, result: { analysisId, ...result } }
}

/** 只保留最上層差異，避免搬移父資料夾後又重複搬移其子項目。 */
export function quickFolderMoveRoots(entries: QuickFolderDifferenceEntry[]): string[] {
  const paths = [...new Set(entries.map((entry) => entry.relativePath))].sort(
    (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b)
  )
  const roots: string[] = []
  for (const path of paths) {
    if (roots.some((root) => root === '' || path === root || path.startsWith(`${root}/`))) continue
    roots.push(path)
  }
  return roots
}

function relativeDiskPath(root: string, relativePath: string): string {
  return relativePath ? join(root, ...relativePath.split('/')) : root
}

export function allQuickFolderPaths(request: QuickFolderAnalysisRequest): string[] {
  return [...new Set(request.groups.flatMap((group) => [group.keepPath, ...group.sourcePaths]))]
}

export async function planQuickFolderMoves(
  request: QuickFolderAnalysisRequest,
  analysis: QuickFolderAnalysisResult,
  actions: Record<string, QuickFolderDifferenceAction>,
  destination: string
): Promise<QuickFolderMovePlan> {
  const differenceSources = new Map(
    analysis.groups.flatMap((group) => group.sources.map((source) => [source.sourcePath, source] as const))
  )
  const needsDestination = request.groups.some((group) =>
    group.sourcePaths.some((path) => differenceSources.has(path) && actions[path] === 'move')
  )
  if (needsDestination) {
    if (!destination) throw new Error('請選擇差異搬移目的地')
    const info = await lstat(destination)
    if (!info.isDirectory()) throw new Error('差異搬移目的地必須是資料夾')
    if (allQuickFolderPaths(request).some((root) => isPathWithin(root, destination))) {
      throw new Error('差異搬移目的地不可位於保留或待清理資料夾內')
    }
  }

  const plan: QuickFolderMovePlan = { deletePaths: [], movedSourcePaths: [], moves: [] }
  const keepPaths = new Set(request.groups.map((group) => normalizePath(group.keepPath)))
  for (const group of request.groups) {
    for (const sourcePath of group.sourcePaths) {
      if (keepPaths.has(normalizePath(sourcePath))) throw new Error('保留資料夾不可列入差異清理')
      const difference = differenceSources.get(sourcePath)
      if (!difference) {
        plan.deletePaths.push(sourcePath)
        continue
      }
      const action = actions[sourcePath]
      if (action !== 'move' && action !== 'delete') throw new Error(`請選擇資料夾處理方式：${sourcePath}`)
      if (action === 'delete') {
        plan.deletePaths.push(sourcePath)
        continue
      }

      const roots = quickFolderMoveRoots(difference.differences)
      if (roots.includes('')) plan.movedSourcePaths.push(sourcePath)
      else plan.deletePaths.push(sourcePath)
      const suffix = createHash('sha256').update(sourcePath).digest('hex').slice(0, 10)
      const container = await uniqueDestination(join(destination, `${basename(sourcePath)}-${suffix}`), true)
      for (const relativePath of roots) {
        plan.moves.push({
          source: relativeDiskPath(sourcePath, relativePath),
          target: relativeDiskPath(container, relativePath),
          sourcePath
        })
      }
    }
  }
  return plan
}

/** 目的地一律使用 skip，任何同名或 I/O 問題都視為失敗，絕不覆蓋。 */
export async function executeQuickFolderMovePlan(
  plan: QuickFolderMovePlan
): Promise<QuickFolderMoveExecution> {
  const moved: OperationItemResult[] = []
  for (const item of plan.moves) {
    try {
      await mkdir(dirname(item.target), { recursive: true })
      let targetExists = true
      try {
        await lstat(item.target)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') targetExists = false
        else throw error
      }
      if (targetExists) {
        return {
          moved,
          failures: [
            {
              source: item.source,
              destination: item.target,
              status: 'failed',
              message: '目的地已有同名項目，未覆蓋'
            }
          ]
        }
      }
      await transferItem(item.source, item.target)
      moved.push({ source: item.source, destination: item.target, status: 'success' })
    } catch (error) {
      return {
        moved,
        failures: [
          { source: item.source, destination: item.target, status: 'failed', message: (error as Error).message }
        ]
      }
    }
  }
  return { moved, failures: [] }
}

export async function hashExistingQuickFolders(paths: string[]): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {}
  for (const path of [...new Set(paths)]) {
    try {
      const info = await lstat(path)
      if (!info.isDirectory() || info.isSymbolicLink()) continue
      hashes[path] = (await snapshotQuickFolder(path)).hash
    } catch {
      // 整個來源根資料夾可能已搬移；其他缺失項目會由删除 guard 阻擋
    }
  }
  return hashes
}
