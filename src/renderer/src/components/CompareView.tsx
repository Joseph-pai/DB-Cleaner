import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react'
import type {
  CompareGroup,
  CompareItem,
  ComparePhase,
  CompareProgress,
  CompareResult,
  FileEntry,
  OperationGuard,
  OperationGuardItem,
  QuickFolderAnalysisResult
} from '../../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../../shared/exclusions'
import type { TranslationKey } from '../../../shared/i18n'
import { fileExtension, formatBytes, formatDate, humanPathName } from '../../../shared/format'
import { validateCompareSelection } from '../../../shared/compare-selection'
import { buildCleanupPlan, hasExtraContent, type ExtraContentAction } from '../../../shared/cleanup-plan'
import { groupSortTime, sortCompareGroups, type CompareSort } from '../../../shared/compare-sort'
import {
  buildResultTree,
  collectResultTreeFolderKeys,
  type ResultTreeLeaf
} from '../../../shared/result-tree'
import {
  emptyCompareSelection,
  selectionExcludes,
  selectionPaths,
  toggleCompareSelection,
  type CompareSelection
} from '../../../shared/compare-tree'
import {
  MAX_CUSTOM_TYPES,
  matchesExtension,
  matchesKind,
  normalizeExtension,
  type FileKind
} from '../../../shared/file-kind'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { CompareTree } from './CompareTree'
import { GroupBlockList } from './GroupBlockList'
import { GraphView } from './GraphView'
import { ResultTree } from './ResultTree'
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'
import { ExtraContentDialog } from './ExtraContentDialog'
import { TierPanel, TierConfirmDialog } from './TierPanel'
import { classifyGroup, contentModeForTier, subDepthFor, type SafetyTier } from '../../../shared/safety'

const phaseKeys: Record<ComparePhase, TranslationKey> = {
  scan: 'comparePhaseScan',
  quick: 'comparePhaseQuick',
  hash: 'comparePhaseHash',
  folders: 'comparePhaseFolders'
}

const typeFilters: { value: FileKind | 'all'; labelKey: TranslationKey }[] = [
  { value: 'all', labelKey: 'allTypes' },
  { value: 'image', labelKey: 'images' },
  { value: 'audio', labelKey: 'musicLabel' },
  { value: 'video', labelKey: 'video' },
  { value: 'document', labelKey: 'documents' }
]

interface Sides {
  sources: string[]
  targets: string[]
  excludes: string[]
}

/** 樹狀結果的葉節點：群組＋項目 */
interface CompareResultItem {
  group: CompareGroup
  item: CompareItem
  index: number
}

function toFileEntry(item: CompareItem): FileEntry {
  return {
    name: item.name,
    path: item.path,
    isDirectory: item.isDirectory,
    size: item.size,
    mtime: item.mtime,
    ext: item.isDirectory ? '' : fileExtension(item.name)
  }
}

function toGuardItem(group: CompareGroup, item: CompareItem): OperationGuardItem {
  return {
    path: item.path,
    isDirectory: item.isDirectory,
    size: item.isDirectory ? null : group.size,
    mtime: item.mtime,
    // 默認比對的 name: 只是分組鍵；只有真正的 SHA-256 才供清理前複核
    hash: group.kind === 'file' && /^[0-9a-f]{64}$/.test(group.hash) ? group.hash : undefined
  }
}

/** 清理前驗證用：勾選項目與所有群組的主要保留 */
function buildOperationGuard(
  groups: CompareGroup[],
  keeps: Record<string, string>,
  selected: string[]
): OperationGuard {
  const selectedSet = new Set(selected)
  const items: OperationGuardItem[] = []
  for (const group of groups) {
    for (const item of group.items) {
      if (selectedSet.has(item.path)) items.push(toGuardItem(group, item))
    }
  }
  const keepItems: OperationGuardItem[] = []
  for (const group of groups) {
    const keep = group.items.find((item) => item.path === keeps[group.id])
    if (keep) keepItems.push(toGuardItem(group, keep))
  }
  return { items, keeps: keepItems }
}

