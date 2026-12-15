import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  CompareGroup,
  CompareItem,
  ComparePhase,
  CompareProgress,
  CompareResult,
  DeviceInfo,
  OperationItemResult,
  QuickFolderAnalysisResult,
  QuickFolderApplyResult,
  QuickFolderDifferenceAction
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
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'
import { QuickFolderDifferenceDialog } from './QuickFolderDifferenceDialog'
import { ScanIssueDialog, type ScanIssue } from './ScanIssueDialog'

const phaseKeys: Record<ComparePhase, TranslationKey> = {
  scan: 'comparePhaseScan',
  quick: 'comparePhaseQuick',
  hash: 'comparePhaseHash',
  folders: 'comparePhaseFolders'
}

function QuickGroup({
  group,
  keep,
  selected,
  invalid,
  devices,
  disabled,
  analyzed,
  analyzing,
  onKeep,
  onToggle,
  onCompare
}: {
  group: CompareGroup
  keep?: string
  selected: boolean
  invalid: boolean
  devices: DeviceInfo[]
  disabled: boolean
  analyzed?: boolean
  analyzing?: boolean
  onKeep: (path: string) => void
  onToggle: () => void
  onCompare?: () => void
}): ReactElement {
  const { t } = useI18n()
  const names = [...new Set(group.items.map((item) => item.name))]
  const displayName = names.join(' / ')
  return (
    <article className={`compare-group${invalid ? ' invalid' : ''}`}>
      <div className="compare-group-head">
        <label className="clean-check">
          <input type="checkbox" checked={selected} disabled={disabled} onChange={onToggle} aria-label={t('quickSelectGroup', { name: displayName })} />
          {t('quickCleanGroup')}
        </label>
        <Icon name={group.kind === 'folder' ? 'folder' : 'file'} />
        <div className="compare-group-title">
          <strong className="compare-group-name" title={displayName}>{displayName}</strong>
          <span>{group.kind === 'folder' ? t('typeFolder') : t('typeFile')}・{t('compareCopies', { count: group.items.length })}</span>
        </div>
        {selected && !keep ? <span className="badge red">{t('quickKeepRequired')}</span> : null}
        <strong>{formatBytes(group.size)}</strong>
      </div>
      <div className="compare-group-body">
        <div className="keep-hint">{t('quickKeepHint')}</div>
        {group.items.map((item) => {
          const isKeep = keep === item.path
          const willClean = selected && !isKeep
          return (
            <div className={`compare-item${isKeep ? ' keeping' : ''}`} key={item.path}>
              <input
                type="radio"
                name={`quick-keep-${group.id}`}
                checked={isKeep}
                disabled={disabled}
                onChange={() => onKeep(item.path)}
                aria-label={t('compareKeepAria', { path: item.path })}
              />
              <span className={isKeep ? 'badge green' : willClean ? 'badge red' : 'badge gray'}>
                {isKeep ? t('comparePrimaryKeep') : willClean ? t('quickWillClean') : t('compareSetKeep')}
              </span>
              <span className={`badge ${isExternalPath(devices, item.path) ? 'amber' : 'gray'}`}>
                {isExternalPath(devices, item.path) ? t('external') : t('local')}
              </span>
              <div className="compare-path">
                <strong>{item.path}</strong>
                <small>{formatDate(item.mtime)}・{formatBytes(item.size)}</small>
                {item.isDirectory && (item.ignoredFiles ?? 0) > 0 ? (
                  <small>{t('compareIgnoredItems', { count: item.ignoredFiles ?? 0, size: formatBytes(item.ignoredBytes ?? 0) })}</small>
                ) : null}
              </div>
            </div>
          )
        })}
        {group.kind === 'folder' && selected && keep && onCompare ? (
          <div className="group-compare-bar">
            <button className="btn small" disabled={analyzing || disabled} onClick={onCompare}>
              <Icon name="search" className="sm" />
              {analyzing ? t('quickCompareLoading') : analyzed ? t('quickCompareContentDone') : t('quickCompareContent')}
            </button>
          </div>
        ) : null}
      </div>
    </article>
  )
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
  const [detailed, setDetailed] = useState(false)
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
  const operationGroupsRef = useRef<string[]>([])
  const operationHandledPathsRef = useRef<string[]>([])
  const operationNoticePrefixRef = useRef('')
  const jobRef = useRef<string | null>(null)
  const pendingCancelRef = useRef(false)
  const detailedRef = useRef(detailed)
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
      setResultDetailed(detailedRef.current)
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
  const visibleGroups = useMemo(() => filterQuickCleanGroups(groups, kindFilter), [groups, kindFilter])
  const selected = useMemo(
    () => quickCleanSelectedPaths(groups, selectedGroups, keeps),
    [groups, selectedGroups, keeps]
  )
  const validation = useMemo(() => validateCompareSelection(groups, keeps, selected), [groups, keeps, selected])
  const allSelected = visibleGroups.length > 0 && visibleGroups.every((group) => selectedGroups.includes(group.id))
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
    detailedRef.current = detailed
    jobRef.current = null
    try {
      const jobId = await window.api.startQuickClean({
        root,
        includeHidden,
        hashContent: detailed,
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
    const update = updateQuickCleanGroupsAfterOperation(groups, attempted, keeps, successful)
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
      guard: buildQuickCleanGuard(groups, keeps, paths, folderHashes),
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
    openDeleteOperation(validation.selectedItems, selected, {})
  }

  const compareGroupContent = async (groupId: string) => {
    const group = groups.find((g) => g.id === groupId)
    const keepPath = keeps[groupId]
    if (!group || !keepPath) return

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
      ? currentGroup.items.filter((item) => item.path !== keeps[currentGroup.id] && handled.has(item.path))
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
        keeps,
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
          <label title={t('quickDetailedHint')}>
            <input type="checkbox" checked={detailed} disabled={status === 'running'} onChange={(event) => setDetailed(event.target.checked)} />
            {t('quickDetailed')}
          </label>
          <span className="empty-hint">{t('quickDetailedHint')}</span>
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
                  <span className="badge gray">{t('quickGroupsSelected', { count: selectedGroups.length })}</span>
                </div>
              ) : null}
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
                ) : visibleGroups.map((group) => (
                  <QuickGroup
                    key={group.id}
                    group={group}
                    keep={keeps[group.id]}
                    selected={selectedGroups.includes(group.id)}
                    invalid={validation.invalidGroups.includes(group.id)}
                    devices={devices}
                    disabled={analyzing}
                    analyzed={Boolean(analyzedResults[group.id])}
                    analyzing={Boolean(groupAnalyzing[group.id])}
                    onKeep={(path) => {
                      setKeeps((current) => ({ ...current, [group.id]: path }))
                      // 换保留份后清掉缓存的分析
                      setAnalyzedResults((current) => {
                        if (!current[group.id]) return current
                        const next = { ...current }
                        delete next[group.id]
                        return next
                      })
                    }}
                    onToggle={() => setSelectedGroups((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}
                    onCompare={() => void compareGroupContent(group.id)}
                  />
                ))}
              </div>
              {groups.length > 0 ? (
                <div className="compare-actionbar">
                  <span>{t('comparePendingClean')} <strong>{validation.selectedItems.length}</strong> {t('compareUnitItems')}</span>
                  <span>{t('compareReclaim')} <strong>{formatBytes(validation.selectedBytes)}</strong></span>
                  <span className={validation.valid ? 'selection-valid' : 'selection-warning'}>
                    {validation.valid ? t('compareKeepValid') : selectedGroups.length === 0 ? t('quickSelectGroupsHint') : t('quickKeepRequired')}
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
      {differenceAnalysis ? (
        <QuickFolderDifferenceDialog
          analysis={differenceAnalysis}
          onCancel={() => { setDifferenceAnalysis(null); setActiveCompareGroup(null) }}
          onConfirm={confirmDifferences}
        />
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
