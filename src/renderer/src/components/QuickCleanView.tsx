import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  CompareGroup,
  CompareItem,
  ComparePhase,
  CompareProgress,
  CompareResult,
  OperationItemResult,
  QuickFolderAnalysisResult,
  QuickFolderApplyResult,
  QuickFolderDifferenceAction,
  QuickFolderDifferenceEntry,
  QuickFolderDifferenceReason,
  QuickFolderEntryKind
} from '../../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../../shared/exclusions'
import type { TranslationKey } from '../../../shared/i18n'
import { formatBytes, formatDate } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { isSameOrWithin, validateCompareSelection } from '../../../shared/compare-selection'
import {
  buildQuickCleanGuard,
  filterQuickCleanGroups,
  quickCleanFileEntry,
  quickCleanSelectedPaths,
  setQuickCleanVisibleSelection,
  updateQuickCleanGroupsAfterOperation,
  type QuickCleanKindFilter
} from '../../../shared/quick-clean'
import {
  buildResultTree,
  collectResultTreeFolderKeys,
  type ResultTreeLeaf
} from '../../../shared/result-tree'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { GroupBlockList } from './GroupBlockList'
import { GraphView } from './GraphView'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'
import { QuickFolderDifferenceDialog } from './QuickFolderDifferenceDialog'
import { ErrorBoundary } from './ErrorBoundary'
import { ResultTree } from './ResultTree'
import { ScanIssueDialog, type ScanIssue } from './ScanIssueDialog'
import { TierPanel, TierConfirmDialog, TIER_BADGE_CLASS, tierNameKey } from './TierPanel'
import { classifyGroup, contentModeForTier, subDepthFor, type SafetyTier } from '../../../shared/safety'

const phaseKeys: Record<ComparePhase, TranslationKey> = {
  scan: 'comparePhaseScan',
  quick: 'comparePhaseQuick',
  hash: 'comparePhaseHash',
  folders: 'comparePhaseFolders'
}

/** 樹狀結果的葉節點：群組＋項目 */
interface QuickCleanLeaf {
  group: CompareGroup
  item: CompareItem
}

/** 項目所屬的上層資料夾路徑，用來區分同名副本的所在位置 */
function parentPathOf(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return index > 0 ? normalized.slice(0, index) : normalized
}

/** 差異項目的 kind → i18n key */
function diffKindLabel(kind: QuickFolderEntryKind): TranslationKey {
  if (kind === 'folder') return 'typeFolder'
  if (kind === 'symlink') return 'quickDiffSymlink'
  if (kind === 'other') return 'quickDiffOther'
  return 'typeFile'
}

/** 差異原因 → i18n key */
function diffReasonLabel(reason: QuickFolderDifferenceReason): TranslationKey {
  switch (reason) {
    case 'unique': return 'quickDiffUnique'
    case 'content': return 'quickDiffContent'
    case 'type': return 'quickDiffType'
    case 'newer': return 'quickDiffNewer'
    case 'older': return 'quickDiffOlder'
    default: return 'quickDiffUnknown'
  }
}

/** 差異原因對應的 badge class */
function diffReasonBadgeClass(reason: QuickFolderDifferenceReason): string {
  switch (reason) {
    case 'unique': return 'blue'
    case 'content':
    case 'type': return 'red'
    case 'newer': return 'green'
    case 'older': return 'gray'
    default: return 'amber'
  }
}

