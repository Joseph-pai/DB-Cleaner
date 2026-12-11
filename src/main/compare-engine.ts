import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import type {
  CompareGroup,
  CompareItem,
  CompareMember,
  ComparePhase,
  CompareRequest,
  CompareResult,
  SkipReason,
  SkippedItem
} from '../shared/types'
import { DEFAULT_EXCLUSIONS, isExcluded } from '../shared/exclusions'
import { normalizePath, removeNestedPaths } from './path-guard'

const QUICK_BYTES = 64 * 1024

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
  const code = (error as NodeJS.ErrnoException)?.code
  if (code === 'EACCES' || code === 'EPERM') return 'permission'
  if (code === 'ENOENT') return 'missing'
  if (code === 'ENODEV' || code === 'EIO' || code === 'ENXIO') return 'offline'
  return 'error'
}

function physicalId(info: { dev: number; ino: number }, resolved: string): string {
  return info.ino ? `${info.dev}:${info.ino}` : `path:${resolved}`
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

/** 計算單一檔案完整 SHA-256，供清理前驗證使用 */
export async function hashFile(target: string, shouldCancel?: () => boolean): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(target)
  for await (const chunk of stream) {
    if (shouldCancel?.()) {
      stream.destroy()
      throw new CompareCancelledError()
    }
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

async function fullFingerprint(candidate: Candidate, shouldCancel?: () => boolean): Promise<string> {
  return hashFile(candidate.realPath, shouldCancel)
}

function addGroup(
  groups: CompareGroup[],
  kind: 'file' | 'folder',
  hash: string,
  items: CompareItem[]
): void {
  if (items.length < 2) return
  groups.push({
    id: `${kind}:${hash}:${groups.length}`,
    kind,
    hash,
    size: items[0].size,
    nameDiffers: new Set(items.map((item) => item.name)).size > 1,
    items
  })
}

/** 以大小、前後 64KB 快速指紋與完整 SHA-256 比對檔案及資料夾。 */
export async function compareRoots(sources: string[], options: CompareOptions = {}): Promise<CompareResult> {
  const startedAt = Date.now()
  const roots = removeNestedPaths(sources)
  const keptRoots = new Set(roots)
  const seenRoots = new Set<string>()
  const excludedSources = sources.filter((source) => {
    const normalized = normalizePath(source)
    if (!keptRoots.has(normalized) || seenRoots.has(normalized)) return true
    seenRoots.add(normalized)
    return false
  })
  const includeHidden = options.includeHidden ?? false
  const includeFiles = options.includeFiles ?? true
  const includeFolders = options.includeFolders ?? true
  const maxDepth = options.maxDepth === undefined ? null : options.maxDepth
  const strict = options.strict ?? false
  const sameFolderName = options.sameFolderName ?? true
  const exclusions = options.exclusions ?? DEFAULT_EXCLUSIONS
  const cache = await loadCache(options.cachePath)
  const skipped: SkippedItem[] = []
  const files: Candidate[] = []
  const folders: FolderCandidate[] = []
  const seen = new Set<string>()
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
  const candidate = async (path: string, directory: boolean): Promise<Candidate | null> => {
    const info = await stat(path)
    if (directory ? !info.isDirectory() : !info.isFile() || info.size === 0) return null
    const resolved = await realpath(path)
    const id = physicalId(info, resolved)
    if (seen.has(id)) return null
    seen.add(id)
    return {
      path,
      realPath: resolved,
      physicalId: id,
      name: basename(path),
      size: directory ? 0 : info.size,
      mtime: info.mtimeMs,
      ino: info.ino
    }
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
    const entry = cacheEntry(item)
    if (entry.quick) {
      cacheHits += 1
      return entry.quick
    }
    entry.quick = await quickFingerprint(item, options.shouldCancel)
    return entry.quick
  }
  const ensureFull = async (item: Candidate): Promise<string> => {
    const entry = cacheEntry(item)
    if (entry.full) {
      cacheHits += 1
      return entry.full
    }
    entry.full = await fullFingerprint(item, options.shouldCancel)
    return entry.full
  }

  try {
    const walk = async (directory: string, depth: number): Promise<void> => {
      checkCancel()
      let dirents
      try {
        dirents = await readdir(directory, { withFileTypes: true })
      } catch (error) {
        skip(directory, error)
        return
      }
      for (const dirent of dirents) {
        checkCancel()
        if (!includeHidden && dirent.name.startsWith('.')) continue
        if (isExcluded(dirent.name, exclusions) || dirent.isSymbolicLink()) continue
        const path = join(directory, dirent.name)
        try {
          if (dirent.isDirectory()) {
            if (maxDepth !== null && depth >= maxDepth) continue
            const item = await candidate(path, true)
            if (item) folders.push({ ...item, isDirectory: true })
            await walk(path, depth + 1)
          } else if (dirent.isFile()) {
            const item = await candidate(path, false)
            if (item) files.push(item)
          }
        } catch (error) {
          skip(path, error)
        }
      }
      report(directory)
    }

    for (const root of roots) {
      checkCancel()
      try {
        const info = await stat(root)
        if (info.isDirectory()) {
          const item = await candidate(root, true)
          if (item) folders.push({ ...item, isDirectory: true })
          await walk(root, 0)
        } else if (info.isFile()) {
          const item = await candidate(root, false)
          if (item) files.push(item)
        }
      } catch (error) {
        skip(root, error)
      }
      report(root, true)
    }

    const groups: CompareGroup[] = []
    if (includeFiles) {
      const sizeGroups = new Map<string, Candidate[]>()
      for (const item of files) {
        const key = strict ? `${item.name}\0${item.size}\0${item.mtime}` : String(item.size)
        const group = sizeGroups.get(key) ?? []
        group.push(item)
        sizeGroups.set(key, group)
      }
      const candidates = [...sizeGroups.values()].filter((group) => group.length > 1)
      phase = 'quick'
      processed = 0
      total = candidates.reduce((sum, group) => sum + group.length, 0)
      report('', true)
      const quickGroups = new Map<string, Candidate[]>()
      for (const group of candidates) {
        for (const item of group) {
          checkCancel()
          try {
            const quick = await ensureQuick(item)
            const key = `${item.size}\0${quick}\0${strict ? `${item.name}\0${item.mtime}` : ''}`
            const matches = quickGroups.get(key) ?? []
            matches.push(item)
            quickGroups.set(key, matches)
          } catch (error) {
            if (error instanceof CompareCancelledError) throw error
            skip(item.path, error)
          }
          processed += 1
          report(item.path)
        }
      }

      const fullCandidates = [...quickGroups.values()].filter((group) => group.length > 1)
      phase = 'hash'
      processed = 0
      total = fullCandidates.reduce((sum, group) => sum + group.length, 0)
      report('', true)
      const fullGroups = new Map<string, { item: Candidate; hash: string }[]>()
      for (const group of fullCandidates) {
        for (const item of group) {
          checkCancel()
          try {
            const hash = await ensureFull(item)
            const key = strict ? `${item.name}\0${item.mtime}\0${hash}` : hash
            const matches = fullGroups.get(key) ?? []
            matches.push({ item, hash })
            fullGroups.set(key, matches)
          } catch (error) {
            if (error instanceof CompareCancelledError) throw error
            skip(item.path, error)
          }
          processed += 1
          report(item.path)
        }
      }
      for (const matches of fullGroups.values()) {
        addGroup(
          groups,
          'file',
          matches[0].hash,
          matches.map(({ item, hash }) => ({
            ...item,
            isDirectory: false,
            members: [{ relativePath: item.name, size: item.size, hash, physicalId: item.physicalId }]
          }))
        )
      }
    }

    if (includeFolders) {
      phase = 'folders'
      processed = 0
      total = folders.length
      report('', true)
      const folderGroups = new Map<string, { hash: string; items: CompareItem[] }>()
      for (const folder of folders) {
        checkCancel()
        const members: CompareMember[] = []
        const folderSeen = new Set<string>()
        let valid = true
        const collect = async (directory: string): Promise<void> => {
          let dirents
          try {
            dirents = await readdir(directory, { withFileTypes: true })
          } catch (error) {
            skip(directory, error)
            valid = false
            return
          }
          for (const dirent of dirents) {
            checkCancel()
            if (!includeHidden && dirent.name.startsWith('.')) continue
            if (isExcluded(dirent.name, exclusions) || dirent.isSymbolicLink()) continue
            const path = join(directory, dirent.name)
            if (dirent.isDirectory()) {
              await collect(path)
              continue
            }
            if (!dirent.isFile()) continue
            try {
              const info = await stat(path)
              if (info.size === 0) continue
              const resolved = await realpath(path)
              const id = physicalId(info, resolved)
              if (folderSeen.has(id)) continue
              folderSeen.add(id)
              const item: Candidate = {
                path,
                realPath: resolved,
                physicalId: id,
                name: dirent.name,
                size: info.size,
                mtime: info.mtimeMs,
                ino: info.ino
              }
              members.push({
                relativePath: relative(folder.path, path),
                size: item.size,
                hash: await ensureFull(item),
                physicalId: id
              })
            } catch (error) {
              if (error instanceof CompareCancelledError) throw error
              skip(path, error)
              valid = false
            }
          }
        }
        await collect(folder.path)
        if (valid && members.length > 0) {
          members.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
          const hash = createHash('sha256')
          for (const member of members) {
            hash.update(`${member.relativePath}\0${member.size}\0${member.hash}\n`)
          }
          const fingerprint = hash.digest('hex')
          const key = `${sameFolderName ? folder.name : ''}\0${fingerprint}`
          const size = members.reduce((sum, member) => sum + member.size, 0)
          const matches = folderGroups.get(key) ?? { hash: fingerprint, items: [] }
          matches.items.push({ ...folder, size, isDirectory: true, members })
          folderGroups.set(key, matches)
        }
        processed += 1
        report(folder.path)
      }
      const measureIgnored = async (folderPath: string): Promise<{ files: number; bytes: number }> => {
        let files = 0
        let bytes = 0
        const measureAll = async (directory: string): Promise<void> => {
          let dirents
          try {
            dirents = await readdir(directory, { withFileTypes: true })
          } catch {
            return
          }
          for (const dirent of dirents) {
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
          let dirents
          try {
            dirents = await readdir(directory, { withFileTypes: true })
          } catch {
            return
          }
          for (const dirent of dirents) {
            const path = join(directory, dirent.name)
            const hidden = !includeHidden && dirent.name.startsWith('.')
            const excluded = isExcluded(dirent.name, exclusions)
            if (dirent.isSymbolicLink()) {
              files += 1
              continue
            }
            if (dirent.isDirectory()) {
              if (hidden || excluded) await measureAll(path)
              else await walk(path)
              continue
            }
            if (!dirent.isFile()) continue
            if (hidden || excluded) {
              const info = await stat(path).catch(() => null)
              files += 1
              bytes += info?.size ?? 0
              continue
            }
            const info = await stat(path).catch(() => null)
            if (info && info.size === 0) files += 1
          }
        }
        await walk(folderPath)
        return { files, bytes }
      }

      for (const matches of folderGroups.values()) {
        for (const item of matches.items) {
          checkCancel()
          try {
            const ignored = await measureIgnored(item.path)
            item.ignoredFiles = ignored.files
            item.ignoredBytes = ignored.bytes
          } catch {
            item.ignoredFiles = 0
            item.ignoredBytes = 0
          }
        }
        addGroup(groups, 'folder', matches.hash, matches.items)
      }
    }

    groups.sort((a, b) => b.size * (b.items.length - 1) - a.size * (a.items.length - 1))
    return {
      jobId: '',
      sources: roots,
      excludedSources,
      groups,
      skipped,
      files: files.length,
      folders: folders.length,
      cacheHits,
      durationMs: Date.now() - startedAt
    }
  } finally {
    await saveCache(options.cachePath, cache)
  }
}
