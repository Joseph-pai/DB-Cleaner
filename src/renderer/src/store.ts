import { create } from 'zustand'
import type { DeviceInfo, FileEntry, ScanProgress, ScanResult, SortKey, SortOrder } from '../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../shared/exclusions'
import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/settings'
import { matchesKind, type FileKind } from '../../shared/file-kind'
import { sortEntries } from '../../shared/sort'
import { isSystemFile } from '../../shared/system-file'
import { togglePathSelection } from '../../shared/selection'
import { translate } from '../../shared/i18n'

export interface ScanState {
  status: 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  jobId: string | null
  progress: ScanProgress | null
  result: ScanResult | null
  error: string | null
  /** 掃描失敗原因，權限不足時介面提供開啟系統設定的入口 */
  errorKind: 'permission' | 'missing' | 'error' | null
}

interface AppState {
  platform: string
  homeDir: string
  settings: AppSettings
  devices: DeviceInfo[]
  devicesLoading: boolean
  cwd: string
  entries: FileEntry[]
  skippedCount: number
  loadingDir: boolean
  dirError: string | null
  sort: { key: SortKey; order: SortOrder }
  expanded: Record<string, boolean>
  children: Record<string, FileEntry[] | undefined>
  loadingChildren: string[]
  activeEntry: FileEntry | null
  selection: string[]
  /** 已勾選範圍內被單獨取消的子路徑 */
  selectionExcludes: string[]
  showHidden: boolean
  showSystemFiles: boolean
  kindFilter: FileKind | 'all'
  /** 依名稱搜尋目前資料夾的關鍵字 */
  nameQuery: string
  /** 包含子資料夾的遞迴搜尋結果 */
  deepSearch: { active: boolean; running: boolean; items: FileEntry[]; truncated: boolean }
  folderSizes: Record<string, number>
  scan: ScanState
  /** 由瀏覽頁「搜尋重複」帶入的單檔參考請求 */
  compareRequest: { reference: string; scope: string; nonce: number } | null
  /** 比對頁目前勾選的清理量，供狀態列顯示 */
  compareSummary: { selected: number; bytes: number } | null
  setCompareSummary: (summary: { selected: number; bytes: number } | null) => void
  init: () => Promise<void>
  refreshDevices: () => Promise<void>
  requestDuplicateSearch: (reference: string, scope: string) => void
  saveSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  openDir: (path: string) => Promise<void>
  reloadDir: () => Promise<void>
  toggleExpand: (path: string) => Promise<void>
  setSort: (key: SortKey) => void
  toggleOrder: () => void
  setActive: (entry: FileEntry | null) => void
  toggleChecked: (path: string) => void
  setSelection: (paths: string[]) => void
  selectAllVisible: () => void
  setShowHidden: (visible: boolean) => void
  setShowSystemFiles: (visible: boolean) => void
  setKindFilter: (kind: FileKind | 'all') => void
  setNameQuery: (query: string) => void
  setDeepSearch: (active: boolean) => void
  runDeepSearch: () => Promise<void>
  cancelDeepSearch: () => Promise<void>
  startScan: (path?: string) => Promise<void>
  cancelScan: () => Promise<void>
  handleScanProgress: (progress: ScanProgress) => void
  handleScanDone: (result: ScanResult) => void
  handleScanError: (jobId: string, message: string) => void
  handleScanCancelled: (jobId: string) => void
}

async function loadDirectoryChildren(path: string, includeHidden: boolean): Promise<FileEntry[]> {
  const result = await window.api.readDir(path, includeHidden)
  const directories = result.entries.filter((entry) => entry.isDirectory)
  return sortEntries(directories, 'name', 'asc')
}