export function QuickCleanView({ hidden = false }: { hidden?: boolean }): ReactElement {
  const devices = useAppStore((state) => state.devices)
  const cwd = useAppStore((state) => state.cwd)
  const includeHidden = useAppStore((state) => state.showHidden)
  const useDefaultExclusions = useAppStore((state) => state.settings.useDefaultExclusions)
  const settings = useAppStore((state) => state.settings)
  const saveSettings = useAppStore((state) => state.saveSettings)
  const reloadDir = useAppStore((state) => state.reloadDir)
  const [root, setRoot] = useState('')
  // 條件一決定掃描對象：檔案或資料夾擇一
  const compareTarget = settings.safety.lastTarget ?? 'file'
  /** 比對深度由條件二選中的組推導：SHA→完整、指紋→64KB、都没有→只比名稱 */
  const contentMode = useMemo(
    () => contentModeForTier(settings.safety, compareTarget, settings.safety.lastTier ?? 1),
    [settings.safety, compareTarget]
  )
  const [resultDetailed, setResultDetailed] = useState(false)
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle')
  const [progress, setProgress] = useState<CompareProgress | null>(null)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [resultsOpen, setResultsOpen] = useState(false)
  const [selectedGroups, setSelectedGroups] = useState<string[]>([])
  const [keeps, setKeeps] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [operation, setOperation] = useState<OperationDialogRequest | null>(null)
  const [kindFilter, setKindFilter] = useState<QuickCleanKindFilter>('all')
  const [analyzing, setAnalyzing] = useState(false)
  const [differenceAnalysis, setDifferenceAnalysis] = useState<QuickFolderAnalysisResult | null>(null)
  const [analyzedResults, setAnalyzedResults] = useState<Record<string, QuickFolderAnalysisResult>>({})
  const [activeCompareGroup, setActiveCompareGroup] = useState<string | null>(null)
  const [groupAnalyzing, setGroupAnalyzing] = useState<Record<string, boolean>>({})
  const [scanIssue, setScanIssue] = useState<ScanIssue | null>(null)
  const [resolvingIssue, setResolvingIssue] = useState(false)
  /** 第三組項目待確認的清理數量 */
  const [tier3Pending, setTier3Pending] = useState<{ count: number } | null>(null)
  /** 清理前正在補算完整 SHA-256 */
  const [upgrading, setUpgrading] = useState(false)
  /** 樹狀結果的資料夾展開狀態；未設定時預設展開 */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  /** 同名區塊/路徑樹狀/圖譜視圖切換 */
  const [viewMode, setViewMode] = useState<'group' | 'path' | 'graph'>('group')
  /** 同名區塊中，哪些群組的差異內容已展開 */
  const [expandedDifferences, setExpandedDifferences] = useState<Record<string, boolean>>({})
  const operationGroupsRef = useRef<string[]>([])
  const operationHandledPathsRef = useRef<string[]>([])
  const operationNoticePrefixRef = useRef('')
  const jobRef = useRef<string | null>(null)
  const pendingCancelRef = useRef(false)
  const contentModeRef = useRef(contentMode)
  const { t } = useI18n()
  const tRef = useRef(t)
  tRef.current = t

  useEffect(() => {
    const offProgress = window.api.onQuickCleanProgress((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      setProgress(payload)
    })
    const offDone = window.api.onQuickCleanDone((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      jobRef.current = payload.jobId
      pendingCancelRef.current = false
      setResult(payload)
      setResultDetailed(contentModeRef.current === 'full')
      setStatus('done')
      setProgress(null)
      setResultsOpen(true)
      setSelectedGroups([])
      setKeeps({})
      const offline = payload.skipped.filter((item) => item.reason === 'offline').length
      if (offline > 0) setNotice(tRef.current('compareOfflineNotice', { count: offline }))
      const permission = payload.skipped.filter((item) => item.reason === 'permission')
      if (permission.length > 0) {
        setScanIssue({ type: 'permission', paths: [...new Set(permission.map((item) => item.path))] })
      }
    })
    const offError = window.api.onQuickCleanError((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      pendingCancelRef.current = false
      setStatus('error')
      setError(payload.message)
      setProgress(null)
    })
    const offCancelled = window.api.onQuickCleanCancelled((jobId) => {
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
      if (jobRef.current) void window.api.cancelQuickClean(jobRef.current)
    }
  }, [])

  const groups = useMemo(() => result?.groups ?? [], [result])
  /** 每個群組的安全分組：1 = 絕對安全、2 = 基本安全、3 = 部分吻合 */
  const tierOf = useMemo(() => {
    const map: Record<string, SafetyTier> = {}
    for (const group of groups) map[group.id] = classifyGroup(group, settings.safety).tier
    return map
  }, [groups, settings.safety])
  const visibleGroups = useMemo(() => {
    const base = filterQuickCleanGroups(groups, kindFilter)
    if (settings.safety.lastTier === 1) {
      return base.filter((group) => tierOf[group.id] === 1)
    }
    return base
  }, [groups, kindFilter, settings.safety.lastTier, tierOf])
  /**
   * 每組真正拿來當保留份的路徑：
   * - 手動指定的 keeps 優先；
   * - 沒指定時，自動取"該組中未被勾選清理的那一份"；
   * - 全部都被勾選時，保底取 items[0]（validation 會再攔，確保至少保留一份）。
   */
  const effectiveKeeps = useMemo(() => {
    const next: Record<string, string> = {}
    // 先算一次臨時 selected，用來推斷哪些 item 被勾選清理
    const provisionalKeeps: Record<string, string> = {}
    for (const group of groups) {
      provisionalKeeps[group.id] = keeps[group.id] ?? group.items[0]?.path ?? ''
    }
    const provisionalSelected = new Set(quickCleanSelectedPaths(groups, selectedGroups, provisionalKeeps))
    for (const group of groups) {
      const manual = keeps[group.id]
      if (manual && group.items.some((item) => item.path === manual)) {
        next[group.id] = manual
        continue
      }
      // 取未被勾選清理的第一個 item
      const kept = group.items.find((item) => !provisionalSelected.has(item.path))
      next[group.id] = kept?.path ?? group.items[0]?.path ?? ''
    }
    return next
  }, [groups, keeps, selectedGroups])
  const selected = useMemo(
    () => quickCleanSelectedPaths(groups, selectedGroups, effectiveKeeps),
    [groups, selectedGroups, effectiveKeeps]
  )
  /**
   * 使用者體驗：勾選項 = 要清理，未勾選項 = 自動保留。
   * 只有「同一 group 全部副本都被勾選清理」時才報錯（必須至少保留一份）。
   */
  const validation = useMemo(() => validateCompareSelection(groups, effectiveKeeps, selected), [groups, effectiveKeeps, selected])
  const allSelected = visibleGroups.length > 0 && visibleGroups.every((group) => selectedGroups.includes(group.id))
  const resultTree = useMemo(() => {
    const entries = visibleGroups.flatMap((group) =>
      group.items.map((item) => ({
        key: `${group.id}:${item.path}`,
        path: item.path,
        name: item.name,
        isDirectory: item.isDirectory,
        item: { group, item }
      }))
    )
    return buildResultTree(entries)
  }, [visibleGroups])
  const treeFolderKeys = useMemo(() => collectResultTreeFolderKeys(resultTree), [resultTree])
  const allExpanded = treeFolderKeys.every((key) => expanded[key] ?? true)
  const isLeafChecked = (leaf: ResultTreeLeaf<QuickCleanLeaf>): boolean =>
    selectedGroups.includes(leaf.item.group.id) && effectiveKeeps[leaf.item.group.id] !== leaf.item.item.path
  /**
   * 勾選＝納入清理；取消勾選＝設為保留。
   * 每組只能保留一份：取消勾選時最後一個未勾選項目成為保留，
   * 整組都被取消勾選時視為不清理該組。
   */
  const toggleLeaves = (leaves: ResultTreeLeaf<QuickCleanLeaf>[], checked: boolean): void => {
    if (leaves.length === 0) return
    const affected = new Map<string, { group: CompareGroup; items: CompareItem[] }>()
    for (const leaf of leaves) {
      const entry = affected.get(leaf.item.group.id) ?? { group: leaf.item.group, items: [] }
      entry.items.push(leaf.item.item)
      affected.set(leaf.item.group.id, entry)
    }
    const nextKeeps = { ...keeps }
    const nextGroups = new Set(selectedGroups)
    const changedKeepGroups: string[] = []
    for (const [groupId, entry] of affected) {
      const keepPath = nextKeeps[groupId]
      if (checked) {
        nextGroups.add(groupId)
        if (keepPath && entry.items.some((item) => item.path === keepPath)) {
          delete nextKeeps[groupId]
          changedKeepGroups.push(groupId)
        }
        continue
      }
      if (!nextGroups.has(groupId)) continue
      const affectedPaths = new Set(entry.items.map((item) => item.path))
      const stillChecked = entry.group.items.filter(
        (item) => item.path !== keepPath && !affectedPaths.has(item.path)
      )
      if (stillChecked.length === 0) {
        // 整組不再清理
        nextGroups.delete(groupId)
        delete nextKeeps[groupId]
        changedKeepGroups.push(groupId)
      } else if (!keepPath) {
        const kept = entry.items[entry.items.length - 1]
        nextKeeps[groupId] = kept.path
        changedKeepGroups.push(groupId)
      }
    }
    setKeeps(nextKeeps)
    if (changedKeepGroups.length > 0) {
      // 換保留份後清掉快取的內容分析
      setAnalyzedResults((current) => {
        let next = current
        for (const groupId of changedKeepGroups) {
          if (!next[groupId]) continue
          if (next === current) next = { ...current }
          delete next[groupId]
        }
        return next
      })
    }
    setSelectedGroups([...nextGroups])
  }

  // ── GroupBlockList 專用回調 ──────────────────────────────────────────
  const gbIsItemChecked = (group: CompareGroup, item: CompareItem): boolean =>
    selectedGroups.includes(group.id) && effectiveKeeps[group.id] !== item.path

  const gbIsItemDisabled = (): boolean => false

  const gbToggleItem = (group: CompareGroup, item: CompareItem, checked: boolean): void => {
    toggleLeaves(
      [{ key: `${group.id}:${item.path}`, path: item.path, name: item.name, isDirectory: item.isDirectory, parent: parentPathOf(item.path), item: { group, item } }],
      checked
    )
  }

  const gbToggleGroup = (group: CompareGroup, checked: boolean): void => {
    // 先找出有哪些 item 會受影響（排除保留項）
    const keepPath = effectiveKeeps[group.id]
    const targets = group.items.filter((item) => item.path !== keepPath)
    toggleLeaves(
      targets.map((item) => ({ key: `${group.id}:${item.path}`, path: item.path, name: item.name, isDirectory: item.isDirectory, parent: parentPathOf(item.path), item: { group, item } })),
      checked
    )
  }

  const gbToggleDifference = (groupId: string): void => {
    // 展開時自動跑分析（如果尚未快取），只存快取，**不觸發** QuickFolderDifferenceDialog
    if (!expandedDifferences[groupId] && !analyzedResults[groupId]) {
      void runContentAnalysisOnly(groupId)
    }
    setExpandedDifferences((current) => ({ ...current, [groupId]: !current[groupId] }))
  }

  const gbRenderDifference = (group: CompareGroup): ReactElement | null => {
    const analysis = analyzedResults[group.id]
    const { t: i18nT } = useI18n()
    if (!analysis) {
      return (
        <div className="empty-state" style={{ padding: '4px 0' }}>
          <small>{i18nT('quickNoResultsHint')}</small>
        </div>
      )
    }
    const target = analysis.groups.find((g) => g.id === group.id) ?? analysis.groups[0]
    if (!target) return null
    const hasAnyDiff = target.sources.some((s) => s.differences.length > 0)
    if (!hasAnyDiff) {
      return (
        <div className="empty-state" style={{ padding: '8px 0' }}>
          <span className="badge green">{i18nT('groupDiffEqual')}</span>
          <small>{i18nT('groupDiffEqualHint')}</small>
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
                <span className="badge amber">{i18nT('quickDifferenceCount', { count: source.differences.length })}</span>
                {source.differences.slice(0, 20).map((entry: QuickFolderDifferenceEntry) => (
                  <div key={`${entry.relativePath}-${entry.reason}`} className="group-block-diff-entry">
                    <span className={`badge ${diffReasonBadgeClass(entry.reason)}`} title={entry.message}>{i18nT(diffReasonLabel(entry.reason))}</span>
                    <span className="group-block-diff-path" title={entry.relativePath}>{entry.relativePath}</span>
                    <span className="badge gray">{i18nT(diffKindLabel(entry.kind))}</span>
                    {entry.size !== null ? <small>{formatBytes(entry.size)}</small> : null}
                    {entry.mtime != null ? <small>{formatDate(entry.mtime)}</small> : null}
                  </div>
                ))}
                {source.differences.length > 20 ? (
                  <small>{i18nT('extraItemsMore', { count: source.differences.length })}</small>
                ) : null}
              </>
            ) : (
              <span className="badge green">{i18nT('groupDiffEqual')}</span>
            )}
          </div>
        ))}
      </div>
    )
  }

  const deviceRoot = devices.some((device) => device.path === root) ? root : ''
  /** 掃描根與保護清單衝突的路徑（雙向：根在保護內，或保護項在根內） */
  const protectionConflicts = useMemo(() => {
    if (!root) return []
    return settings.protectedPaths.filter(
      (path) => isSameOrWithin(path, root) || isSameOrWithin(root, path)
    )
  }, [root, settings.protectedPaths])
  const permissionSkipped = useMemo(
    () => [...new Set((result?.skipped ?? []).filter((item) => item.reason === 'permission').map((item) => item.path))],
    [result]
  )

  const start = async () => {
    if (!root || status === 'running') return
    setStatus('running')
    setError('')
    setNotice('')
    setResult(null)
    setProgress(null)
    setResultsOpen(false)
    setSelectedGroups([])
    setKeeps({})
    setOperation(null)
    setDifferenceAnalysis(null)
    setAnalyzing(false)
    setScanIssue(null)
    pendingCancelRef.current = false
    contentModeRef.current = contentMode
    jobRef.current = null
    try {
      const jobId = await window.api.startQuickClean({
        root,
        includeHidden,
        hashContent: contentMode === 'full',
        contentMode,
        includeFiles: compareTarget === 'file',
        includeFolders: compareTarget === 'folder',
        subDepth: subDepthFor(settings.safety, compareTarget),
        exclusions: useDefaultExclusions ? DEFAULT_EXCLUSIONS : []
      })
      jobRef.current = jobId
      if (pendingCancelRef.current) await window.api.cancelQuickClean(jobId)
    } catch (cause) {
      setStatus('error')
      setError((cause as Error).message)
    }
  }

  /** 掃描前先檢查保護清單，命中時先讓使用者決定是否解除。 */
  const requestScan = async () => {
    if (!root || status === 'running') return
    if (protectionConflicts.length > 0) {
      setScanIssue({ type: 'protection', paths: protectionConflicts })
      return
    }
    await start()
  }

  const resolveScanIssue = async () => {
    if (!scanIssue || resolvingIssue) return
    setResolvingIssue(true)
    try {
      if (scanIssue.type === 'protection') {
        const remaining = settings.protectedPaths.filter((path) => !scanIssue.paths.includes(path))
        await saveSettings({ protectedPaths: remaining })
        setScanIssue(null)
        await start()
      } else {
        await window.api.openPermissionSettings()
        setScanIssue(null)
      }
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setResolvingIssue(false)
    }
  }

  const finishOperation = (message: string, results: OperationItemResult[] = []) => {
    const successful = [
      ...operationHandledPathsRef.current,
      ...results.filter((item) => item.status === 'success').map((item) => item.source)
    ]
    const attempted = operationGroupsRef.current
    const update = updateQuickCleanGroupsAfterOperation(groups, attempted, effectiveKeeps, successful)
    const completed = new Set(update.completedGroupIds)
    const attemptedSet = new Set(attempted)
    const prefix = operationNoticePrefixRef.current
    setNotice(prefix ? `${prefix}；${message}` : message)
    setResult((current) => current ? { ...current, groups: update.groups } : current)
    setSelectedGroups((current) => current.filter((id) => !attemptedSet.has(id)))
    setKeeps((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !completed.has(id))))
    operationHandledPathsRef.current = []
    operationNoticePrefixRef.current = ''
    void reloadDir()
  }

  const openDeleteOperation = (
    items: CompareItem[],
    paths: string[],
    folderHashes: Record<string, string>,
    handledPaths: string[] = [],
    movedCount = 0
  ) => {
    operationGroupsRef.current = [...selectedGroups]
    operationHandledPathsRef.current = handledPaths
    operationNoticePrefixRef.current = movedCount > 0 ? t('quickDifferencesMoved', { count: movedCount }) : ''
    if (items.length === 0) {
      const message = t('quickDifferencesMovedOnly', { count: movedCount })
      operationNoticePrefixRef.current = ''
      finishOperation(message)
      return
    }
    setOperation({
      type: 'delete',
      entries: items.map(quickCleanFileEntry),
      guard: buildQuickCleanGuard(groups, effectiveKeeps, paths, folderHashes),
      ignored: {}
    })
  }

  const closeOperation = () => {
    setOperation(null)
    if (operationHandledPathsRef.current.length > 0) {
      const message = operationNoticePrefixRef.current
      operationNoticePrefixRef.current = ''
      finishOperation(message)
    }
  }

  const openCleanup = async () => {
    if (!validation.valid) return
    // 第三組（僅部分條件吻合）要先額外確認
    const tier3Count = validation.selectedItems.filter((item) => {
      const group = groups.find((entry) => entry.items.some((row) => row.path === item.path))
      return group ? (tierOf[group.id] ?? 3) === 3 : false
    }).length
    if (tier3Count > 0) {
      setTier3Pending({ count: tier3Count })
      return
    }
    await runCleanup()
  }

  /** 第二組項目清除前補算完整 SHA-256；內容不一致就中止 */
  const upgradeTier2 = async (): Promise<boolean> => {
    const targets = groups
      .filter(
        (group) =>
          (tierOf[group.id] ?? 3) === 2 &&
          group.hashKind !== 'sha' &&
          group.items.some((item) => selected.includes(item.path))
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

  const runCleanup = async () => {
    if (!(await upgradeTier2())) return
    openDeleteOperation(validation.selectedItems, selected, {})
  }

  /** 只跑資料夾差異分析並快取，**不觸發** QuickFolderDifferenceDialog。同名區塊的內聯展開用。 */
  const runContentAnalysisOnly = async (groupId: string): Promise<void> => {
    const group = groups.find((g) => g.id === groupId)
    const keepPath = effectiveKeeps[groupId]
    if (!group || !keepPath || group.items.length < 2) return

    // 已有缓存直接返回
    if (analyzedResults[groupId]) return

    setGroupAnalyzing((current) => ({ ...current, [groupId]: true }))
    setError('')
    try {
      const analysis = await window.api.analyzeQuickFolderDifferences({
        groups: [{
          id: group.id,
          keepPath,
          sourcePaths: group.items.filter((item) => item.path !== keepPath).map((item) => item.path)
        }]
      })
      setAnalyzedResults((current) => ({ ...current, [groupId]: analysis }))
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setGroupAnalyzing((current) => {
        const next = { ...current }
        delete next[groupId]
        return next
      })
    }
  }

  /** 跑資料夾差異分析後，**彈出** QuickFolderDifferenceDialog（需要搬移/保留決策時用）。路徑樹模式沿用。 */
  const compareGroupContent = async (groupId: string) => {
    const group = groups.find((g) => g.id === groupId)
    const keepPath = effectiveKeeps[groupId]
    // 少於 2 份的群組沒有其他副本可比對，直接略過（避免送出空來源清單）
    if (!group || !keepPath || group.items.length < 2) return

    // 已有缓存直接展示
    const cached = analyzedResults[groupId]
    if (cached) {
      setDifferenceAnalysis(cached)
      setActiveCompareGroup(groupId)
      return
    }

    setGroupAnalyzing((current) => ({ ...current, [groupId]: true }))
    setError('')
    try {
      const analysis = await window.api.analyzeQuickFolderDifferences({
        groups: [{
          id: group.id,
          keepPath,
          sourcePaths: group.items.filter((item) => item.path !== keepPath).map((item) => item.path)
        }]
      })
      setAnalyzedResults((current) => ({ ...current, [groupId]: analysis }))
      setDifferenceAnalysis(analysis)
      setActiveCompareGroup(groupId)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setGroupAnalyzing((current) => {
        const next = { ...current }
        delete next[groupId]
        return next
      })
    }
  }

  /** 對目前已勾選清理的項目進行深度比對，跨群組時逐組開啟。 */
  const compareSelectedContent = async () => {
    if (validation.selectedItems.length < 2) return
    // 把已勾選清理項目按 group 分組
    const grouped = new Map<string, CompareItem[]>()
    for (const item of validation.selectedItems) {
      const group = groups.find((g) => g.items.some((entry) => entry.path === item.path))
      if (!group) continue
      const list = grouped.get(group.id) ?? []
      list.push(item)
      grouped.set(group.id, list)
    }
    if (grouped.size === 0) return
    const [firstGroupId] = grouped.keys()
    // 先開啟第一組；後續組由使用者從 QuickFolderDifferenceDialog 關閉後再點擊或由上一個 dialog 的「下一组」按钮处理。
    await compareGroupContent(firstGroupId)
  }

  const confirmDifferences = async (
    actions: Record<string, QuickFolderDifferenceAction>,
    destination: string
  ) => {
    if (!differenceAnalysis) return
    const applied: QuickFolderApplyResult = await window.api.applyQuickFolderDifferences({
      analysisId: differenceAnalysis.analysisId,
      actions,
      destination
    })
    if (applied.failures.length > 0) {
      throw new Error(t('quickDifferenceApplyFailed', {
        message: applied.failures[0]?.message ?? '',
        count: applied.moved.length
      }))
    }

    // 清理缓存
    if (activeCompareGroup) {
      setAnalyzedResults((current) => {
        const next = { ...current }
        delete next[activeCompareGroup]
        return next
      })
    }

    const handled = new Set([...applied.movedSourcePaths, ...applied.deletePaths])
    // 找出当前群组对应的待删项
    const currentGroup = activeCompareGroup ? groups.find((g) => g.id === activeCompareGroup) : undefined
    const currentItems = currentGroup
      ? currentGroup.items.filter((item) => item.path !== effectiveKeeps[currentGroup.id] && handled.has(item.path))
      : validation.selectedItems.filter((item) => handled.has(item.path))

    if (currentItems.length === 0) {
      // 全部搬移，不需删除
      operationGroupsRef.current = activeCompareGroup ? [activeCompareGroup] : operationGroupsRef.current
      operationHandledPathsRef.current = [...applied.movedSourcePaths]
      operationNoticePrefixRef.current = applied.moved.length > 0 ? t('quickDifferencesMoved', { count: applied.moved.length }) : ''
      setDifferenceAnalysis(null)
      setActiveCompareGroup(null)
      finishOperation(t('quickDifferencesMovedOnly', { count: applied.moved.length }))
      return
    }

    operationGroupsRef.current = activeCompareGroup ? [activeCompareGroup] : operationGroupsRef.current
    operationHandledPathsRef.current = [...applied.movedSourcePaths]
    operationNoticePrefixRef.current = applied.moved.length > 0 ? t('quickDifferencesMoved', { count: applied.moved.length }) : ''
    setDifferenceAnalysis(null)
    setActiveCompareGroup(null)
    setOperation({
      type: 'delete',
      entries: currentItems.map(quickCleanFileEntry),
      guard: buildQuickCleanGuard(
        activeCompareGroup ? [currentGroup!] : groups,
        effectiveKeeps,
        currentItems.map((item) => item.path),
        applied.folderHashes
      ),
      ignored: {}
    })
  }

  return (
    <section className="view compare-view quick-clean-view" hidden={hidden}>
      <div className="view-head compare-heading">
        <div>
          <div className="eyebrow">{t('modeQuickClean')}</div>
          <h1 className="view-title">{t('quickTitle')}</h1>
          <p className="compare-subtitle">{t('quickSubtitle')}</p>
        </div>
      </div>

      <div className="compare-setup">
        <div className="setup-label">{t('quickScopeLabel')}</div>
        <div className="quick-root-row">
          <select value={deviceRoot} disabled={status === 'running'} onChange={(event) => setRoot(event.target.value)} aria-label={t('quickChooseDevice')}>
            <option value="">{t('quickChooseDevice')}</option>
            {devices.map((device) => <option value={device.path} key={device.path}>{device.name} — {device.path}</option>)}
          </select>
          <button className="btn" disabled={status === 'running'} onClick={() => {
            void window.api.chooseDirectory().then((path) => {
              if (path) setRoot(path)
            })
          }}>{t('quickChooseFolder')}</button>
          <input value={root} readOnly placeholder={t('quickChooseDevice')} title={root} aria-label={t('quickScopeLabel')} />
        </div>
        <div className="compare-options">
          <span className="toolbar-spacer" />
          {status === 'running' ? (
            <button className="btn" onClick={() => {
              if (jobRef.current) void window.api.cancelQuickClean(jobRef.current)
              else pendingCancelRef.current = true
            }}>{t('cancel')}</button>
          ) : (
            <button className="btn primary" disabled={!root} onClick={() => void requestScan()}><Icon name="scan" className="sm" />{t('quickStart')}</button>
          )}
        </div>
        <TierPanel
          config={settings.safety}
          disabled={status === 'running'}
          onChange={(next) => void saveSettings({ safety: next })}
        />
      </div>

      {error ? <div className="notice error quick-notice">{error}</div> : null}
      {notice ? <div className="notice quick-notice">{notice}</div> : null}
      {status === 'running' ? (
        <div className="compare-progress-box">
          <span className="status-dot running" />
          <strong>{t(phaseKeys[progress?.phase ?? 'scan'])}</strong>
          <div className="compare-progress-track"><div style={{ width: progress?.total ? `${Math.round((progress.processed / progress.total) * 100)}%` : '12%' }} /></div>
          <span>{progress?.processed ?? 0} / {progress?.total ?? '—'}</span>
          <small title={progress?.currentPath}>{progress?.currentPath}</small>
        </div>
      ) : null}

      {!result && status !== 'running' ? (
        <div className="compare-results">
          <div className="empty-state">
            <Icon name={status === 'cancelled' ? 'refresh' : status === 'done' ? 'check' : 'scan'} />
            <strong>{status === 'cancelled' ? t('quickCancelled') : t('quickIdleTitle')}</strong>
            <span>{t('quickIdleHint')}</span>
          </div>
        </div>
      ) : null}

      {result && !resultsOpen ? (
        <div className="result-closed-card">
          <div>
            <strong>{t('quickResultsTitle')}</strong>
            <span>{t('compareGroupsCount', { count: groups.length })}</span>
            <span className={`badge ${resultDetailed ? 'green' : 'amber'}`}>{resultDetailed ? t('quickDetailedBadge') : t('quickFastBadge')}</span>
          </div>
          <button className="btn primary" onClick={() => setResultsOpen(true)}>{t('compareViewResults')}</button>
        </div>
      ) : null}

      {result && resultsOpen ? (
        <div className="result-modal-backdrop">
          <div className="result-modal" role="dialog" aria-modal="true" aria-label={t('quickResultsTitle')}>
            <div className="result-modal-head">
              <Icon name="scan" />
              <strong>{t('quickResultsTitle')}</strong>
              <span className="result-scope" title={result.sourceRoots.join('\n')}>{result.sourceRoots[0] ?? root}</span>
              <span className="badge gray">{t('compareGroupsCount', { count: groups.length })}</span>
              <span className={`badge ${resultDetailed ? 'green' : 'amber'}`}>{resultDetailed ? t('quickDetailedBadge') : t('quickFastBadge')}</span>
              <span className="toolbar-spacer" />
              <button className="btn small" onClick={() => setResultsOpen(false)}>{t('compareCloseResults')}</button>
            </div>
            <div className="result-modal-body">
              <div className="compare-summary">
                <strong>{t('compareGroupsCount', { count: groups.length })}</strong>
                <span>{t('compareCopies', { count: groups.reduce((sum, group) => sum + group.items.length, 0) })}</span>
                <span>{t('compareScanSummary', { files: result.files.toLocaleString(), folders: result.folders.toLocaleString() })}</span>
                {result.skipped.length ? <span className="badge amber">{t('compareSkippedBadge', { count: result.skipped.length })}</span> : null}
                {result.protectedSkipped ? (
                  <button
                    className="badge amber scan-issue-badge"
                    title={(result.protectedPaths ?? protectionConflicts).join('\n')}
                    onClick={() => setScanIssue({ type: 'protection', paths: result.protectedPaths ?? protectionConflicts })}
                  >
                    {t('quickProtectedSkipped', { count: result.protectedSkipped })}
                  </button>
                ) : null}
                {permissionSkipped.length > 0 ? (
                  <button
                    className="badge red scan-issue-badge"
                    onClick={() => setScanIssue({ type: 'permission', paths: permissionSkipped })}
                  >
                    {t('quickPermissionSkipped', { count: permissionSkipped.length })}
                  </button>
                ) : null}
              </div>
              {!resultDetailed ? <div className="notice quick-scan-warning">{t('quickFastWarning')}</div> : null}
              {error ? <div className="notice error quick-scan-warning">{error}</div> : null}
              {groups.length > 0 ? (
                <div className="filter-bar quick-filter-bar">
                  <div className="type-chips" aria-label={t('quickKindFilter')}>
                    {(['all', 'file', 'folder'] as const).map((filter) => {
                      const count = filter === 'all' ? groups.length : groups.filter((group) => group.kind === filter).length
                      return (
                        <button
                          className={`type-chip${kindFilter === filter ? ' active' : ''}`}
                          key={filter}
                          disabled={analyzing}
                          aria-pressed={kindFilter === filter}
                          onClick={() => setKindFilter(filter)}
                        >
                          {t(filter === 'all' ? 'quickFilterAll' : filter === 'file' ? 'quickFilterFiles' : 'quickFilterFolders', { count })}
                        </button>
                      )
                    })}
                  </div>
                  <button
                    className="btn small"
                    disabled={analyzing || visibleGroups.length === 0}
                    onClick={() => setSelectedGroups((current) => setQuickCleanVisibleSelection(visibleGroups, current, !allSelected))}
                  >
                    {allSelected ? t('quickClearVisible') : t('quickSelectVisible')}
                  </button>
                  <div className="type-chips" aria-label={t('modeCompare')}>
                    <button
                      className={`type-chip${viewMode === 'group' ? ' active' : ''}`}
                      onClick={() => setViewMode('group')}
                    >
                      {t('groupBlockViewGroup')}
                    </button>
                    <button
                      className={`type-chip${viewMode === 'path' ? ' active' : ''}`}
                      onClick={() => setViewMode('path')}
                    >
                      {t('groupBlockViewPath')}
                    </button>
                    <button
                      className={`type-chip${viewMode === 'graph' ? ' active' : ''}`}
                      onClick={() => setViewMode('graph')}
                    >
                      {t('groupBlockViewGraph')}
                    </button>
                  </div>
                  {viewMode === 'path' ? (
                    <button
                      className="btn small"
                      disabled={treeFolderKeys.length === 0}
                      onClick={() =>
                        setExpanded(
                          Object.fromEntries(treeFolderKeys.map((key) => [key, !allExpanded]))
                        )
                      }
                    >
                      {allExpanded ? t('compareCollapseAll') : t('compareExpandAll')}
                    </button>
                  ) : null}
                  <span className="badge gray">{t('quickGroupsSelected', { count: selectedGroups.length })}</span>
                  <button
                    className="btn small"
                    disabled={analyzing || validation.selectedItems.length < 2}
                    onClick={() => void compareSelectedContent()}
                    title={t('quickCompareSelectedHint')}
                  >
                    <Icon name="search" className="sm" />
                    {t('quickCompareSelected')}
                    {validation.selectedItems.length >= 2 ? ` (${validation.selectedItems.length})` : ''}
                  </button>
                </div>
              ) : null}
              {groups.length > 0 ? <div className="keep-hint">{t('quickKeepHint')}</div> : null}
              <div className="compare-results">
                {groups.length === 0 ? (
                  <div className="empty-state">
                    <Icon name="check" />
                    <strong>{t('quickNoResults')}</strong>
                    <span>{t('quickNoResultsHint')}</span>
                  </div>
                ) : visibleGroups.length === 0 ? (
                  <div className="empty-state">
                    <Icon name="scan" />
                    <strong>{t('compareNoFilterGroups')}</strong>
                    <span>{t('quickNoFilterHint')}</span>
                  </div>
                ) : viewMode === 'graph' ? (
                  <GraphView
                    groups={visibleGroups}
                    isItemChecked={gbIsItemChecked}
                    isItemKept={(group, item) => effectiveKeeps[group.id] === item.path}
                    onToggleItem={(group, item, checked) => {
                      if (effectiveKeeps[group.id] === item.path) return
                      if (checked && !selectedGroups.includes(group.id)) {
                        setSelectedGroups((current) => [...current, group.id])
                      } else if (!checked) {
                        // 把该 group 下除 keep 外的所有 item 都从 selectedGroups 取消
                        // （QuickClean 的 selectedGroups 是 group 级别的勾選）
                        // 简单处理：若要取消单个 item，我们把整个 group 从 selectedGroups 移除
                        // —— 让用户通过"全选/全部清除"重新选择。单个 item 取消在 clean 模式下比较少见。
                        setSelectedGroups((current) => current.filter((id) => id !== group.id))
                      } else {
                        if (!selectedGroups.includes(group.id)) {
                          setSelectedGroups((current) => [...current, group.id])
                        }
                      }
                    }}
                    onAnalyzeFolder={runContentAnalysisOnly}
                    renderDifference={(groupId) => {
                      const group = groups.find((entry) => entry.id === groupId)
                      return group ? gbRenderDifference(group) : null
                    }}
                  />
                ) : viewMode === 'group' ? (
                  <GroupBlockList
                    groups={visibleGroups}
                    isItemChecked={gbIsItemChecked}
                    isItemDisabled={gbIsItemDisabled}
                    onToggleItem={gbToggleItem}
                    onToggleGroup={gbToggleGroup}
                    renderItemInfo={(group, item) => {
                      const groupSelected = selectedGroups.includes(group.id)
                      const isKeep = effectiveKeeps[group.id] === item.path
                      const external = isExternalPath(devices, item.path)
                      const invalid = groupSelected && validation.invalidGroups.includes(group.id)
                      return (
                        <>
                          <span className={`badge ${TIER_BADGE_CLASS[tierOf[group.id] ?? 3]}`} title={t('safetyTitle')}>
                            {t(tierNameKey(tierOf[group.id] ?? 3))}
                          </span>
                          {groupSelected ? (
                            <span className={`badge ${isKeep ? 'green' : 'red'}`}>
                              {isKeep ? t('comparePrimaryKeep') : t('quickWillClean')}
                            </span>
                          ) : null}
                          <span className={`badge ${external ? 'amber' : 'gray'}`}>
                            {external ? t('external') : t('local')}
                          </span>
                          {invalid ? <span className="badge red">{t('quickKeepRequired')}</span> : null}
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
                        </>
                      )
                    }}
                    renderItemActions={(group, item) => {
                      if (group.kind !== 'folder' || !selectedGroups.includes(group.id)) return null
                      if (effectiveKeeps[group.id] !== item.path) return null
                      if (group.items.length < 2) return null
                      const groupAnalyzingNow = Boolean(groupAnalyzing[group.id])
                      const cached = analyzedResults[group.id]
                      const hasDiff = cached?.groups.some((g) => g.sources.some((s) => s.differences.length > 0))
                      return (
                        <>
                          {cached ? (
                            <span className={`badge ${hasDiff ? 'red' : 'green'}`}>
                              {hasDiff ? t('quickDiffContent') : t('groupDiffEqual')}
                            </span>
                          ) : null}
                          <button
                            className="btn small"
                            disabled={analyzing || groupAnalyzingNow}
                            onClick={() => void gbToggleDifference(group.id)}
                          >
                            <Icon name="search" className="sm" />
                            {groupAnalyzingNow
                              ? t('quickCompareLoading')
                              : cached
                                ? t('quickCompareContentDone')
                                : t('quickCompareContent')}
                          </button>
                        </>
                      )
                    }}
                    renderGroupHeader={(group) => {
                      const keepPath = effectiveKeeps[group.id]
                      if (!keepPath) return null
                      return (
                        <span className="badge gray" title={t('comparePrimaryKeep')}>
                          {t('comparePrimaryKeep')}: {keepPath.split(/[\\/]/).pop()}
                        </span>
                      )
                    }}
                    renderDifference={gbRenderDifference}
                    expandedGroups={expandedDifferences}
                    onToggleExpand={gbToggleDifference}
                  />
                ) : (
                  <ResultTree
                    root={resultTree}
                    expanded={expanded}
                    defaultExpanded
                    rootLabel={root || undefined}
                    onToggleExpand={(key) =>
                      setExpanded((current) => ({ ...current, [key]: !(current[key] ?? true) }))
                    }
                    isChecked={isLeafChecked}
                    isDisabled={() => analyzing}
                    onToggleLeaves={toggleLeaves}
                    renderLeafInfo={(leaf) => {
                      const { group, item } = leaf.item
                      const groupSelected = selectedGroups.includes(group.id)
                      const isKeep = effectiveKeeps[group.id] === item.path
                      const external = isExternalPath(devices, item.path)
                      const invalid = groupSelected && validation.invalidGroups.includes(group.id)
                      return (
                        <>
                          <span className={`badge ${TIER_BADGE_CLASS[tierOf[group.id] ?? 3]}`} title={t('safetyTitle')}>
                            {t(tierNameKey(tierOf[group.id] ?? 3))}
                          </span>
                          <span className="badge gray">{t('compareCopies', { count: group.items.length })}</span>
                          {groupSelected ? (
                            <span className={`badge ${isKeep ? 'green' : 'red'}`}>
                              {isKeep ? t('comparePrimaryKeep') : t('quickWillClean')}
                            </span>
                          ) : null}
                          <span className={`badge ${external ? 'amber' : 'gray'}`}>
                            {external ? t('external') : t('local')}
                          </span>
                          {invalid ? <span className="badge red">{t('quickKeepRequired')}</span> : null}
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
                          <span className="result-tree-parent" title={item.path}>{parentPathOf(item.path)}</span>
                          <span className="result-tree-date">{formatDate(item.mtime)}・{formatBytes(item.size)}</span>
                        </>
                      )
                    }}
                    renderLeafActions={(leaf) => {
                      const { group, item } = leaf.item
                      if (group.kind !== 'folder' || !selectedGroups.includes(group.id)) return null
                      if (effectiveKeeps[group.id] !== item.path) return null
                      if (group.items.length < 2) return null
                      const groupAnalyzingNow = Boolean(groupAnalyzing[group.id])
                      const cached = analyzedResults[group.id]
                      const hasDiff = cached?.groups.some((g) => g.sources.some((s) => s.differences.length > 0))
                      return (
                        <>
                          {cached ? (
                            <span className={`badge ${hasDiff ? 'red' : 'green'}`}>
                              {hasDiff ? t('quickDiffContent') : t('groupDiffEqual')}
                            </span>
                          ) : null}
                          <button
                            className="btn small"
                            disabled={analyzing || groupAnalyzingNow}
                            onClick={() => void runContentAnalysisOnly(group.id)}
                          >
                            <Icon name="search" className="sm" />
                            {groupAnalyzingNow
                              ? t('quickCompareLoading')
                              : cached
                                ? t('quickCompareContentDone')
                                : t('quickCompareContent')}
                          </button>
                        </>
                      )
                    }}
                  />
                )}
              </div>
              {groups.length > 0 ? (
                <div className="compare-actionbar">
                  <span>{t('comparePendingClean')} <strong>{validation.selectedItems.length}</strong> {t('compareUnitItems')}</span>
                  <span>{t('compareReclaim')} <strong>{formatBytes(validation.selectedBytes)}</strong></span>
                  <span className={validation.valid ? 'selection-valid' : 'selection-warning'}>
                    {validation.valid
                      ? t('compareKeepValid')
                      : selectedGroups.length === 0
                        ? t('quickSelectGroupsHint')
                        : validation.errors.some((msg) => msg.includes('至少保留一份'))
                          ? t('quickKeepAtLeastOne')
                          : t('quickKeepRequired')}
                  </span>
                  <span className="toolbar-spacer" />
                  <button className="btn danger" disabled={!validation.valid || analyzing} onClick={() => void openCleanup()}>
                    <Icon name="trash" className="sm" />{analyzing ? t('quickAnalyzing') : t('quickCleanSelected')}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {scanIssue ? (
        <ScanIssueDialog
          issue={scanIssue}
          busy={resolvingIssue}
          onResolve={() => void resolveScanIssue()}
          onCancel={() => setScanIssue(null)}
        />
      ) : null}
      {tier3Pending ? (
        <TierConfirmDialog
          count={tier3Pending.count}
          busy={upgrading}
          onCancel={() => setTier3Pending(null)}
          onConfirm={() => {
            setTier3Pending(null)
            void runCleanup()
          }}
        />
      ) : null}
      {differenceAnalysis ? (
        <ErrorBoundary onReset={() => { setDifferenceAnalysis(null); setActiveCompareGroup(null) }}>
          <QuickFolderDifferenceDialog
            analysis={differenceAnalysis}
            onCancel={() => { setDifferenceAnalysis(null); setActiveCompareGroup(null) }}
            onConfirm={confirmDifferences}
          />
        </ErrorBoundary>
      ) : null}
      {operation ? (
        <OperationDialog
          request={operation}
          cwd={root || cwd}
          devices={devices}
          onClose={closeOperation}
          onCompleted={finishOperation}
        />
      ) : null}
    </section>
  )
}
