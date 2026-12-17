import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import type {
  CompareContentMode,
  CompareGroup,
  CompareHashKind,
  CompareItem,
  CompareMember,
  ComparePhase,
  CompareRequest,
  CompareResult,
  CompareVerifyGroupResult,
  CompareVerifyTarget,
  IgnoredEntry,
  SkipReason,
  SkippedItem
} from '../shared/types'
import { DEFAULT_EXCLUSIONS, isExcluded } from '../shared/exclusions'
import { protectedRootOf } from '../shared/protection'
import { isSameOrWithin } from '../shared/compare-selection'
import { isPathWithin, normalizePath, removeNestedPaths } from './path-guard'

const QUICK_BYTES = 64 * 1024
const DEFAULT_CONCURRENCY = 4

export class CompareCancelledError extends Error {
  constructor() {
    super('COMPARE_CANCELLED')
    this.name = 'CompareCancelledError'
  }
}

interface Candidate {
  path: string
  realPath: string
  physicalId: string
  name: string
  size: number
  mtime: number
  ino: number
  /** 該項目屬於來源側或目標側 */
  side: 'source' | 'target'
  /** 從比對根目錄往下、不包含自己名稱的資料夾名稱序列 */
  relParents: string[]
  /** 同一實體項目的重複出現（硬連結或多重來源） */
  duplicate?: boolean
  /** 使用者設定為保護：參與比對，但不列入結果清單 */
  protected?: boolean
  /** realPath 是否已解析 */
  resolved?: boolean
}

interface FolderCandidate extends Candidate {
  isDirectory: true
}

interface CacheEntry {
  size: number
  mtime: number
  ino?: number
  quick?: string
  full?: string
}

export interface CompareOptions extends Partial<Omit<CompareRequest, 'sources'>> {
  cachePath?: string
  /** 雜湊工作的併發上限，預設 4 */
  concurrency?: number
  shouldCancel?: () => boolean
  onProgress?: (progress: {
    phase: ComparePhase
    currentPath: string
    processed: number
    total: number
    files: number
    folders: number
    cacheHits: number
  }) => void
}

function classifyError(error: unknown): SkipReason {
  if (error instanceof ReadTimeoutError) return 'timeout'
  const code = (error as NodeJS.ErrnoException)?.code
  if (code === 'EACCES' || code === 'EPERM') return 'permission'
  if (code === 'ENOENT') return 'missing'
  if (code === 'ENODEV' || code === 'EIO' || code === 'ENXIO') return 'offline'
  return 'error'
}

function physicalId(info: { dev: number; ino: number }, resolved: string): string {
  return info.ino ? `${info.dev}:${info.ino}` : `path:${resolved}`
}

/** 以有限併發執行工作，任一工作失敗時停止派發並抛出該錯誤 */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  let failure: unknown = null
  const run = async (): Promise<void> => {
    while (failure === null) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      try {
        results[index] = await worker(items[index])
      } catch (error) {
        failure = error
        return
      }
    }
  }
  const size = Math.max(1, Math.min(limit, items.length))
  await Promise.all(Array.from({ length: size }, run))
  if (failure !== null) throw failure
  return results
}

async function loadCache(path?: string): Promise<Record<string, CacheEntry>> {
  if (!path) return {}
  try {
    return JSON.parse(await readFile(path, 'utf8')) as Record<string, CacheEntry>
  } catch {
    return {}
  }
}