export function CompareView({ hidden = false }: { hidden?: boolean }): ReactElement {
  const cwd = useAppStore((state) => state.cwd)
  const devices = useAppStore((state) => state.devices)
  const useDefaultExclusions = useAppStore((state) => state.settings.useDefaultExclusions)
  const safetyConfig = useAppStore((state) => state.settings.safety)
  const customTypes = useAppStore((state) => state.settings.customFileTypes)
  const saveSettings = useAppStore((state) => state.saveSettings)
  const compareRequest = useAppStore((state) => state.compareRequest)
  const setCompareSummary = useAppStore((state) => state.setCompareSummary)
  const directoryVersion = useAppStore((state) => state.directoryVersion)
  const reloadDir = useAppStore((state) => state.reloadDir)
  const [sourceSelection, setSourceSelection] = useState<CompareSelection>(
    cwd ? { includes: [{ path: cwd, isDirectory: true }], excludes: [] } : emptyCompareSelection
  )
  const [targetSelection, setTargetSelection] = useState<CompareSelection>(emptyCompareSelection)
  // 條件一決定掃描對象：檔案或資料夾擇一
  const compareTarget = safetyConfig.lastTarget ?? 'file'
  const includeFiles = compareTarget === 'file'
  const includeFolders = compareTarget === 'folder'
  const sameFolderName = true
  const [includeHidden, setIncludeHidden] = useState(false)
  /** 下層資料夾層數：只保留目標區此層數內的項目；0 表示不分層 */
  const subDepth = subDepthFor(safetyConfig, compareTarget)
  /** 比對深度由條件二選中的組推導：SHA→完整、指紋→64KB、都没有→只比名稱 */
  const contentMode = useMemo(
    () => contentModeForTier(safetyConfig, compareTarget, safetyConfig.lastTier ?? 1),
    [safetyConfig, compareTarget]
  )
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle')
  const [progress, setProgress] = useState<CompareProgress | null>(null)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [keeps, setKeeps] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [verifySelected, setVerifySelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [groupKind, setGroupKind] = useState<'all' | 'file' | 'folder'>('all')
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [groupSearch, setGroupSearch] = useState('')
  const [resultSort, setResultSort] = useState<CompareSort>('date-desc')
  const [addingType, setAddingType] = useState(false)
  const [draftType, setDraftType] = useState('')
  const [typeError, setTypeError] = useState('')
  const [scanReference, setScanReference] = useState<string | null>(null)
  const [operation, setOperation] = useState<OperationDialogRequest | null>(null)
  const [extraDialog, setExtraDialog] = useState<CompareItem[] | null>(null)
  /** 第三組項目待確認的操作 */
  const [tier3Pending, setTier3Pending] = useState<{ type: 'move' | 'delete'; count: number } | null>(null)
  /** 刪除前正在補算完整 SHA-256 */
  const [upgrading, setUpgrading] = useState(false)
  const [resultsOpen, setResultsOpen] = useState(false)
  /** 使用者按下驗證後才產生的深度比對結果 */
  const [verified, setVerified] = useState<Record<string, { identical: boolean; message?: string }>>({})
  const [previewMembersItem, setPreviewMembersItem] = useState<CompareItem | null>(null)
  const [memberActions, setMemberActions] = useState<Record<string, 'keep' | 'move' | 'delete'>>({})
  const [verifying, setVerifying] = useState(false)
  /** 同名區塊 / 路徑樹狀 / 圖譜視圖切換；預設路徑樹狀（保持原有行為） */
  const [viewMode, setViewMode] = useState<'group' | 'path' | 'graph'>('path')
  /** 資料夾差異分析快取（每個 group 一份） */
  const [analyzedResults, setAnalyzedResults] = useState<Record<string, QuickFolderAnalysisResult>>({})
  /** 正在跑分析的 group */
  const [groupAnalyzing, setGroupAnalyzing] = useState<Record<string, boolean>>({})
  /** 同名區塊中，哪些群組的差異內容已展開 */
  const [expandedDifferences, setExpandedDifferences] = useState<Record<string, boolean>>({})
  /** 來源／目標樹狀區高度，可拖曳分隔線調整 */
  const [treeHeight, setTreeHeight] = useState(240)
  const jobRef = useRef<string | null>(null)
  /** jobId 尚未回傳前就按下取消，取得 jobId 後必須立刻補送取消 */
  const pendingCancelRef = useRef(false)
  const { t } = useI18n()
  const tRef = useRef(t)
  tRef.current = t
  /** 只在第一次取得目前資料夾時預填來源，之後不覆蓋使用者選擇 */
  const seededRef = useRef(Boolean(cwd))

  useEffect(() => {
    if (seededRef.current || !cwd || compareRequest) return
    seededRef.current = true
    setSourceSelection({ includes: [{ path: cwd, isDirectory: true }], excludes: [] })
  }, [cwd, compareRequest])

  useEffect(() => {
    let active = true
    const requested = new Set<string>()
    for (const selection of [sourceSelection, targetSelection]) {
      for (const item of selection.includes) requested.add(item.path)
      for (const path of selection.excludes) requested.add(path)
    }
    if (requested.size === 0) return
    void window.api.existingPaths([...requested]).then((paths) => {
      if (!active) return
      const existing = new Set(paths)
      const keep = (path: string) => !requested.has(path) || existing.has(path)
      setSourceSelection((current) => ({
        includes: current.includes.filter((item) => keep(item.path)),
        excludes: current.excludes.filter(keep)
      }))
      setTargetSelection((current) => ({
        includes: current.includes.filter((item) => keep(item.path)),
        excludes: current.excludes.filter(keep)
      }))
    }).catch(() => undefined)
    return () => {
      active = false
    }
  }, [directoryVersion])

  useEffect(() => {
    const offProgress = window.api.onCompareProgress((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      setProgress(payload)
    })
    const offDone = window.api.onCompareDone((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      jobRef.current = payload.jobId
      pendingCancelRef.current = false
      setResult(payload)
      setStatus('done')
      setProgress(null)
      setResultsOpen(true)
      setSelected([])
      setVerifySelected([])
      setKeeps({})
      setExpanded({})
      setVerified({})
      const offline = payload.skipped.filter((item) => item.reason === 'offline').length
      if (offline > 0) {
        setNotice(tRef.current('compareOfflineNotice', { count: offline }))
      }
    })
    const offError = window.api.onCompareError((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      pendingCancelRef.current = false
      setStatus('error')
      setError(payload.message)
      setProgress(null)
    })
    const offCancelled = window.api.onCompareCancelled((jobId) => {
      if (jobRef.current && jobId !== jobRef.current) return
      pendingCancelRef.current = false
      setStatus('cancelled')
      setProgress(null)
    })
    return () => {
      offProgress()
      offDone()
      offError()
      offCancelled()
      if (jobRef.current) void window.api.cancelCompare(jobRef.current)
    }
  }, [])

  const selectionReference =
    sourceSelection.includes.length === 1 && !sourceSelection.includes[0].isDirectory
      ? sourceSelection.includes[0].path
      : null
  const scopePaths = useMemo(() => {
    const seen = new Set<string>()
    const paths: string[] = []
    for (const path of [...selectionPaths(sourceSelection), ...selectionPaths(targetSelection)]) {
      if (seen.has(path)) continue
      seen.add(path)
      paths.push(path)
    }
    return paths
  }, [sourceSelection, targetSelection])

  const groups = useMemo(() => result?.groups ?? [], [result])
  /** 每個群組的安全分組：1 = 絕對安全、2 = 基本安全、3 = 部分吻合 */
  const tierOf = useMemo(() => {
    const map: Record<string, SafetyTier> = {}
    for (const group of groups) map[group.id] = classifyGroup(group, safetyConfig).tier
    return map
  }, [groups, safetyConfig])
  /** 結果頁顯示的來源／目標名稱（完整路徑放在 title） */
  const sourceLabel = (result?.sourceRoots ?? []).map(humanPathName).join(' / ')
  const targetLabel = (result?.targetRoots ?? []).map(humanPathName).join(' / ')
  const scopeSummary = result
    ? t('compareScopeSummary', {
        source: sourceLabel,
        target: targetLabel || t('compareSelfCompare')
      })
    : ''
  const scopeTitle = result ? [...result.sourceRoots, ...result.targetRoots].join('\n') : ''
  const validation = useMemo(() => validateCompareSelection(groups, keeps, selected), [groups, keeps, selected])
  const visibleGroups = useMemo(() => {
    const keyword = groupSearch.trim().toLowerCase()
    const filtered = groups
      .map((group, index) => ({ group, index }))
      .filter(({ group }) => {
        if (safetyConfig.lastTier === 1 && tierOf[group.id] !== 1) return false
        if (groupKind !== 'all' && group.kind !== groupKind) return false
        // 結果清單只保留目標項目，來源參考檔不會出現，因此僅在無目標範圍時才用參考檔過濾
        if (scanReference && (result?.targetRoots.length ?? 0) === 0 && !group.items.some((item) => item.path === scanReference)) return false
        if (typeFilter !== 'all') {
          const matchName = (name: string) =>
            typeFilter.startsWith('ext:')
              ? matchesExtension(name, false, typeFilter.slice(4))
              : matchesKind(name, false, typeFilter as FileKind)
          if (group.kind === 'file') {
            if (!matchName(group.items[0].name)) return false
          } else {
            const hasMatchingMember = group.items.some((item) => item.members.some((m) => matchName(m.relativePath)))
            if (!hasMatchingMember) return false
          }
        }
        if (keyword && !group.items.some((item) => item.name.toLowerCase().includes(keyword) || item.path.toLowerCase().includes(keyword))) {
          return false
        }
        return true
      })
    return sortCompareGroups(filtered, resultSort)
  }, [groups, groupKind, typeFilter, groupSearch, scanReference, resultSort, result, safetyConfig.lastTier, tierOf])

  /** 每個群組在完整結果中的序號，供樹狀列顯示群組標籤 */
  const groupIndex = useMemo(() => new Map(groups.map((group, index) => [group.id, index])), [groups])
  const resultTree = useMemo(() => {
    const entries = visibleGroups.flatMap(({ group }) =>
      group.items.map((item) => ({
        key: `${group.id}:${item.path}`,
        path: item.path,
        name: item.name,
        isDirectory: item.isDirectory,
        item: { group, item, index: groupIndex.get(group.id) ?? 0 }
      }))
    )
    return buildResultTree(entries, (left, right) => {
      if (resultSort === 'name') return left.item.item.name.localeCompare(right.item.item.name)
      if (resultSort === 'date-desc' || resultSort === 'date-asc') {
        const delta = groupSortTime(left.item.group) - groupSortTime(right.item.group)
        if (delta !== 0) return resultSort === 'date-desc' ? -delta : delta
        return right.item.group.size - left.item.group.size
      }
      return right.item.group.size - left.item.group.size
    })
  }, [visibleGroups, groupIndex, resultSort])
  const treeFolderKeys = useMemo(() => collectResultTreeFolderKeys(resultTree), [resultTree])
  const allExpanded = treeFolderKeys.length > 0 && treeFolderKeys.every((key) => expanded[key])
  /** 主要保留不可清理，資料夾連動勾選時略過 */
  const keepPaths = useMemo(() => new Set(Object.values(keeps)), [keeps])
  const toggleLeaves = (leaves: ResultTreeLeaf<CompareResultItem>[], checked: boolean): void => {
    const paths = leaves.map((leaf) => leaf.item.item.path).filter((path) => !keepPaths.has(path))
    if (paths.length === 0) return
    setSelected((current) =>
      checked ? [...new Set([...current, ...paths])] : current.filter((path) => !paths.includes(path))
    )
  }

  // ── GroupBlockList 專用回調 ──────────────────────────────────────────
  const gbIsItemChecked = (group: CompareGroup, item: CompareItem): boolean => {
    // 主要保留不可清理；只顯示可清理的 target 側項目
    if (keeps[group.id] === item.path) return false
    return selected.includes(item.path)
  }

  const gbIsItemDisabled = (group: CompareGroup, item: CompareItem): boolean =>
    keeps[group.id] === item.path

  const gbToggleItem = (_group: CompareGroup, item: CompareItem, checked: boolean): void => {
    if (gbIsItemDisabled(_group, item)) return
    setSelected((current) =>
      checked ? [...new Set([...current, item.path])] : current.filter((path) => path !== item.path)
    )
  }

  const gbToggleGroup = (group: CompareGroup, checked: boolean): void => {
    const keepPath = keeps[group.id]
    const targets = group.items.filter((item) => item.path !== keepPath)
    const paths = targets.map((item) => item.path)
    if (checked) {
      setSelected((current) => [...new Set([...current, ...paths])])
    } else {
      const remove = new Set(paths)
      setSelected((current) => current.filter((path) => !remove.has(path)))
    }
  }

  /** 跑資料夾差異分析並快取（CompareView 跨側比對：target 當 keep，source 當 sourcePaths） */
  const runContentAnalysisOnly = async (groupId: string): Promise<void> => {
    const group = visibleGroups.find(({ group }) => group.id === groupId)?.group ?? groups.find((g) => g.id === groupId)
    if (!group || group.kind !== 'folder' || group.items.length < 2) return

    if (analyzedResults[groupId]) return

    const targetItem = group.items.find((item) => item.side === 'target')
    const sourceItems = group.items.filter((item) => item.side === 'source')
    if (!targetItem || sourceItems.length === 0) return

    setGroupAnalyzing((current) => ({ ...current, [groupId]: true }))
    try {
      const analysis = await window.api.analyzeQuickFolderDifferences({
        groups: [{
          id: group.id,
          keepPath: targetItem.path,
          sourcePaths: sourceItems.map((item) => item.path)
        }]
      })
      setAnalyzedResults((current) => ({ ...current, [groupId]: analysis }))
    } catch (cause) {
      console.error('analyzeQuickFolderDifferences failed:', cause)
    } finally {
      setGroupAnalyzing((current) => {
        const next = { ...current }
        delete next[groupId]
        return next
      })
    }
  }

  const gbToggleDifference = (groupId: string): void => {
    if (!expandedDifferences[groupId] && !analyzedResults[groupId]) {
      void runContentAnalysisOnly(groupId)
    }
    setExpandedDifferences((current) => ({ ...current, [groupId]: !current[groupId] }))
  }

  const setKeep = (groupId: string, path: string | null): void => {
    setKeeps((current) => {
      if (!path) {
        const next = { ...current }
        delete next[groupId]
        return next
      }
      return { ...current, [groupId]: path }
    })
    if (path) setSelected((current) => current.filter((item) => item !== path))
  }
  const toggleVerify = (groupId: string): void => {
    setVerifySelected((current) =>
      current.includes(groupId) ? current.filter((id) => id !== groupId) : [...current, groupId]
    )
  }
  const blockReason = selected.length === 0 ? t('compareBlockNoSelection') : validation.errors[0] ?? ''

  const addCustomType = async () => {
    const ext = normalizeExtension(draftType)
    if (!ext) {
      setAddingType(false)
      setDraftType('')
      return
    }
    if (!customTypes.includes(ext) && customTypes.length >= MAX_CUSTOM_TYPES) {
      setTypeError(t('customTypeLimit'))
      return
    }
    if (!customTypes.includes(ext)) {
      try {
        await saveSettings({ customFileTypes: [...customTypes, ext] })
      } catch (cause) {
        setTypeError((cause as Error).message)
        return
      }
    }
    setTypeFilter(`ext:${ext}`)
    setAddingType(false)
    setDraftType('')
    setTypeError('')
  }

  const removeCustomType = async (ext: string) => {
    try {
      await saveSettings({ customFileTypes: customTypes.filter((item) => item !== ext) })
      if (typeFilter === `ext:${ext}`) setTypeFilter('all')
      setTypeError('')
    } catch (cause) {
      setTypeError((cause as Error).message)
    }
  }

  /** 可見結果中可清理的 target 側 item 路徑（主要保留不可清理） */
  const visibleTargetPaths = useMemo(
    () =>
      visibleGroups.flatMap(({ group }) =>
        group.items
          .filter((item) => item.side === 'target' && item.path !== keeps[group.id])
          .map((item) => item.path)
      ),
    [visibleGroups, keeps]
  )

  /** 全選可見結果中的 target 項目；已全選時改為清除 */
  const toggleSelectAll = () => {
    const allSelected = visibleTargetPaths.length > 0 && visibleTargetPaths.every((path) => selected.includes(path))
    if (allSelected) {
      setSelected((current) => current.filter((path) => !visibleTargetPaths.includes(path)))
    } else {
      setSelected((current) => [...new Set([...current, ...visibleTargetPaths])])
    }
  }

  useEffect(() => {
    setCompareSummary({ selected: validation.selectedItems.length, bytes: validation.selectedBytes })
  }, [validation, setCompareSummary])

  /** 送取消；worker 已結束時直接讓 UI 回到可操作狀態 */
  const cancelJobRef = useRef((jobId: string) => {
    void window.api.cancelCompare(jobId).then((accepted) => {
      if (!accepted) {
        setStatus('cancelled')
        setProgress(null)
      }
    })
  })

  const requestCancel = () => {
    const jobId = jobRef.current
    if (jobId) {
      cancelJobRef.current(jobId)
      return
    }
    // startCompare 尚未回傳 jobId，先記住，取得後立刻取消
    pendingCancelRef.current = true
  }

  /** 對結果列表中勾選的群組執行深度驗證，包含未列入清理清單的來源對照路徑 */
  const runVerify = async () => {
    const selectedSet = new Set(verifySelected)
    const targets = groups
      .filter((group) => selectedSet.has(group.id))
      .map((group) => ({
        id: group.id,
        kind: group.kind,
        paths: [...(group.referenceItems ?? []), ...group.items].map((item) => item.path)
      }))
    if (targets.length === 0) return
    setVerifying(true)
    try {
      const results = await window.api.verifyCompare(targets)
      setVerified((current) => {
        const next = { ...current }
        for (const result of results) next[result.id] = { identical: result.identical, message: result.message }
        return next
      })
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setVerifying(false)
    }
  }

  const startSplit = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = treeHeight
    // 拖曳期間改由視窗接收事件，避免游標離開分隔線或重新渲染後中斷
    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientY - startY
      const max = Math.max(160, window.innerHeight - 320)
      setTreeHeight(Math.min(Math.max(startHeight + delta, 120), max))
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  const runCompare = async (paths: string[], sides: Sides, reference: string | null) => {
    if (paths.length === 0) {
      setError(t('compareSelectSourcesFirst'))
      return
    }
    setError('')
    setNotice('')
    setResult(null)
    setResultsOpen(false)
    setSelected([])
    setVerifySelected([])
    setKeeps({})
    setVerified({})
    setScanReference(reference)
    setStatus('running')
    pendingCancelRef.current = false
    try {
      const jobId = await window.api.startCompare({
        sources: paths,
        sourceRoots: sides.sources,
        targetRoots: sides.targets,
        excludedPaths: sides.excludes,
        exclusions: useDefaultExclusions ? DEFAULT_EXCLUSIONS : [],
        includeHidden,
        includeFiles,
        includeFolders,
        maxDepth: null,
        sameFolderName,
        contentMode,
        subDepth
      })
      jobRef.current = jobId
      if (pendingCancelRef.current) {
        pendingCancelRef.current = false
        cancelJobRef.current(jobId)
      }
    } catch (cause) {
      pendingCancelRef.current = false
      setStatus('error')
      setError((cause as Error).message)
    }
  }

  const start = () => {
    runCompare(
      scopePaths,
      {
        sources: selectionPaths(sourceSelection),
        targets: selectionPaths(targetSelection),
        excludes: [...selectionExcludes(sourceSelection), ...selectionExcludes(targetSelection)]
      },
      selectionReference
    )
  }

  const runCompareRef = useRef(runCompare)
  runCompareRef.current = runCompare
  const handledRequestRef = useRef(0)

  useEffect(() => {
    if (!compareRequest || compareRequest.nonce === handledRequestRef.current) return
    handledRequestRef.current = compareRequest.nonce
    const { reference, scope } = compareRequest
    setSourceSelection({ includes: [{ path: reference, isDirectory: false }], excludes: [] })
    setTargetSelection(scope ? { includes: [{ path: scope, isDirectory: true }], excludes: [] } : emptyCompareSelection)
    void runCompareRef.current(
      scope ? [reference, scope] : [reference],
      { sources: [reference], targets: scope ? [scope] : [], excludes: [] },
      reference
    )
  }, [compareRequest])

  /** 第二組項目在刪除前補算完整 SHA-256；內容不一致就中止整個操作 */
  const upgradeTier2 = async (paths: string[] = selected): Promise<boolean> => {
    const targets = groups
      .filter(
        (group) =>
          (tierOf[group.id] ?? 3) === 2 &&
          group.hashKind !== 'sha' &&
          group.items.some((item) => paths.includes(item.path))
      )
      .map((group) => ({
        id: group.id,
        kind: group.kind,
        paths: [...(group.referenceItems ?? []), ...group.items].map((item) => item.path)
      }))
    if (targets.length === 0) return true
    setUpgrading(true)
    try {
      const results = await window.api.verifyCompare(targets)
      setVerified((current) => {
        const next = { ...current }
        for (const result of results) next[result.id] = { identical: result.identical, message: result.message }
        return next
      })
      const failed = results.find((result) => !result.identical)
      if (failed) {
        const name = groups.find((group) => group.id === failed.id)?.items[0]?.name ?? ''
        setError(t('safetyShaUpgradeFailed', { name }))
        return false
      }
      return true
    } catch (cause) {
      setError((cause as Error).message)
      return false
    } finally {
      setUpgrading(false)
    }
  }

  const performOperation = async (type: 'move' | 'delete', paths?: string[]) => {
    const pathsToUse = paths ?? selected
    const current = paths ? validateCompareSelection(groups, keeps, paths) : validation
    if (type === 'delete' && !(await upgradeTier2(pathsToUse))) return
    // 刪除含額外內容的資料夾時，先讓使用者決定保留／刪除／搬移
    if (type === 'delete') {
      const withExtra = current.selectedItems.filter(hasExtraContent)
      if (withExtra.length > 0) {
        setExtraDialog(withExtra)
        return
      }
    }
    const ignored = Object.fromEntries(
      current.selectedItems
        .filter((item) => item.isDirectory && (item.ignoredFiles ?? 0) > 0)
        .map((item) => [item.path, { files: item.ignoredFiles ?? 0, bytes: item.ignoredBytes ?? 0 }])
    )
    setOperation({
      type,
      entries: current.selectedItems.map(toFileEntry),
      guard: buildOperationGuard(groups, keeps, pathsToUse),
      ignored
    })
  }

  const openOperation = (type: 'move' | 'delete', paths?: string[]) => {
    const current = paths ? validateCompareSelection(groups, keeps, paths) : validation
    if (!current.valid) return
    // 第三組（僅部分條件吻合）勾選後要先額外確認
    const tier3Count = current.selectedItems.filter((item) => {
      const group = groups.find((entry) => entry.items.some((row) => row.path === item.path))
      return group ? (tierOf[group.id] ?? 3) === 3 : false
    }).length
    if (tier3Count > 0) {
      setTier3Pending({ type, count: tier3Count })
      return
    }
    void performOperation(type, paths)
  }

  /** 圖譜節點直接觸發移動／刪除：先同步勾選，再走既有安全流程 */
  const runGraphOperation = (type: 'move' | 'delete', paths: string[]): void => {
    setSelected(paths)
    openOperation(type, paths)
  }

  /** 差異內容（同名區塊與圖譜共用） */
  const renderGroupDifference = (group: CompareGroup): ReactElement | null => {
    const analysis = analyzedResults[group.id]
    if (!analysis?.groups?.[0]) {
      return <div className="empty-state" style={{ padding: '4px 0' }}><small>{t('quickNoResultsHint')}</small></div>
    }
    const target = analysis.groups[0]
    const hasAnyDiff = target.sources.some((s) => s.differences.length > 0)
    if (!hasAnyDiff) {
      return (
        <div className="empty-state" style={{ padding: '8px 0' }}>
          <span className="badge green">{t('groupDiffEqual')}</span>
          <small>{t('groupDiffEqualHint')}</small>
        </div>
      )
    }
    return (
      <div className="group-block-diff-inner">
        {target.sources.map((source) => (
          <div key={source.sourcePath} className="group-block-diff-source">
            <strong title={source.sourcePath}>{source.sourcePath}</strong>
            {source.differences.length > 0 ? (
              <>
                <span className="badge amber">{t('quickDifferenceCount', { count: source.differences.length })}</span>
                {source.differences.slice(0, 20).map((entry) => (
                  <div key={`${entry.relativePath}-${entry.reason}`} className="group-block-diff-entry">
                    <span className={`badge ${entry.reason === 'unique' ? 'blue' : entry.reason === 'content' || entry.reason === 'type' ? 'red' : entry.reason === 'newer' ? 'green' : entry.reason === 'older' ? 'gray' : 'amber'}`} title={entry.message}>{t('quickDiffContent')}</span>
                    <span className="group-block-diff-path" title={entry.relativePath}>{entry.relativePath}</span>
                    {entry.size != null ? <small>{formatBytes(entry.size)}</small> : null}
                    {entry.mtime != null ? <small>{formatDate(entry.mtime)}</small> : null}
                  </div>
                ))}
              </>
            ) : (
              <span className="badge green">{t('groupDiffEqual')}</span>
            )}
          </div>
        ))}
      </div>
    )
  }

  const confirmExtra = async (actions: Record<string, ExtraContentAction>, destination: string) => {
    const plan = buildCleanupPlan(validation.selectedItems, actions)
    if (plan.movePaths.length > 0) {
      const batch = await window.api.moveItems({
        sources: plan.movePaths,
        destination,
        conflict: 'rename'
      })
      const failed = batch.results.find((result) => result.status === 'failed')
      if (failed) {
        throw new Error(t('extraMoveFailed', { message: failed.message ?? '' }))
      }
    }
    setExtraDialog(null)
    setOperation({
      type: 'delete',
      entries: plan.deleteEntries,
      guard: buildOperationGuard(groups, keeps, selected),
      ignored: {}
    })
  }

  return (
    <section className="view compare-view" hidden={hidden}>
      <div className="view-head compare-heading">
        <div>
          <div className="eyebrow">{t('modeCompare')}</div>
          <h1 className="view-title">{t('compareTitle')}</h1>
          <p className="compare-subtitle">{t('compareSubtitle')}</p>
        </div>
      </div>

      <div className="compare-setup">
        <div className="setup-label">{t('compareScopeLabel')}</div>
        <div className="dual-tree" style={{ '--tree-height': `${treeHeight}px` } as CSSProperties}>
          <CompareTree
            title={t('compareSourcePane')}
            devices={devices}
            selection={sourceSelection}
            includeHidden={includeHidden}
            refreshVersion={directoryVersion}
            disabled={status === 'running'}
            onToggle={(node) =>
              setSourceSelection((current) => toggleCompareSelection(current, node.path, node.isDirectory))
            }
            onClear={() => setSourceSelection(emptyCompareSelection)}
            onAddCurrent={
              cwd ? () => setSourceSelection({ includes: [{ path: cwd, isDirectory: true }], excludes: [] }) : undefined
            }
          />
          <CompareTree
            title={t('compareTargetPane')}
            devices={devices}
            selection={targetSelection}
            includeHidden={includeHidden}
            refreshVersion={directoryVersion}
            disabled={status === 'running'}
            onToggle={(node) =>
              setTargetSelection((current) => toggleCompareSelection(current, node.path, node.isDirectory))
            }
            onClear={() => setTargetSelection(emptyCompareSelection)}
          />
        </div>
        <div
          className="compare-splitter"
          role="separator"
          aria-orientation="horizontal"
          onPointerDown={startSplit}
        >
          <span />
        </div>
        {selectionReference ? (
          <div className="reference-hint">
            <span className="badge blue">{t('compareReferenceBadge')}</span>
            <span>{t('compareReferenceHint', { name: humanPathName(selectionReference) })}</span>
          </div>
        ) : null}
        <div className="setup-label">{t('compareOptionsLabel')}</div>
        <div className="compare-options">
          <label><input type="checkbox" checked={includeHidden} onChange={(event) => setIncludeHidden(event.target.checked)} />{t('compareIncludeHidden')}</label>
          <span className="toolbar-spacer" />
          <span className="badge gray">{t('compareScopeCount', { count: scopePaths.length })}</span>
          {status === 'running' ? (
            <button className="btn" onClick={requestCancel}>{t('compareCancel')}</button>
          ) : (
            <button className="btn primary" disabled={scopePaths.length === 0} onClick={() => void start()}>
              <Icon name="scan" className="sm" />{t('compareStart')}
            </button>
          )}
          {result && !resultsOpen ? (
            <button className="btn" onClick={() => setResultsOpen(true)}>
              {t('compareViewResults')}
            </button>
          ) : null}
        </div>
        <TierPanel
          config={safetyConfig}
          disabled={status === 'running'}
          onChange={(next) => void saveSettings({ safety: next })}
        />
      </div>

      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="notice error">{error}</div> : null}
      {result?.excludedSources.length ? (
        <div className="notice">
          {t('compareExcludedSources', { list: result.excludedSources.join(t('reasonsSeparator')) })}
        </div>
      ) : null}
      {result && (result.protectedSkipped ?? 0) > 0 ? (
        <div className="notice">{t('compareProtectedSkipped', { count: result.protectedSkipped })}</div>
      ) : null}
      {result && result.skipped.length > 0 ? (
        <div className="notice" title={result.skipped.map((item) => `${item.path}（${item.reason}）`).join('\n')}>
          {t('compareSkippedNotice', { count: result.skipped.length })}
        </div>
      ) : null}

      {status === 'running' ? (
        <div className="compare-progress-box">
          <span className="status-dot running" />
          <strong>{t(phaseKeys[progress?.phase ?? 'scan'])}</strong>
          <div className="compare-progress-track">
            <div style={{ width: progress?.total ? `${Math.round((progress.processed / progress.total) * 100)}%` : '12%' }} />
          </div>
          <span>{progress?.processed ?? 0} / {progress?.total ?? '—'}</span>
          <span>{t('compareCacheHits', { count: progress?.cacheHits ?? 0 })}</span>
          <small title={progress?.currentPath}>{progress?.currentPath}</small>
        </div>
      ) : null}

      {status === 'idle' || status === 'cancelled' || (status === 'done' && groups.length === 0) ? (
        <div className="compare-results">
          <div className="empty-state">
            <Icon name={status === 'cancelled' ? 'refresh' : status === 'done' ? 'check' : 'scan'} />
            <strong>
              {status === 'cancelled'
                ? t('compareCancelled')
                : status === 'done'
                  ? scanReference
                    ? t('compareNoSameReference')
                    : t('compareNoDuplicates')
                  : t('compareIdleTitle')}
            </strong>
            <span>
              {status === 'done'
                ? scanReference
                  ? t('compareNoSameHint')
                  : t('compareNoDuplicatesHint')
                : t('compareIdleHint')}
            </span>
          </div>
        </div>
      ) : null}

      {result && resultsOpen ? (
        <div className="result-modal-backdrop">
          <div className="result-modal" role="dialog" aria-modal="true" aria-label={t('compareResultsTitle')}>
            <div className="result-modal-head">
              <Icon name="scan" />
              <strong>{t('compareResultsTitle')}</strong>
              <span className="result-scope" title={scopeTitle}>{scopeSummary}</span>
              <span className="badge gray">{t('compareGroupsCount', { count: groups.length })}</span>
              <span className="toolbar-spacer" />
              <button className="btn small" onClick={() => setResultsOpen(false)}>
                {t('compareCloseResults')}
              </button>
            </div>
            <div className="result-modal-body">
              <div className="compare-summary">
            <strong>{t('compareGroupsCount', { count: groups.length })}</strong>
            <span>{t('compareCopies', { count: groups.reduce((sum, group) => sum + group.items.length, 0) })}</span>
            <span>
              {t('comparePendingClean')} <strong>{validation.selectedItems.length}</strong>{' '}
              {t('compareUnitItems')}
            </span>
            <span>
              {t('compareReclaim')} <strong>{formatBytes(validation.selectedBytes)}</strong>
            </span>
            <span>
              {t('compareScanSummary', {
                files: result.files.toLocaleString(),
                folders: result.folders.toLocaleString()
              })}
            </span>
            <span>{t('compareCacheHits', { count: result.cacheHits })}</span>
            <span>{result.durationMs} ms</span>
            {result.skipped.length ? (
              <span className="badge amber" title={result.skipped.map((item) => `${item.path}（${item.reason}）`).join('\n')}>
                {t('compareSkippedBadge', { count: result.skipped.length })}
              </span>
            ) : null}
            <span className="toolbar-spacer" />
            {viewMode === 'path' ? (
              <button
                className="btn small"
                disabled={treeFolderKeys.length === 0}
                onClick={() =>
                  setExpanded(
                    allExpanded
                      ? {}
                      : Object.fromEntries(treeFolderKeys.map((key) => [key, true]))
                  )
                }
              >
                {allExpanded ? t('compareCollapseAll') : t('compareExpandAll')}
              </button>
            ) : null}
            <div className="view-switch">
              <button className={viewMode === 'group' ? 'active' : ''} onClick={() => setViewMode('group')}>{t('groupBlockViewGroup')}</button>
              <button className={viewMode === 'path' ? 'active' : ''} onClick={() => setViewMode('path')}>{t('groupBlockViewPath')}</button>
              <button className={viewMode === 'graph' ? 'active' : ''} onClick={() => setViewMode('graph')}>{t('groupBlockViewGraph')}</button>
            </div>
          </div>
          <div className="filter-bar">
            <input
              className="group-search"
              type="search"
              placeholder={t('compareSearchPlaceholder')}
              aria-label={t('compareSearchPlaceholder')}
              value={groupSearch}
              onChange={(event) => setGroupSearch(event.target.value)}
            />
            <button
              className="btn sm"
              disabled={visibleTargetPaths.length === 0}
              onClick={toggleSelectAll}
              title={visibleTargetPaths.length > 0 && visibleTargetPaths.every((p) => selected.includes(p)) ? t('compareClearSelection') : t('compareSelectAll')}
            >
              {visibleTargetPaths.length > 0 && visibleTargetPaths.every((p) => selected.includes(p)) ? t('compareClearSelection') : t('compareSelectAll')}
            </button>
            <div className="view-switch">
              <button className={groupKind === 'all' ? 'active' : ''} onClick={() => setGroupKind('all')}>{t('compareGroupsAll')}</button>
              <button className={groupKind === 'file' ? 'active' : ''} onClick={() => setGroupKind('file')}>{t('compareOnlyFiles')}</button>
              <button className={groupKind === 'folder' ? 'active' : ''} onClick={() => setGroupKind('folder')}>{t('compareOnlyFolders')}</button>
            </div>
            <div className="type-chips">
              {typeFilters.map((filter) => (
                <button
                  key={filter.value}
                  className={`type-chip${typeFilter === filter.value ? ' active' : ''}`}
                  onClick={() => setTypeFilter(filter.value)}
                >
                  {t(filter.labelKey)}
                </button>
              ))}
              {customTypes.map((ext) => (
                <span key={ext} className={`type-chip custom${typeFilter === `ext:${ext}` ? ' active' : ''}`}>
                  <button className="chip-label" onClick={() => setTypeFilter(`ext:${ext}`)}>
                    .{ext}
                  </button>
                  <button
                    className="chip-remove"
                    aria-label={t('removeCustomType', { ext })}
                    onClick={() => void removeCustomType(ext)}
                  >
                    ×
                  </button>
                </span>
              ))}
              {addingType ? (
                <input
                  className="chip-input"
                  autoFocus
                  value={draftType}
                  placeholder={t('customTypePlaceholder')}
                  aria-label={t('addCustomType')}
                  onChange={(event) => setDraftType(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void addCustomType()
                    }
                    if (event.key === 'Escape') {
                      setAddingType(false)
                      setDraftType('')
                      setTypeError('')
                    }
                  }}
                  onBlur={() => void addCustomType()}
                />
              ) : (
                <button
                  className="type-chip add"
                  onClick={() => {
                    setAddingType(true)
                    setTypeError('')
                  }}
                >
                  {t('addCustomType')}
                </button>
              )}
              {typeError ? <span className="type-error">{typeError}</span> : null}
            </div>
            {scanReference ? (
              <span className="badge blue" title={scanReference}>
                {t('compareReferenceFile', { name: humanPathName(scanReference) })}
              </span>
            ) : null}
            <span className="toolbar-spacer" />
            <select
              className="compact-select"
              value={resultSort}
              onChange={(event) => setResultSort(event.target.value as CompareSort)}
              aria-label={t('compareSortLabel')}
            >
              <option value="size">{t('compareSortSize')}</option>
              <option value="date-desc">{t('compareSortDateDesc')}</option>
              <option value="date-asc">{t('compareSortDateAsc')}</option>
              <option value="name">{t('compareSortName')}</option>
            </select>
            <span className="badge gray">
              {t('compareShownGroups', { visible: visibleGroups.length, total: groups.length })}
            </span>
          </div>
          <div className="compare-results">
        {status === 'done' && groups.length > 0 && visibleGroups.length === 0 ? (
          <div className="empty-state">
            <Icon name="scan" />
            <strong>{t('compareNoFilterGroups')}</strong>
            <span>{t('compareNoFilterGroupsHint')}</span>
          </div>
        ) : null}
        {visibleGroups.length > 0 ? (
          viewMode === 'graph' ? (
            <GraphView
              groups={visibleGroups.map(({ group }) => group)}
              isItemChecked={gbIsItemChecked}
              isItemKept={(g, i) => keeps[g.id] === i.path}
              onToggleItem={gbToggleItem}
              onSetKeep={(g, i) => {
                setKeeps((current) => ({ ...current, [g.id]: i.path }))
              }}
              onMoveItem={(g, i) => runGraphOperation('move', [i.path])}
              onDeleteItem={(g, i) => runGraphOperation('delete', [i.path])}
              renderDifference={(groupId) => {
                const group = groups.find((entry) => entry.id === groupId)
                return group ? renderGroupDifference(group) : null
              }}
              onAnalyzeFolder={runContentAnalysisOnly}
            />
          ) : viewMode === 'group' ? (
            <GroupBlockList
              groups={visibleGroups.map(({ group }) => group)}
              isItemChecked={gbIsItemChecked}
              isItemDisabled={gbIsItemDisabled}
              onToggleItem={gbToggleItem}
              onToggleGroup={gbToggleGroup}
              renderItemInfo={(group, item) => {
                const sourceItem = group.items.find((entry) => entry.side === 'source')
                const targetItem = group.items.find((entry) => entry.side === 'target')
                const targetNewer = Boolean(sourceItem && targetItem && targetItem.mtime > sourceItem.mtime + 1000)
                const sourceNewer = Boolean(sourceItem && targetItem && sourceItem.mtime > targetItem.mtime + 1000)
                const newer = item.side === 'target' ? targetNewer : sourceNewer
                const newerTitle = item.side === 'target' && targetNewer && targetItem
                  ? t('compareExpiredTarget', { date: formatDate(targetItem.mtime) })
                  : sourceNewer && sourceItem
                    ? t('compareExpiredSource', { date: formatDate(sourceItem.mtime) })
                    : ''
                return (
                  <>
                    {item.isDirectory && item.members.length > 0 ? (
                      <button
                        type="button"
                        className="badge blue"
                        onClick={(event) => {
                          event.stopPropagation()
                          setMemberActions({})
                          setPreviewMembersItem(item)
                        }}
                      >
                        {`有 ${item.members.length} 個檔案不同`}
                      </button>
                    ) : null}
                    {newer ? <span className="badge red" title={newerTitle}>{t('compareNewerBadge')}</span> : null}
                    {item.isDirectory && (item.ignoredFiles ?? 0) > 0 ? (
                      <span
                        className="badge amber"
                        title={t('compareIgnoredItems', {
                          count: item.ignoredFiles ?? 0,
                          size: formatBytes(item.ignoredBytes ?? 0)
                        })}
                      >
                        {`+${item.ignoredFiles}`}
                      </span>
                    ) : null}
                    {item.isDirectory && item.members.length > 0 ? (
                      <span
                        className="badge gray"
                        title={item.members.slice(0, 100).map((member) => member.relativePath).join('\n')}
                      >
                        {t('compareMemberCount', { count: item.members.length })}
                      </span>
                    ) : null}
                  </>
                )
              }}
              renderItemActions={(group, item) => {
                const isKeep = keeps[group.id] === item.path
                const verifiedInfo = verified[group.id]
                const folderAnalysis = group.kind === 'folder' && group.items.length >= 2 ? analyzedResults[group.id] : undefined
                const folderDiff = folderAnalysis?.groups?.some((g) => g.sources.some((s) => s.differences.length > 0))
                const folderAnalyzing = Boolean(groupAnalyzing[group.id])
                return (
                  <>
                    {verifiedInfo ? (
                      <span
                        className={`badge ${verifiedInfo.identical ? 'green' : 'red'}`}
                        title={verifiedInfo.message}
                      >
                        {verifiedInfo.identical ? t('compareVerifyPass') : t('compareVerifyFail')}
                      </span>
                    ) : null}
                    {folderAnalysis ? (
                      <span className={`badge ${folderDiff ? 'red' : 'green'}`}>
                        {folderDiff ? t('quickDiffContent') : t('groupDiffEqual')}
                      </span>
                    ) : null}
                    {group.kind === 'folder' && group.items.length >= 2 && item.side === 'target' ? (
                      <button
                        className="btn small"
                        disabled={folderAnalyzing}
                        onClick={() => void gbToggleDifference(group.id)}
                        title={t('groupBlockDifferences')}
                      >
                        <Icon name="chevron" className={`sm${expandedDifferences[group.id] ? ' expanded' : ''}`} />
                        {folderAnalyzing
                          ? t('quickCompareLoading')
                          : folderAnalysis
                            ? t('quickCompareContentDone')
                            : t('quickCompareContent')}
                      </button>
                    ) : null}
                    <label className="verify-check" title={t('compareVerifyHint')}>
                      <input
                        type="checkbox"
                        checked={verifySelected.includes(group.id)}
                        onChange={() => toggleVerify(group.id)}
                      />
                      {t('compareVerifyGroup')}
                    </label>
                    <label className={`keep-check${isKeep ? ' keeping' : ''}`} title={t('compareKeepHint')}>
                      <input
                        type="radio"
                        name={`keep-${group.id}`}
                        checked={isKeep}
                        onChange={() => setKeep(group.id, item.path)}
                        onClick={() => {
                          if (isKeep) setKeep(group.id, null)
                        }}
                        aria-label={t('compareKeepAria', { path: item.path })}
                      />
                      {isKeep ? t('comparePrimaryKeep') : t('compareSetKeep')}
                    </label>
                  </>
                )
              }}
              renderDifference={renderGroupDifference}
              expandedGroups={expandedDifferences}
              onToggleExpand={gbToggleDifference}
            />
          ) : (
          <ResultTree
            root={resultTree}
            expanded={expanded}
            rootLabel={sourceLabel && targetLabel ? `${sourceLabel} ↔ ${targetLabel}` : sourceLabel || targetLabel || undefined}
            onToggleExpand={(key) => setExpanded((current) => ({ ...current, [key]: !current[key] }))}
            isChecked={(leaf) => selected.includes(leaf.item.item.path)}
            isDisabled={(leaf) => keeps[leaf.item.group.id] === leaf.item.item.path}
            onToggleLeaves={toggleLeaves}
            renderLeafInfo={(leaf) => {
              const { group, item, index } = leaf.item
              const sourceItem = group.items.find((entry) => entry.side === 'source')
              const targetItem = group.items.find((entry) => entry.side === 'target')
              const targetNewer = Boolean(sourceItem && targetItem && targetItem.mtime > sourceItem.mtime + 1000)
              const sourceNewer = Boolean(sourceItem && targetItem && sourceItem.mtime > targetItem.mtime + 1000)
              const newer = item.side === 'target' ? targetNewer : sourceNewer
              const newerTitle = item.side === 'target' && targetNewer && targetItem
                ? t('compareExpiredTarget', { date: formatDate(targetItem.mtime) })
                : sourceNewer && sourceItem
                  ? t('compareExpiredSource', { date: formatDate(sourceItem.mtime) })
                  : ''
              return (
                <>
                  <span className="badge gray">{t('compareGroupTitle', { index: index + 1 })}</span>
                  <span className="badge gray">{t('compareCopies', { count: group.items.length })}</span>
                  {newer ? <span className="badge red" title={newerTitle}>{t('compareNewerBadge')}</span> : null}
                  {item.isDirectory && (item.ignoredFiles ?? 0) > 0 ? (
                    <span
                      className="badge amber"
                      title={t('compareIgnoredItems', {
                        count: item.ignoredFiles ?? 0,
                        size: formatBytes(item.ignoredBytes ?? 0)
                      })}
                    >
                      {`+${item.ignoredFiles}`}
                    </span>
                  ) : null}
                  {item.isDirectory && item.members.length > 0 ? (
                    <button
                      type="button"
                      className="badge blue"
                      onClick={(event) => {
                        event.stopPropagation()
                        setMemberActions({})
                        setPreviewMembersItem(item)
                      }}
                    >
                      {`有 ${item.members.length} 個檔案不同`}
                    </button>
                  ) : null}
                </>
              )
            }}
            renderLeafActions={(leaf) => {
              const { group, item } = leaf.item
              const isKeep = keeps[group.id] === item.path
              const verifiedInfo = verified[group.id]
              return (
                <>
                  {verifiedInfo ? (
                    <span
                      className={`badge ${verifiedInfo.identical ? 'green' : 'red'}`}
                      title={verifiedInfo.message}
                    >
                      {verifiedInfo.identical ? t('compareVerifyPass') : t('compareVerifyFail')}
                    </span>
                  ) : null}
                  <label className="verify-check" title={t('compareVerifyHint')}>
                    <input
                      type="checkbox"
                      checked={verifySelected.includes(group.id)}
                      onChange={() => toggleVerify(group.id)}
                    />
                    {t('compareVerifyGroup')}
                  </label>
                  <label className={`keep-check${isKeep ? ' keeping' : ''}`} title={t('compareKeepHint')}>
                    <input
                      type="radio"
                      name={`keep-${group.id}`}
                      checked={isKeep}
                      onChange={() => setKeep(group.id, item.path)}
                      onClick={() => {
                        // 再次點擊已選取的主要保留可取消
                        if (isKeep) setKeep(group.id, null)
                      }}
                      aria-label={t('compareKeepAria', { path: item.path })}
                    />
                    {isKeep ? t('comparePrimaryKeep') : t('compareSetKeep')}
                  </label>
                </>
              )
            }}
          />
          )
        ) : null}
          </div>
            </div>

            {groups.length > 0 ? (
              <div className="compare-actionbar">
                <span>
                  {t('compareSelectedLabel')} <strong>{validation.selectedItems.length}</strong>{' '}
                  {t('compareUnitItems')}
                </span>
                <span>
                  {t('compareRealSize')} <strong>{formatBytes(validation.selectedBytes)}</strong>
                </span>
                <span className={validation.valid ? 'selection-valid' : 'selection-warning'}>
                  {validation.valid ? t('compareKeepValid') : blockReason}
                </span>
                <span className="toolbar-spacer" />
                <button
                  className="btn"
                  disabled={verifySelected.length === 0 || verifying}
                  onClick={() => void runVerify()}
                  title={t('compareVerifyHint')}
                >
                  {verifying ? t('compareVerifying') : `${t('compareVerifyAction')}（${verifySelected.length}）`}
                </button>
                <button className="btn" disabled={!validation.valid} onClick={() => openOperation('move')}><Icon name="move" className="sm" />{t('moveTo')}</button>
                <button className="btn danger" disabled={!validation.valid} onClick={() => openOperation('delete')}><Icon name="trash" className="sm" />{t('compareDeleteSelected')}</button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {extraDialog ? (
        <ExtraContentDialog
          folders={extraDialog}
          onCancel={() => setExtraDialog(null)}
          onConfirm={confirmExtra}
        />
      ) : null}

      {tier3Pending ? (
        <TierConfirmDialog
          count={tier3Pending.count}
          busy={upgrading}
          onCancel={() => setTier3Pending(null)}
          onConfirm={() => {
            const type = tier3Pending.type
            setTier3Pending(null)
            void performOperation(type)
          }}
        />
      ) : null}

      {operation ? (
        <OperationDialog
          request={operation}
          cwd={cwd}
          devices={devices}
          onClose={() => setOperation(null)}
          onCompleted={(message) => {
            setNotice(t('compareClearedNotice', { message }))
            setResult(null)
            setResultsOpen(false)
            setSelected([])
            setVerifySelected([])
            setKeeps({})
            setStatus('idle')
            void reloadDir()
          }}
        />
      ) : null}
      {previewMembersItem ? (
        <div className="modal-backdrop" onClick={() => setPreviewMembersItem(null)}>
          <div className="modal-card extra-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-heading">
              <strong>{`有 ${previewMembersItem.members.length} 個檔案不同`}</strong>
              <button className="icon-btn" onClick={() => setPreviewMembersItem(null)} aria-label={t('close')}>
                <Icon name="x" className="sm" />
              </button>
            </div>
            <div className="extra-list">
              {previewMembersItem.members.map((member) => {
                const fullPath = `${previewMembersItem.path.replace(/[\\/]+$/, '')}/${member.relativePath}`
                const action = memberActions[fullPath]
                return (
                  <div className="extra-row" key={member.relativePath}>
                    <span title={fullPath}>{fullPath}</span>
                    <div className="extra-choices">
                      {(['keep', 'move', 'delete'] as const).map((choice) => (
                        <label key={choice} className={`extra-choice${action === choice ? ' active' : ''}`}>
                          <input
                            type="radio"
                            name={`member-${member.relativePath}`}
                            checked={action === choice}
                            onChange={() =>
                              setMemberActions((prev) => ({ ...prev, [fullPath]: choice }))
                            }
                          />
                          {choice === 'keep' ? '保留（系統保護）' : choice === 'move' ? '移動' : '刪除'}
                        </label>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setPreviewMembersItem(null)}>取消</button>
              <button
                className="btn primary"
                onClick={async () => {
                  const keepPaths = Object.entries(memberActions).filter(([, v]) => v === 'keep').map(([k]) => k)
                  const movePaths = Object.entries(memberActions).filter(([, v]) => v === 'move').map(([k]) => k)
                  const deletePaths = Object.entries(memberActions).filter(([, v]) => v === 'delete').map(([k]) => k)
                  if (keepPaths.length > 0) {
                    const current = await window.api.getSettings()
                    const merged = Array.from(new Set([...(current.protectedPaths ?? []), ...keepPaths]))
                    await window.api.updateSettings({ protectedPaths: merged })
                  }
                  setPreviewMembersItem(null)
                  const toEntries = (targetPaths: string[]) =>
                    targetPaths.map((p) => ({
                      name: p.split(/[\\/]/).pop() ?? p,
                      path: p,
                      isDirectory: false,
                      size: 0,
                      mtime: Date.now(),
                      ext: fileExtension(p)
                    }))
                  if (deletePaths.length > 0) {
                    setOperation({ type: 'delete', entries: toEntries(deletePaths) })
                  } else if (movePaths.length > 0) {
                    setOperation({ type: 'move', entries: toEntries(movePaths) })
                  }
                }}
              >
                套用選擇
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
