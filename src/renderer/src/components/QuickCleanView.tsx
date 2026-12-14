import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  CompareGroup,
  CompareItem,
  ComparePhase,
  CompareProgress,
  CompareResult,
  DeviceInfo
} from '../../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../../shared/exclusions'
import type { TranslationKey } from '../../../shared/i18n'
import { formatBytes, formatDate } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { validateCompareSelection } from '../../../shared/compare-selection'
import { buildCleanupPlan, hasExtraContent, type ExtraContentAction } from '../../../shared/cleanup-plan'
import {
  buildQuickCleanGuard,
  quickCleanFileEntry,
  quickCleanSelectedPaths
} from '../../../shared/quick-clean'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'
import { ExtraContentDialog } from './ExtraContentDialog'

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
  onKeep,
  onToggle
}: {
  group: CompareGroup
  keep?: string
  selected: boolean
  invalid: boolean
  devices: DeviceInfo[]
  onKeep: (path: string) => void
  onToggle: () => void
}): ReactElement {
  const { t } = useI18n()
  const names = [...new Set(group.items.map((item) => item.name))]
  const displayName = names.join(' / ')
  return (
    <article className={`compare-group${invalid ? ' invalid' : ''}`}>
      <div className="compare-group-head">
        <label className="clean-check">
          <input type="checkbox" checked={selected} onChange={onToggle} aria-label={t('quickSelectGroup', { name: displayName })} />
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
      </div>
    </article>
  )
}

export function QuickCleanView({ hidden = false }: { hidden?: boolean }): ReactElement {
  const devices = useAppStore((state) => state.devices)
  const cwd = useAppStore((state) => state.cwd)
  const includeHidden = useAppStore((state) => state.showHidden)
  const useDefaultExclusions = useAppStore((state) => state.settings.useDefaultExclusions)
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
  const [extraDialog, setExtraDialog] = useState<CompareItem[] | null>(null)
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
  const selected = useMemo(
    () => quickCleanSelectedPaths(groups, selectedGroups, keeps),
    [groups, selectedGroups, keeps]
  )
  const validation = useMemo(() => validateCompareSelection(groups, keeps, selected), [groups, keeps, selected])
  const allSelected = groups.length > 0 && selectedGroups.length === groups.length
  const deviceRoot = devices.some((device) => device.path === root) ? root : ''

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
    setExtraDialog(null)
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

  const openCleanup = () => {
    if (!validation.valid) return
    const extra = validation.selectedItems.filter(hasExtraContent)
    if (extra.length > 0) {
      setExtraDialog(extra)
      return
    }
    setOperation({
      type: 'delete',
      entries: validation.selectedItems.map(quickCleanFileEntry),
      guard: buildQuickCleanGuard(groups, keeps, selected),
      ignored: {}
    })
  }

  const confirmExtra = async (actions: Record<string, ExtraContentAction>, destination: string) => {
    const plan = buildCleanupPlan(validation.selectedItems, actions)
    if (plan.movePaths.length > 0) {
      const batch = await window.api.moveItems({ sources: plan.movePaths, destination, conflict: 'rename' })
      const failed = batch.results.find((item) => item.status === 'failed')
      if (failed) throw new Error(t('extraMoveFailed', { message: failed.message ?? '' }))
    }
    setExtraDialog(null)
    setOperation({
      type: 'delete',
      entries: plan.deleteEntries,
      guard: buildQuickCleanGuard(groups, keeps, selected),
      ignored: Object.fromEntries(
        validation.selectedItems
          .filter((item) => (item.ignoredFiles ?? 0) > 0)
          .map((item) => [item.path, { files: item.ignoredFiles ?? 0, bytes: item.ignoredBytes ?? 0 }])
      )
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
            <button className="btn primary" disabled={!root} onClick={() => void start()}><Icon name="scan" className="sm" />{t('quickStart')}</button>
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
                {result.protectedSkipped ? <span className="badge gray">{t('compareProtectedSkipped', { count: result.protectedSkipped })}</span> : null}
              </div>
              {!resultDetailed ? <div className="notice quick-scan-warning">{t('quickFastWarning')}</div> : null}
              {groups.length > 0 ? (
                <div className="filter-bar">
                  <button className="btn small" onClick={() => setSelectedGroups(allSelected ? [] : groups.map((group) => group.id))}>
                    {allSelected ? t('compareClearSelection') : t('quickSelectAllGroups')}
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
                ) : groups.map((group) => (
                  <QuickGroup
                    key={group.id}
                    group={group}
                    keep={keeps[group.id]}
                    selected={selectedGroups.includes(group.id)}
                    invalid={validation.invalidGroups.includes(group.id)}
                    devices={devices}
                    onKeep={(path) => setKeeps((current) => ({ ...current, [group.id]: path }))}
                    onToggle={() => setSelectedGroups((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}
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
                  <button className="btn danger" disabled={!validation.valid} onClick={openCleanup}><Icon name="trash" className="sm" />{t('quickCleanSelected')}</button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {extraDialog ? <ExtraContentDialog folders={extraDialog} onCancel={() => setExtraDialog(null)} onConfirm={confirmExtra} /> : null}
      {operation ? (
        <OperationDialog
          request={operation}
          cwd={root || cwd}
          devices={devices}
          onClose={() => setOperation(null)}
          onCompleted={(message) => {
            const completed = new Set(selectedGroups)
            setNotice(message)
            setResult((current) => current ? { ...current, groups: current.groups.filter((group) => !completed.has(group.id)) } : current)
            setSelectedGroups([])
            setKeeps((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !completed.has(id))))
            void reloadDir()
          }}
        />
      ) : null}
    </section>
  )
}