async function saveCache(path: string | undefined, cache: Record<string, CacheEntry>): Promise<void> {
  if (!path) return
  try {
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.tmp`
    await writeFile(temporary, JSON.stringify(cache), 'utf8')
    await rename(temporary, path)
  } catch {
    // 快取失敗不影響比對結果
  }
}

async function quickFingerprint(candidate: Candidate, shouldCancel?: () => boolean): Promise<string> {
  if (shouldCancel?.()) throw new CompareCancelledError()
  const handle = await open(candidate.realPath, 'r')
  try {
    const hash = createHash('sha256').update(String(candidate.size))
    const length = Math.min(QUICK_BYTES, candidate.size)
    const first = Buffer.alloc(length)
    await handle.read(first, 0, length, 0)
    hash.update(first)
    if (candidate.size > QUICK_BYTES) {
      const tailLength = Math.min(QUICK_BYTES, candidate.size)
      const last = Buffer.alloc(tailLength)
      await handle.read(last, 0, tailLength, candidate.size - tailLength)
      hash.update(last)
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

/** 讀取閒置逾時：超過此時間沒有任何資料區塊進來即視為讀取卡住 */
const READ_IDLE_TIMEOUT_MS = 30_000

export class ReadTimeoutError extends Error {
  constructor(target: string, timeoutMs: number) {
    super(`讀取逾時（${Math.round(timeoutMs / 1000)} 秒未收到資料）：${target}`)
    this.name = 'ReadTimeoutError'
  }
}

/** 計算單一檔案完整 SHA-256，供清理前驗證使用；閒置逾時會中止讀取避免整個比對卡住 */
export async function hashFile(
  target: string,
  shouldCancel?: () => boolean,
  idleTimeoutMs = READ_IDLE_TIMEOUT_MS
): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(target)
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<string>((resolve, reject) => {
      const arm = (): void => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          stream.destroy()
          reject(new ReadTimeoutError(target, idleTimeoutMs))
        }, idleTimeoutMs)
      }
      arm()
      stream.on('data', (chunk) => {
        arm()
        if (shouldCancel?.()) {
          stream.destroy()
          reject(new CompareCancelledError())
          return
        }
        hash.update(chunk as Buffer)
      })
      stream.on('end', () => resolve(hash.digest('hex')))
      stream.on('error', (error) => reject(error))
    })
  } finally {
    if (timer) clearTimeout(timer)
    stream.destroy()
  }
}

async function fullFingerprint(candidate: Candidate, shouldCancel?: () => boolean): Promise<string> {
  return hashFile(candidate.realPath, shouldCancel)
}

function addGroup(
  groups: CompareGroup[],
  kind: 'file' | 'folder',
  hash: string,
  items: CompareItem[],
  /** 群組原始份數（過濾後 items 可能變少，仍以原始份數判斷是否為重複群組） */
  total = items.length,
  /** 僅供驗證的來源／受保護對照項目 */
  referenceItems: CompareItem[] = [],
  hashKind: CompareHashKind = 'sha',
  /** 群組至少要保留幾份可見副本；單側比對需 2 份才有清理意義 */
  minVisible = 1
): void {
  if (items.length < minVisible || total < 2) return
  const sorted = [...items].sort((a, b) => a.path.localeCompare(b.path))
  groups.push({
    id: `${kind}:${hash}:${groups.length}`,
    kind,
    hash,
    hashKind,
    size: sorted[0].size,
    nameDiffers: new Set(sorted.map((item) => item.name)).size > 1,
    items: sorted,
    ...(referenceItems.length > 0 ? { referenceItems } : {})
  })
}

/** 以大小、前後 64KB 快速指紋與完整 SHA-256 比對檔案及資料夾。 */
export async function compareRoots(sources: string[], options: CompareOptions = {}): Promise<CompareResult> {
  const startedAt = Date.now()
  const requestedSources = options.sourceRoots && options.sourceRoots.length > 0 ? options.sourceRoots : sources
  const requestedTargets = options.targetRoots ?? []
  const sourceRoots = removeNestedPaths(requestedSources)
  const targetRoots = removeNestedPaths(requestedTargets)
  const sourceSet = new Set(sourceRoots)
  const targetSet = new Set(targetRoots)
  // 同一路徑可同時屬於兩側，各自獨立掃描
  const rootSides = new Map<string, Set<'source' | 'target'>>()
  const ensureSideSet = (path: string): Set<'source' | 'target'> => {
    const existing = rootSides.get(path)
    if (existing) return existing
    const created = new Set<'source' | 'target'>()
    rootSides.set(path, created)
    return created
  }
  for (const root of sourceRoots) ensureSideSet(root).add('source')
  for (const root of targetRoots) ensureSideSet(root).add('target')
  const roots = [...rootSides.keys()]
  const collectExcluded = (list: string[], kept: Set<string>): string[] => {
    const seen = new Set<string>()
    const removed: string[] = []
    for (const item of list) {
      const normalized = normalizePath(item)
      if (!kept.has(normalized) || seen.has(normalized)) removed.push(item)
      seen.add(normalized)
    }
    return removed
  }
  const excludedSources = [
    ...collectExcluded(requestedSources, sourceSet),
    ...collectExcluded(requestedTargets, targetSet)
  ]
  /** 有指定目標時，只輸出同時含來源與目標的群組 */
  const requireCrossSide = targetRoots.length > 0
  const hasBothSides = (items: readonly { side: 'source' | 'target' }[]): boolean =>
    items.some((item) => item.side === 'source') && items.some((item) => item.side === 'target')
  /** 下層資料夾層數：只保留此層數內的項目；0 表示不限 */
  const subDepth = Math.max(0, Math.round(options.subDepth ?? 0))
  const withinDepth = (item: { relParents?: string[] }): boolean =>
    subDepth === 0 || (item.relParents?.length ?? 0) + 1 <= subDepth
  /** 結果只列可清理的目標項目；來源、受保護與超出層數的項目僅作為保留基準，不列入清單 */
  const visibleItem = (item: { side: 'source' | 'target'; protected?: boolean; relParents?: string[] }): boolean =>
    !item.protected && withinDepth(item) && (!requireCrossSide || item.side === 'target')
  /** 分組前的層數過濾：單側模式全部受限；跨側模式來源端是樣本庫，不受層數限制 */
  const groupingEligible = (item: Candidate): boolean =>
    subDepth === 0 || withinDepth(item) || (requireCrossSide && item.side === 'source')
  /** 群組至少需要的可見副本數：單側模式必須有 2 份以上才談得上清理 */
  const minVisible = requireCrossSide ? 1 : 2
  const includeHidden = options.includeHidden ?? false
  const includeFiles = options.includeFiles ?? true
  const includeFolders = options.includeFolders ?? true
  const maxDepth = options.maxDepth === undefined ? null : options.maxDepth
  /** 是否計算完整 SHA-256 內容雜湊；false 時僅以 64KB 指紋 + 大小 + 名稱 + 修改日期分組 */
  const contentMode: CompareContentMode =
    options.contentMode ?? (options.hashContent === false ? 'none' : 'full')
  const hashContent = contentMode !== 'none'
  const sameFolderName = options.sameFolderName ?? true
  const exclusions = options.exclusions ?? DEFAULT_EXCLUSIONS
  const excludedPaths = options.excludedPaths ?? []
  const protectedPaths = options.protectedPaths ?? []
  const protectedPath = (path: string): string | null =>
    protectedPaths.length > 0 ? protectedRootOf(path, protectedPaths) : null
  /** 本次掃描中命中保護清單的路徑與項目數，供 UI 提示使用者解除保護 */
  const protectedHits = new Set<string>()
  let protectedSkipped = 0
  const excludedByUser = (path: string): boolean =>
    excludedPaths.length > 0 && excludedPaths.some((ex) => isSameOrWithin(ex, path))
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
  const cache = await loadCache(options.cachePath)
  const skipped: SkippedItem[] = []
  const files: Candidate[] = []
  const folderPool: Candidate[] = []
  const fileRoots: Candidate[] = []
  const folders: FolderCandidate[] = []
  const dirtyDirs: string[] = []
  const seenBySide: Record<'source' | 'target', Set<string>> = { source: new Set(), target: new Set() }
  let cacheHits = 0
  let lastReport = 0
  let phase: ComparePhase = 'scan'
  let processed = 0
  let total = 0

  const checkCancel = () => {
    if (options.shouldCancel?.()) throw new CompareCancelledError()
  }
  const report = (currentPath: string, force = false) => {
    const now = Date.now()
    if (!force && now - lastReport < 120) return
    lastReport = now
    options.onProgress?.({ phase, currentPath, processed, total, files: files.length, folders: folders.length, cacheHits })
  }
  const skip = (path: string, error: unknown) => {
    skipped.push({ path, reason: classifyError(error), message: (error as Error).message })
  }
  const candidate = async (
    path: string,
    directory: boolean,
    side: 'source' | 'target',
    relParents: string[]
  ): Promise<Candidate | null> => {
    const info = await stat(path)
    if (directory ? !info.isDirectory() : !info.isFile() || info.size === 0) return null
    const id = physicalId(info, path)
    const duplicate = seenBySide[side].has(id)
    if (!duplicate) seenBySide[side].add(id)
    const protectedRoot = protectedPath(path)
    if (protectedRoot) {
      protectedHits.add(protectedRoot)
      protectedSkipped += 1
    }
    return {
      path,
      realPath: path,
      physicalId: id,
      name: basename(path),
      size: directory ? 0 : info.size,
      mtime: info.mtimeMs,
      ino: info.ino,
      side,
      relParents,
      duplicate,
      protected: protectedRoot !== null
    }
  }
  // realpath 只在實際需要讀取內容時才解析，避免掃描時對每個檔案多做一次系統呼叫
  const resolveReal = async (item: Candidate): Promise<void> => {
    if (item.resolved) return
    try {
      item.realPath = await realpath(item.path)
    } catch {
      item.realPath = item.path
    }
    item.resolved = true
  }

  const cacheEntry = (item: Candidate): CacheEntry => {
    const existing = cache[item.realPath]
    const sameFile =
      existing?.size === item.size &&
      existing.mtime === item.mtime &&
      (item.ino === 0 || existing.ino === undefined || existing.ino === item.ino)
    if (sameFile) return existing
    const created: CacheEntry = { size: item.size, mtime: item.mtime, ino: item.ino }
    cache[item.realPath] = created
    return created
  }
  const ensureQuick = async (item: Candidate): Promise<string> => {
    await resolveReal(item)
    const entry = cacheEntry(item)
    if (entry.quick) {
      cacheHits += 1
      return entry.quick
    }
    entry.quick = await quickFingerprint(item, options.shouldCancel)
    return entry.quick
  }
  const ensureFull = async (item: Candidate): Promise<string> => {
    await resolveReal(item)
    const entry = cacheEntry(item)
    if (entry.full) {
      cacheHits += 1
      return entry.full
    }
    entry.full = await fullFingerprint(item, options.shouldCancel)
    return entry.full
  }

  try {
    /** 嚴格位於目前根路徑底下的其他根路徑：走訪時不進入，交給它們以自己的 side 掃描。
     *  同一個實體子樹若被父層再掃一次，會把同一份檔案誤判成自己的重複。 */
    const foreignRootsForSide = (root: string): Set<string> => {
      const set = new Set<string>()
      for (const path of rootSides.keys()) {
        if (path !== root && isPathWithin(root, path)) set.add(path)
      }
      return set
    }

    const walk = async (
      directory: string,
      depth: number,
      side: 'source' | 'target',
      foreign: Set<string>,
      relParents: string[]
    ): Promise<void> => {
      checkCancel()
      let dirents
      try {
        dirents = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        dirtyDirs.push(directory)
        skip(directory, error)
        return
      }
      const entries = await mapLimit(dirents, concurrency, async (dirent) => {
        checkCancel()
        if (!includeHidden && dirent.name.startsWith('.')) return null
        if (isExcluded(dirent.name, exclusions) || dirent.isSymbolicLink()) return null
        const path = join(directory, dirent.name)
        if (excludedByUser(path)) return null
        if (foreign.has(path)) return null
        try {
          if (dirent.isDirectory()) {
            if (maxDepth !== null && depth >= maxDepth) return null
            return { path, directory: true as const, item: await candidate(path, true, side, relParents) }
          }
          if (!dirent.isFile()) return null
          return { path, directory: false as const, item: await candidate(path, false, side, relParents) }
        } catch (error) {
          dirtyDirs.push(directory)
          skip(path, error)
          return null
        }
      })
      const subdirs: string[] = []
      for (const entry of entries) {
        if (!entry) continue
        if (entry.directory) {
          if (entry.item && !entry.item.duplicate) folders.push({ ...entry.item, isDirectory: true })
          subdirs.push(entry.path)
          continue
        }
        if (!entry.item) continue
        if (!entry.item.duplicate) files.push(entry.item)
        if (includeFolders) folderPool.push(entry.item)
      }
      for (const path of subdirs) {
        await walk(path, depth + 1, side, foreign, [...relParents, basename(path)])
      }
      report(directory)
    }

    for (const root of roots) {
      checkCancel()
      if (excludedByUser(root)) continue
      const sides = rootSides.get(root) ?? new Set<'source'>(['source'])
      for (const side of sides) {
        try {
          const info = await stat(root)
          if (info.isDirectory()) {
            const item = await candidate(root, true, side, [])
            if (item && !item.duplicate) folders.push({ ...item, isDirectory: true })
            await walk(root, 0, side, foreignRootsForSide(root), [])
          } else if (info.isFile()) {
            const item = await candidate(root, false, side, [])
            if (item) {
              fileRoots.push(item)
              if (!item.duplicate) files.push(item)
              if (includeFolders) folderPool.push(item)
            }
          }
        } catch (error) {
          skip(root, error)
        }
        report(root, true)
      }
    }

    const groups: CompareGroup[] = []
    if (includeFiles) {
      // 第一階段：以「檔名＋大小＋修改日期（秒）」分組，完全不需讀取檔案內容。
      // 只有同組 2 個以上的項目才進入後續深度比對，大幅減少 I/O。
      // 層數限制在分組前生效，避免產生「只剩一份可見」的假群組
      let pool = files.filter(groupingEligible)
      if (fileRoots.length === 1 && roots.length > 1) {
        const reference = fileRoots[0]
        const referenceName = reference.name.toLowerCase()
        pool = pool.filter(
          (item) =>
            item.physicalId === reference.physicalId ||
            (item.size === reference.size && item.name.toLowerCase() === referenceName)
        )
      }
      // 第一層：只以「名稱」分組，不讀取內容、也不比較大小與修改時間
      const nameGroups = new Map<string, Candidate[]>()
      for (const item of pool) {
        const key = item.name.toLowerCase()
        const group = nameGroups.get(key) ?? []
        group.push(item)
        nameGroups.set(key, group)
      }
      const candidates = [...nameGroups.values()].filter(
        (group) => group.length > 1 && (!requireCrossSide || hasBothSides(group))
      )
      phase = 'quick'
      processed = 0
      total = hashContent ? candidates.reduce((sum, group) => sum + group.length, 0) : 0
      report('', true)
      const quickGroups = new Map<string, Candidate[]>()
      // 默認模式不讀取內容，直接以名稱分組結果產生清單
      if (hashContent) {
        await mapLimit(candidates.flat(), concurrency, async (item) => {
          checkCancel()
          try {
            const quick = await ensureQuick(item)
            const key = `${item.name.toLowerCase()}\0${quick}`
            const matches = quickGroups.get(key) ?? []
            matches.push(item)
            quickGroups.set(key, matches)
          } catch (error) {
            if (error instanceof CompareCancelledError) throw error
            skip(item.path, error)
          }
          processed += 1
          report(item.path)
        })
      }

      const fullCandidates = [...quickGroups.values()].filter(
        (group) => group.length > 1 && (!requireCrossSide || hasBothSides(group))
      )

      if (contentMode === 'full') {
        phase = 'hash'
        processed = 0
        total = fullCandidates.reduce((sum, group) => sum + group.length, 0)
        report('', true)
        const fullGroups = new Map<string, { item: Candidate; hash: string }[]>()
        await mapLimit(fullCandidates.flat(), concurrency, async (item) => {
          checkCancel()
          try {
            const hash = await ensureFull(item)
            const matches = fullGroups.get(hash) ?? []
            matches.push({ item, hash })
            fullGroups.set(hash, matches)
          } catch (error) {
            if (error instanceof CompareCancelledError) throw error
            skip(item.path, error)
          }
          processed += 1
          report(item.path)
        })
        for (const matches of fullGroups.values()) {
          const allItems = matches.map(({ item, hash }) => ({
            ...item,
            isDirectory: false,
            members: [{ relativePath: item.name, size: item.size, hash, physicalId: item.physicalId }]
          }))
          if (requireCrossSide && !hasBothSides(allItems)) continue
          const shown = allItems.filter((item) => visibleItem(item))
          if (shown.length === 0) continue
          addGroup(
            groups,
            'file',
            matches[0].hash,
            shown,
            matches.length,
            allItems.filter((item) => !visibleItem(item)),
            'sha',
            minVisible
          )
        }
      } else if (contentMode === 'quick') {
        // 指紋模式：只讀首尾 64KB，足以判定「基本安全」
        for (const [key, group] of quickGroups) {
          if (requireCrossSide && !hasBothSides(group)) continue
          const quick = key.split('\0')[1] ?? ''
          const allItems = group.map((item) => ({
            ...item,
            isDirectory: false,
            members: [{ relativePath: item.name, size: item.size, hash: quick, physicalId: item.physicalId }]
          }))
          const shown = allItems.filter((item) => visibleItem(item))
          if (shown.length === 0) continue
          addGroup(
            groups,
            'file',
            `quick:${quick}`,
            shown,
            group.length,
            allItems.filter((item) => !visibleItem(item)),
            'quick',
            minVisible
          )
        }
      } else {
        // 默認模式：只以「名稱」產生清單，完全不讀取檔案內容
        for (const group of candidates) {
          if (requireCrossSide && !hasBothSides(group)) continue
          const allItems = group.map((item) => ({
            ...item,
            isDirectory: false,
            members: [{ relativePath: item.name, size: item.size, hash: '', physicalId: item.physicalId }]
          }))
          const shown = allItems.filter((item) => visibleItem(item))
          if (shown.length === 0) continue
          addGroup(
            groups,
            'file',
            `name:${group[0].name.toLowerCase()}`,
            shown,
            group.length,
            allItems.filter((item) => !visibleItem(item)),
            'name',
            minVisible
          )
        }
      }
    }

    if (includeFolders) {
      phase = 'folders'
      processed = 0
      // 層數限制在分組前生效；資料夾成員（folderPool）不受影響，結構指紋仍用完整子樹
      const scopedFolders = folders.filter(groupingEligible)
      total = scopedFolders.length
      report('', true)
      // 第一層：只用相對路徑與大小建立結構指紋，不讀取任何檔案內容
      const pool = [...folderPool].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      const poolPaths = pool.map((item) => item.path)
      const lowerBound = (target: string): number => {
        let low = 0
        let high = poolPaths.length
        while (low < high) {
          const mid = (low + high) >> 1
          if (poolPaths[mid] < target) low = mid + 1
          else high = mid
        }
        return low
      }
      const structural = new Map<string, { folder: FolderCandidate; members: Candidate[] }[]>()
      for (const folder of scopedFolders) {
        checkCancel()
        // 子樹含有讀取失敗的資料夾時不納入比對，避免誤判為重複
        if (dirtyDirs.some((dir) => dir === folder.path || dir.startsWith(folder.path + sep))) {
          processed += 1
          report(folder.path)
          continue
        }
        const prefix = folder.path.endsWith(sep) ? folder.path : folder.path + sep
        const members: Candidate[] = []
        const memberIds = new Set<string>()
        for (let index = lowerBound(prefix); index < pool.length; index += 1) {
          const item = pool[index]
          if (!item.path.startsWith(prefix)) break
          // 巢狀的對方側根路徑不屬於此資料夾，避免把目標內容算進來源資料夾結構
          if (item.side !== folder.side) continue
          if (memberIds.has(item.physicalId)) continue
          memberIds.add(item.physicalId)
          members.push(item)
        }
        if (members.length === 0) {
          processed += 1
          report(folder.path)
          continue
        }
        let key: string
        if (contentMode !== 'none') {
          const signature = createHash('sha256')
          for (const member of members) signature.update(`${member.path.slice(prefix.length)}\0${member.size}\n`)
          key = `${sameFolderName ? folder.name : ''}\0${signature.digest('hex')}`
        } else {
          // 默認模式：資料夾只以「名稱」分組，不讀取成員內容也不比較修改時間
          key = folder.name
        }
        const entries = structural.get(key) ?? []
        entries.push({ folder, members })
        structural.set(key, entries)
        processed += 1
        report(folder.path)
      }

      // 第二層：詳細模式才對結構相同的資料夾群組計算完整內容雜湊
      const candidates = [...structural.values()].filter(
        (entries) =>
          entries.length > 1 && (!requireCrossSide || hasBothSides(entries.map((entry) => entry.folder)))
      )

      // 同一實體檔案可能同時屬於多個資料夾，先去重再計算，並以檔案為單位回報進度
      const uniqueMembers = new Map<string, Candidate>()
      for (const entries of contentMode !== 'none' ? candidates : []) {
        for (const { members } of entries) {
          for (const member of members) {
            if (!uniqueMembers.has(member.physicalId)) uniqueMembers.set(member.physicalId, member)
          }
        }
      }
      processed = 0
      total = uniqueMembers.size
      report('', true)
      const memberHashes = new Map<string, string>()
      const unreadableMembers = new Set<string>()
      await mapLimit([...uniqueMembers.values()], concurrency, async (member) => {
        checkCancel()
        try {
          memberHashes.set(
            member.physicalId,
            contentMode === 'full' ? await ensureFull(member) : await ensureQuick(member)
          )
        } catch (error) {
          if (error instanceof CompareCancelledError) throw error
          unreadableMembers.add(member.physicalId)
          skip(member.path, error)
        }
        processed += 1
        report(member.path)
      })
      report('', true)

      const folderGroups = new Map<string, { hash: string; items: CompareItem[] }>()
      for (const entries of contentMode !== 'none' ? candidates : []) {
        for (const { folder, members } of entries) {
          checkCancel()
          // 有成員讀取失敗的資料夾不納入比對，避免誤判為重複
          if (members.some((member) => unreadableMembers.has(member.physicalId))) continue
          const prefix = folder.path.endsWith(sep) ? folder.path : folder.path + sep
          const hashed: CompareMember[] = members.map((member) => ({
            relativePath: member.path.slice(prefix.length),
            size: member.size,
            hash: memberHashes.get(member.physicalId) ?? '',
            physicalId: member.physicalId
          }))
          const hash = createHash('sha256')
          for (const member of hashed) hash.update(`${member.relativePath}\0${member.size}\0${member.hash}\n`)
          const fingerprint = hash.digest('hex')
          const key = `${sameFolderName ? folder.name : ''}\0${fingerprint}`
          const size = hashed.reduce((sum, member) => sum + member.size, 0)
          const matches = folderGroups.get(key) ?? { hash: fingerprint, items: [] }
          matches.items.push({ ...folder, size, isDirectory: true, members: hashed })
          folderGroups.set(key, matches)
        }
      }
      if (contentMode === 'none') {
        // 默認模式：直接以「名稱＋修改時間（秒）」分組，不讀取成員內容
        for (const entries of candidates) {
          for (const { folder, members } of entries) {
            checkCancel()
            const prefix = folder.path.endsWith(sep) ? folder.path : folder.path + sep
            const plain: CompareMember[] = members.map((member) => ({
              relativePath: member.path.slice(prefix.length),
              size: member.size,
              hash: '',
              physicalId: member.physicalId
            }))
            const size = plain.reduce((sum, member) => sum + member.size, 0)
            const key = `name:${folder.name.toLowerCase()}`
            const matches = folderGroups.get(key) ?? { hash: key, items: [] }
            matches.items.push({ ...folder, size, isDirectory: true, members: plain })
            folderGroups.set(key, matches)
          }
        }
      }
      const measureIgnored = async (
        folderPath: string
      ): Promise<{ files: number; bytes: number; items: IgnoredEntry[] }> => {
        let files = 0
        let bytes = 0
        const items: IgnoredEntry[] = []
        const measureAll = async (directory: string): Promise<void> => {
          checkCancel()
          let dirents
          try {
            dirents = await readdir(directory, { withFileTypes: true })
          } catch {
            return
          }
          for (const dirent of dirents) {
            checkCancel()
            const path = join(directory, dirent.name)
            if (dirent.isSymbolicLink()) {
              files += 1
              continue
            }
            if (dirent.isDirectory()) {
              await measureAll(path)
              continue
            }
            if (!dirent.isFile()) continue
            const info = await stat(path).catch(() => null)
            files += 1
            bytes += info?.size ?? 0
          }
        }
        const walk = async (directory: string): Promise<void> => {
          checkCancel()
          let dirents
          try {
            dirents = await readdir(directory, { withFileTypes: true })
          } catch {
            return
          }
          for (const dirent of dirents) {
            checkCancel()
            const path = join(directory, dirent.name)
            const hidden = !includeHidden && dirent.name.startsWith('.')
            const excluded = isExcluded(dirent.name, exclusions)
            if (dirent.isSymbolicLink()) {
              files += 1
              items.push({ path, size: 0, isDirectory: false })
              continue
            }
            if (dirent.isDirectory()) {
              if (hidden || excluded) {
                items.push({ path, size: 0, isDirectory: true })
                await measureAll(path)
              } else await walk(path)
              continue
            }
            if (!dirent.isFile()) continue
            if (hidden || excluded) {
              const info = await stat(path).catch(() => null)
              files += 1
              bytes += info?.size ?? 0
              items.push({ path, size: info?.size ?? 0, isDirectory: false })
              continue
            }
            const info = await stat(path).catch(() => null)
            if (info && info.size === 0) {
              files += 1
              items.push({ path, size: 0, isDirectory: false })
            }
          }
        }
        await walk(folderPath)
        return { files, bytes, items }
      }

      for (const matches of folderGroups.values()) {
        if (requireCrossSide && !hasBothSides(matches.items)) continue
        const shown = matches.items.filter((item) => visibleItem(item))
        if (shown.length === 0) continue
        for (const item of shown) {
          checkCancel()
          try {
            const ignored = await measureIgnored(item.path)
            item.ignoredFiles = ignored.files
            item.ignoredBytes = ignored.bytes
            item.ignoredItems = ignored.items
          } catch (error) {
            if (error instanceof CompareCancelledError) throw error
            item.ignoredFiles = 0
            item.ignoredBytes = 0
            item.ignoredItems = []
          }
        }
        addGroup(
          groups,
          'folder',
          matches.hash,
          shown,
          matches.items.length,
          matches.items.filter((item) => !visibleItem(item)),
          contentMode === 'full' ? 'sha' : contentMode === 'quick' ? 'quick' : 'name',
          minVisible
        )
      }
    }

    groups.sort((a, b) => b.size * (b.items.length - 1) - a.size * (a.items.length - 1))
    return {
      jobId: '',
      sources: roots,
      sourceRoots,
      targetRoots,
      excludedSources,
      groups,
      skipped,
      protectedSkipped,
      protectedPaths: [...protectedHits],
      files: files.length,
      folders: folders.length,
      cacheHits,
      durationMs: Date.now() - startedAt
    }
  } finally {
    await saveCache(options.cachePath, cache)
  }
}

/** 遞迴計算資料夾的內容指紋（相對路徑＋大小＋檔案雜湊，排序後再雜湊） */
async function folderDigest(directory: string, shouldCancel?: () => boolean): Promise<string> {
  const entries: string[] = []
  const walk = async (current: string, prefix: string): Promise<void> => {
    if (shouldCancel?.()) throw new CompareCancelledError()
    const dirents = await readdir(current, { withFileTypes: true })
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue
      const child = join(current, dirent.name)
      const relative = prefix ? `${prefix}/${dirent.name}` : dirent.name
      if (dirent.isDirectory()) {
        await walk(child, relative)
        continue
      }
      if (!dirent.isFile()) continue
      const info = await stat(child).catch(() => null)
      if (!info) continue
      entries.push(`${relative}\0${info.size}\0${await hashFile(child, shouldCancel)}`)
    }
  }
  await walk(directory, '')
  entries.sort()
  const hash = createHash('sha256')
  for (const entry of entries) hash.update(`${entry}\n`)
  return hash.digest('hex')
}

/** 使用者勾選後才執行的深度驗證：指紋＋完整 SHA-256，判斷同一群組是否真的完全相同 */
export async function verifyCompareTargets(
  targets: readonly CompareVerifyTarget[],
  options: { shouldCancel?: () => boolean; concurrency?: number } = {}
): Promise<CompareVerifyGroupResult[]> {
  const concurrency = Math.max(1, Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, 8))
  return mapLimit(targets, concurrency, async (target) => {
    try {
      const digests: string[] = []
      for (const path of target.paths) {
        digests.push(
          target.kind === 'folder' ? await folderDigest(path, options.shouldCancel) : await hashFile(path, options.shouldCancel)
        )
      }
      const identical = digests.length > 1 && digests.every((value) => value === digests[0])
      return { id: target.id, identical }
    } catch (error) {
      if (error instanceof CompareCancelledError) throw error
      return { id: target.id, identical: false, message: (error as Error).message }
    }
  })
}