export const useAppStore = create<AppState>((set, get) => ({
  platform: 'darwin',
  homeDir: '',
  settings: DEFAULT_SETTINGS,
  devices: [],
  devicesLoading: true,
  cwd: '',
  entries: [],
  skippedCount: 0,
  loadingDir: false,
  dirError: null,
  sort: { key: 'name', order: 'asc' },
  expanded: {},
  children: {},
  loadingChildren: [],
  activeEntry: null,
  selection: [],
  selectionExcludes: [],
  showHidden: false,
  showSystemFiles: false,
  kindFilter: 'all',
  nameQuery: '',
  deepSearch: { active: false, running: false, items: [], truncated: false },
  folderSizes: {},
  scan: { status: 'idle', jobId: null, progress: null, result: null, error: null, errorKind: null },
  compareRequest: null,
  compareSummary: null,

  requestDuplicateSearch(reference, scope) {
    set({ compareRequest: { reference, scope, nonce: Date.now() } })
  },

  setCompareSummary(summary) {
    set({ compareSummary: summary })
  },

  async init() {
    try {
      const [info, devices, settings] = await Promise.all([
        window.api.appInfo(),
        window.api.listDevices(),
        window.api.getSettings().catch(() => DEFAULT_SETTINGS)
      ])
      set({ platform: info.platform, homeDir: info.homeDir, devices, settings, devicesLoading: false })
      const first = devices[0]
      if (first) {
        await get().openDir(first.path)
        await get().toggleExpand(first.path)
      }
    } catch (error) {
      set({ devicesLoading: false, dirError: (error as Error).message })
    }
  },

  async saveSettings(patch) {
    const settings = await window.api.updateSettings(patch)
    set({ settings })
    return settings
  },

  async refreshDevices() {
    set({ devicesLoading: true })
    try {
      const devices = await window.api.listDevices()
      set({ devices, devicesLoading: false })
    } catch (error) {
      set({ devicesLoading: false, dirError: (error as Error).message })
    }
  },

  async openDir(path) {
    set({
      cwd: path,
      loadingDir: true,
      dirError: null,
      selection: [],
      selectionExcludes: [],
      activeEntry: null,
      nameQuery: '',
      deepSearch: { active: false, running: false, items: [], truncated: false }
    })
    try {
      const result = await window.api.readDir(path, get().showHidden)
      const entries = get().showSystemFiles
        ? result.entries
        : result.entries.filter((entry) => !isSystemFile(entry.name))
      set({ entries, skippedCount: result.skipped.length, loadingDir: false })
    } catch (error) {
      set({ entries: [], loadingDir: false, dirError: (error as Error).message })
    }
  },

  async reloadDir() {
    const { cwd } = get()
    if (!cwd) return
    set((state) => ({ children: { ...state.children, [cwd]: undefined } }))
    await get().openDir(cwd)
  },

  async toggleExpand(path) {
    const isExpanded = Boolean(get().expanded[path])
    set((state) => ({ expanded: { ...state.expanded, [path]: !isExpanded } }))
    if (isExpanded) return
    if (get().children[path]) return
    set((state) => ({ loadingChildren: [...state.loadingChildren, path] }))
    try {
      const directories = (await loadDirectoryChildren(path, get().showHidden)).filter(
        (entry) => get().showSystemFiles || !isSystemFile(entry.name)
      )
      set((state) => ({ children: { ...state.children, [path]: directories } }))
    } catch {
      set((state) => ({ children: { ...state.children, [path]: [] } }))
    } finally {
      set((state) => ({ loadingChildren: state.loadingChildren.filter((item) => item !== path) }))
    }
  },

  setSort(key) {
    const { sort } = get()
    if (sort.key === key) {
      set({ sort: { key, order: sort.order === 'asc' ? 'desc' : 'asc' } })
    } else {
      set({ sort: { key, order: 'asc' } })
    }
  },

  toggleOrder() {
    const { sort } = get()
    set({ sort: { key: sort.key, order: sort.order === 'asc' ? 'desc' : 'asc' } })
  },

  setActive(entry) {
    set({ activeEntry: entry })
  },

  toggleChecked(path) {
    set((state) => {
      const next = togglePathSelection(state.selection, state.selectionExcludes, path)
      return { selection: next.includes, selectionExcludes: next.excludes }
    })
  },

  setSelection(paths) {
    set({ selection: paths, selectionExcludes: [] })
  },

  selectAllVisible() {
    const { entries, sort, kindFilter, nameQuery } = get()
    const needle = nameQuery.trim().toLowerCase()
    const visible = sortEntries(entries, sort.key, sort.order).filter(
      (entry) =>
        matchesKind(entry.name, entry.isDirectory, kindFilter) &&
        (needle.length === 0 || entry.name.toLowerCase().includes(needle))
    )
    set({ selection: visible.map((entry) => entry.path), selectionExcludes: [] })
  },

  setShowHidden(visible) {
    // 顯示範圍改變後，先前的掃描統計與資料夾容量已不適用
    set((state) => ({
      showHidden: visible,
      children: {},
      expanded: {},
      selection: [],
      selectionExcludes: [],
      folderSizes: {},
      scan: { ...state.scan, status: 'idle', jobId: null, progress: null, result: null, error: null, errorKind: null }
    }))
    void get().reloadDir()
  },

  setShowSystemFiles(visible) {
    set((state) => ({
      showSystemFiles: visible,
      children: {},
      expanded: {},
      selection: [],
      selectionExcludes: [],
      folderSizes: {},
      scan: { ...state.scan, status: 'idle', jobId: null, progress: null, result: null, error: null, errorKind: null }
    }))
    void get().reloadDir()
  },

  setKindFilter(kind) {
    set({ kindFilter: kind, selection: [], selectionExcludes: [] })
  },

  setNameQuery(query) {
    set({ nameQuery: query })
  },

  setDeepSearch(active) {
    if (!active) {
      void window.api.cancelSearch()
      set({ deepSearch: { active: false, running: false, items: [], truncated: false } })
      return
    }
    set((state) => ({ deepSearch: { ...state.deepSearch, active: true } }))
  },

  async runDeepSearch() {
    const { cwd, nameQuery, showHidden, deepSearch } = get()
    if (!deepSearch.active) return
    const query = nameQuery.trim()
    if (!cwd || query.length === 0) {
      set((state) => ({ deepSearch: { ...state.deepSearch, running: false, items: [], truncated: false } }))
      return
    }
    set((state) => ({ deepSearch: { ...state.deepSearch, running: true } }))
    try {
      const result = await window.api.searchByName({ root: cwd, query, includeHidden: showHidden })
      const latest = get()
      // 只套用仍與目前條件相符的結果
      if (!latest.deepSearch.active || latest.cwd !== cwd || latest.nameQuery.trim() !== query || result.cancelled) {
        return
      }
      set((state) => ({
        deepSearch: { ...state.deepSearch, running: false, items: result.items, truncated: result.truncated }
      }))
    } catch {
      if (get().deepSearch.active) {
        set((state) => ({ deepSearch: { ...state.deepSearch, running: false, items: [], truncated: false } }))
      }
    }
  },

  async cancelDeepSearch() {
    await window.api.cancelSearch()
    set((state) => ({ deepSearch: { ...state.deepSearch, running: false } }))
  },

  async startScan(path) {
    const root = path ?? get().cwd
    if (!root) return
    if (get().scan.status === 'running') return
    set({ scan: { status: 'running', jobId: null, progress: null, result: null, error: null, errorKind: null } })
    try {
      const [check] = await window.api.checkAccess([root])
      if (check && !check.ok) {
        const language = get().settings.language
        const message =
          check.reason === 'permission'
            ? translate(language, 'scanPermissionError')
            : check.reason === 'missing'
              ? translate(language, 'scanMissingError')
              : translate(language, 'scanReadError', {
                  message: check.message ?? translate(language, 'unknownError')
                })
        const errorKind = check.reason === 'permission' || check.reason === 'missing' ? check.reason : 'error'
        set({ scan: { status: 'error', jobId: null, progress: null, result: null, error: message, errorKind } })
        return
      }
      const jobId = await window.api.startScan({
        roots: [root],
        exclusions: get().settings.useDefaultExclusions ? DEFAULT_EXCLUSIONS : [],
        includeHidden: get().showHidden
      })
      // 使用者在 jobId 回傳前就按下取消
      if (get().scan.status === 'cancelled') {
        await window.api.cancelScan(jobId)
        return
      }
      set((state) => ({ scan: { ...state.scan, jobId } }))
    } catch (error) {
      set({ scan: { status: 'error', jobId: null, progress: null, result: null, error: (error as Error).message, errorKind: 'error' } })
    }
  },

  async cancelScan() {
    const { jobId } = get().scan
    if (jobId) await window.api.cancelScan(jobId)
    // 不論 worker 是否已結束都立即停止顯示掃描中，避免看起來沒有反應
    set((state) =>
      state.scan.status === 'running' ? { scan: { ...state.scan, status: 'cancelled', progress: null } } : {}
    )
  },

  handleScanProgress(progress) {
    const { scan } = get()
    if (scan.status === 'cancelled') return
    if (scan.jobId && progress.jobId !== scan.jobId) return
    set({ scan: { ...scan, status: 'running', jobId: scan.jobId ?? progress.jobId, progress } })
  },

  handleScanDone(result) {
    const { scan } = get()
    if (scan.jobId && result.jobId !== scan.jobId) return
    set({
      scan: { status: 'done', jobId: result.jobId, progress: null, result, error: null, errorKind: null },
      folderSizes: { ...get().folderSizes, ...result.folderSizes }
    })
  },

  handleScanError(jobId, message) {
    const { scan } = get()
    if (scan.jobId && jobId !== scan.jobId) return
    set({ scan: { status: 'error', jobId, progress: null, result: null, error: message, errorKind: 'error' } })
  },

  handleScanCancelled(jobId) {
    const { scan } = get()
    if (scan.jobId && jobId !== scan.jobId) return
    set({ scan: { status: 'cancelled', jobId, progress: null, result: null, error: null, errorKind: null } })
  }
}))
