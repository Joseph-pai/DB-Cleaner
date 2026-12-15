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
  DeviceInfo,
  FileEntry,
  OperationGuard,
  OperationGuardItem,
  SameNameCompareResult
} from '../../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../../shared/exclusions'
import type { TranslationKey } from '../../../shared/i18n'
import { fileExtension, formatBytes, formatDate, humanPathName } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { validateCompareSelection } from '../../../shared/compare-selection'
import { buildCleanupPlan, hasExtraContent, type ExtraContentAction } from '../../../shared/cleanup-plan'
import { sortCompareGroups, type CompareSort } from '../../../shared/compare-sort'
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
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'
import { ExtraContentDialog } from './ExtraContentDialog'
import { SameNameComparePanel } from './SameNameComparePanel'

const phaseKeys: Record<ComparePhase, TranslationKey> = {
  scan: 'comparePhaseScan',
  quick: 'comparePhaseQuick',
  hash: 'comparePhaseHash',
  folders: 'comparePhaseFolders'
}

/** 取得父資料夾路徑（純字串處理，避免依賴 node:path） */
function parentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index > 0 ? trimmed.slice(0, index) : trimmed
}

/** 所在位置壓縮顯示：過長時只保留結尾段落，開頭以 … 代替 */
function compactLocation(path: string, maxSegments = 4): string {
  const dir = parentPath(path)
  const parts = dir.split(/[\\/]/).filter(Boolean)
  if (parts.length <= maxSegments) return dir
  return `…/${parts.slice(-maxSegments).join('/')}`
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

function GroupCard({
  group,
  index,
  keep,
  selected,
  expanded,
  invalid,
  devices,
  verified,
  verifyChecked,
  onKeep,
  onSelect,
  onVerifyToggle,
  onExpand
}: {
  group: CompareGroup
  index: number
  keep?: string
  selected: string[]
  expanded: boolean
  invalid: boolean
  devices: DeviceInfo[]
  verified?: { identical: boolean; message?: string }
  verifyChecked: boolean
  onKeep: (path: string | null) => void
  onSelect: (path: string) => void
  onVerifyToggle: () => void
  onExpand: () => void
}): ReactElement {
  const keepItem = group.items.find((item) => item.path === keep)
  const keepExternal = Boolean(keepItem && isExternalPath(devices, keepItem.path))
  const { t } = useI18n()
  const displayNames = [...new Set(group.items.map((item) => item.name))]
  const displayName = displayNames.join(' / ')
  return (
    <article className={`compare-group${invalid ? ' invalid' : ''}`}>
      <div className="compare-group-head">
        <label className="verify-check" title={t('compareVerifyHint')}>
          <input type="checkbox" checked={verifyChecked} onChange={onVerifyToggle} />
          {t('compareVerifyGroup')}
        </label>
        <button className={`tree-toggle${expanded ? ' expanded' : ''}`} onClick={onExpand} aria-label={t('compareExpandGroup')}>
          <Icon name="chevron" className="sm" />
        </button>
        <Icon name={group.kind === 'folder' ? 'folder' : 'file'} />
        <button className="compare-group-title" onClick={onExpand}>
          <strong className="compare-group-name" title={displayName}>{displayName}</strong>
          <span>
            {t('compareGroupTitle', { index: index + 1 })}・
            {group.kind === 'folder' ? t('typeFolder') : t('typeFile')}・
            {verified ? (verified.identical ? t('compareVerifiedSame') : t('compareVerifiedDifferent')) : t('compareSameNameTime')}・
            {t('compareCopies', { count: group.items.length })}
          </span>
        </button>
        {group.nameDiffers ? <span className="badge amber">{t('compareNameDiffers')}</span> : null}
        {verified ? (
          <span className={`badge ${verified.identical ? 'green' : 'red'}`} title={verified.message}>
            {verified.identical ? t('compareVerifyPass') : t('compareVerifyFail')}
          </span>
        ) : (
          <span className="badge gray">{t('compareUnverified')}</span>
        )}
        <strong>{formatBytes(group.size)}</strong>
      </div>
      <div className="compare-group-locations">
        {group.items.map((item) => (
          <span className="compare-location" key={item.path} title={item.path}>
            <span className={`badge ${item.side === 'source' ? 'blue' : 'green'}`}>
              {item.side === 'source' ? t('compareSource') : t('compareTarget')}
            </span>
            <span className={`badge ${isExternalPath(devices, item.path) ? 'amber' : 'gray'}`}>
              {isExternalPath(devices, item.path) ? t('external') : t('local')}
            </span>
            <span className="compare-location-path">{compactLocation(item.path)}</span>
          </span>
        ))}
      </div>
      {expanded ? (
        <div className="compare-group-body">
          <div className="keep-hint">{t('compareKeepHint')}</div>
          {keepExternal ? (
            <div className="notice error">{t('compareKeepExternal')}</div>
          ) : null}
          {(() => {
            const sourceItem = group.items.find((it) => it.side === 'source')
            const targetItem = group.items.find((it) => it.side === 'target')
            const targetNewer = sourceItem && targetItem && targetItem.mtime > sourceItem.mtime + 1000
            const sourceNewer = sourceItem && targetItem && sourceItem.mtime > targetItem.mtime + 1000
            return group.items.map((item) => {
              const isKeep = keep === item.path
              const expiredClass = item.side === 'target' && targetNewer ? ' expired-target' : item.side === 'source' && sourceNewer ? ' expired-source' : ''
              const expiredTitle = item.side === 'target' && targetNewer
                ? t('compareExpiredTarget', { date: formatDate(targetItem!.mtime) })
                : item.side === 'source' && sourceNewer
                  ? t('compareExpiredSource', { date: formatDate(sourceItem!.mtime) })
                  : ''
              return (
                <div className={`compare-item${isKeep ? ' keeping' : ''}${expiredClass}`} key={item.path} title={expiredTitle || undefined}>
                  <input
                    type="radio"
                    name={`keep-${group.id}`}
                    checked={isKeep}
                    onChange={() => onKeep(item.path)}
                    onClick={() => {
                      // 再次點擊已選取的主要保留可取消
                      if (isKeep) onKeep(null)
                    }}
                    aria-label={t('compareKeepAria', { path: item.path })}
                  />
                  {targetNewer && item.side === 'target' ? <span className="badge red">{t('compareExpiredTarget', { date: '' }).split('：')[0]}</span> : null}
                  {sourceNewer && item.side === 'source' ? <span className="badge red">{t('compareExpiredSource', { date: '' }).split('：')[0]}</span> : null}
                  <span className={isKeep ? 'badge green' : 'badge gray'}>
                    {isKeep ? t('comparePrimaryKeep') : t('compareSetKeep')}
                  </span>
                  {item.side === 'source' ? <span className="badge blue">{t('compareSource')}</span> : null}
                  {item.side === 'target' ? <span className="badge green">{t('compareTarget')}</span> : null}
                  <span className={`badge ${isExternalPath(devices, item.path) ? 'amber' : 'gray'}`}>
                    {isExternalPath(devices, item.path) ? t('external') : t('local')}
                  </span>
                  <div className="compare-path">
                    <strong>{item.path}</strong>
                    <small>
                      {formatDate(item.mtime)}・{formatBytes(item.size)}
                      {item.isDirectory && (item.ignoredFiles ?? 0) > 0
                        ? t('compareIgnoredItems', {
                            count: item.ignoredFiles ?? 0,
                            size: formatBytes(item.ignoredBytes ?? 0)
                          })
                        : ''}
                    </small>
                  </div>
                  <label className="clean-check">
                    <input
                      type="checkbox"
                      checked={selected.includes(item.path)}
                      disabled={isKeep || (group.items.length > 1 && !keep)}
                      onChange={() => onSelect(item.path)}
                    />
                    {t('compareClean')}
                  </label>
                </div>
              )
            })
          })()}
          {group.kind === 'folder' ? (
            <details className="compare-members">
              <summary>{t('compareMemberDetails', { count: group.items[0].members.length })}</summary>
              {group.items[0].members.slice(0, 100).map((member) => (
                <div key={member.relativePath}>
                  <span>{member.relativePath}</span>
                  <code>{member.hash.slice(0, 8)}</code>
                  <small>{formatBytes(member.size)}</small>
                </div>
              ))}
              {group.items[0].members.length > 100 ? <small>{t('showingFirst100')}</small> : null}
            </details>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

export function CompareView({ hidden = false }: { hidden?: boolean }): ReactElement {
  const cwd = useAppStore((state) => state.cwd)
  const devices = useAppStore((state) => state.devices)
  const useDefaultExclusions = useAppStore((state) => state.settings.useDefaultExclusions)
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
  // 檔案、資料夾與同名資料夾比對是基本行為，固定開啟，不再提供開關
  const includeFiles = true
  const includeFolders = true
  const sameFolderName = true
  const [includeHidden, setIncludeHidden] = useState(false)
  const [maxDepth, setMaxDepth] = useState<number | null>(null)
  /** 詳細比對（產生清單時就計算指紋＋SHA-256）vs 默認比對（只用名稱＋修改時間產生清單） */
  const [hashContent, setHashContent] = useState(false)
  /** 同名資料夾比對：只列目標側同名項目，可展開逐項勾選 */
  const [sameNameMode, setSameNameMode] = useState(false)
  const [sameNameStatus, setSameNameStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [sameNameResult, setSameNameResult] = useState<SameNameCompareResult | null>(null)
  const [sameNameOpen, setSameNameOpen] = useState(false)
  const [sameNameKey, setSameNameKey] = useState(0)
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle')
  const [progress, setProgress] = useState<CompareProgress | null>(null)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [keeps, setKeeps] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [verifySelected, setVerifySelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [allExpanded, setAllExpanded] = useState(false)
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
  const [resultsOpen, setResultsOpen] = useState(false)
  /** 使用者按下驗證後才產生的深度比對結果 */
  const [verified, setVerified] = useState<Record<string, { identical: boolean; message?: string }>>({})
  const [verifying, setVerifying] = useState(false)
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
      setAllExpanded(false)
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
        if (groupKind !== 'all' && group.kind !== groupKind) return false
        // 結果清單只保留目標項目，來源參考檔不會出現，因此僅在無目標範圍時才用參考檔過濾
        if (scanReference && (result?.targetRoots.length ?? 0) === 0 && !group.items.some((item) => item.path === scanReference)) return false
        if (typeFilter !== 'all' && group.kind === 'file') {
          const name = group.items[0].name
          const matched = typeFilter.startsWith('ext:')
            ? matchesExtension(name, false, typeFilter.slice(4))
            : matchesKind(name, false, typeFilter as FileKind)
          if (!matched) return false
        }
        if (keyword && !group.items.some((item) => item.name.toLowerCase().includes(keyword) || item.path.toLowerCase().includes(keyword))) {
          return false
        }
        return true
      })
    return sortCompareGroups(filtered, resultSort)
  }, [groups, groupKind, typeFilter, groupSearch, scanReference, resultSort, result])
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

  /** 可見結果中所有 target 側 item 的路徑 */
  const visibleTargetPaths = useMemo(
    () => visibleGroups.flatMap(({ group }) => group.items.filter((item) => item.side === 'target').map((item) => item.path)),
    [visibleGroups]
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
        maxDepth,
        sameFolderName,
        hashContent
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

  const runSameName = async () => {
    const sourceRoot =
      sourceSelection.includes.length === 1 && sourceSelection.includes[0].isDirectory
        ? sourceSelection.includes[0].path
        : null
    const targetRoot =
      targetSelection.includes.length === 1 && targetSelection.includes[0].isDirectory
        ? targetSelection.includes[0].path
        : null
    if (!sourceRoot || !targetRoot) {
      setError(t('sameNameNeedSingleRoot'))
      return
    }
    setError('')
    setNotice('')
    setSameNameResult(null)
    setSameNameStatus('running')
    setSameNameOpen(true)
    try {
      const result = await window.api.compareSameName({
        sourceRoot,
        targetRoot,
        includeHidden,
        exclusions: useDefaultExclusions ? DEFAULT_EXCLUSIONS : []
      })
      setSameNameResult(result)
      setSameNameKey((current) => current + 1)
      setSameNameStatus('done')
    } catch (cause) {
      setSameNameStatus('error')
      setError((cause as Error).message)
    }
  }
  const runSameNameRef = useRef(runSameName)
  runSameNameRef.current = runSameName

  const start = () => {
    if (sameNameMode) {
      void runSameName()
      return
    }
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

  const openOperation = (type: 'move' | 'delete') => {
    if (!validation.valid) return
    // 刪除含額外內容的資料夾時，先讓使用者決定保留／刪除／搬移
    if (type === 'delete') {
      const withExtra = validation.selectedItems.filter(hasExtraContent)
      if (withExtra.length > 0) {
        setExtraDialog(withExtra)
        return
      }
    }
    const ignored = Object.fromEntries(
      validation.selectedItems
        .filter((item) => item.isDirectory && (item.ignoredFiles ?? 0) > 0)
        .map((item) => [item.path, { files: item.ignoredFiles ?? 0, bytes: item.ignoredBytes ?? 0 }])
    )
    setOperation({
      type,
      entries: validation.selectedItems.map(toFileEntry),
      guard: buildOperationGuard(groups, keeps, selected),
      ignored
    })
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
          <span className="compare-mode">
            <label><input type="radio" name="compareMode" checked={!hashContent && !sameNameMode} onChange={() => { setHashContent(false); setSameNameMode(false) }} />{t('compareModeQuick')}</label>
            <label><input type="radio" name="compareMode" checked={hashContent && !sameNameMode} onChange={() => { setHashContent(true); setSameNameMode(false) }} />{t('compareModeFull')}</label>
            <label><input type="radio" name="compareMode" checked={sameNameMode} onChange={() => { setSameNameMode(true); setHashContent(false) }} />{t('compareSameNameMode')}</label>
          </span>
          <label><input type="checkbox" checked={includeHidden} onChange={(event) => setIncludeHidden(event.target.checked)} />{t('compareIncludeHidden')}</label>
          <select
            className="compact-select"
            value={maxDepth === null ? 'all' : String(maxDepth)}
            onChange={(event) => setMaxDepth(event.target.value === 'all' ? null : Number(event.target.value))}
            aria-label={t('compareDepth')}
          >
            <option value="all">{t('compareDepthAll')}</option>
            <option value="0">{t('compareDepthCurrent')}</option>
            <option value="2">{t('compareDepth2')}</option>
            <option value="3">{t('compareDepth3')}</option>
          </select>
          <span className="toolbar-spacer" />
          <span className="badge gray">{t('compareScopeCount', { count: scopePaths.length })}</span>
          {status === 'running' ? (
            <button className="btn" onClick={requestCancel}>{t('compareCancel')}</button>
          ) : (
            <button className="btn primary" disabled={scopePaths.length === 0} onClick={() => void start()}>
              <Icon name="scan" className="sm" />{t('compareStart')}
            </button>
          )}
          {sameNameResult && !sameNameOpen ? (
            <button className="btn" onClick={() => setSameNameOpen(true)}>
              {t('compareViewResults')}
            </button>
          ) : null}
          {result && !resultsOpen ? (
            <button className="btn" onClick={() => setResultsOpen(true)}>
              {t('compareViewResults')}
            </button>
          ) : null}
        </div>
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

      {sameNameStatus === 'running' ? (
        <div className="compare-progress-box">
          <span className="status-dot running" />
          <strong>{t('sameNameRunning')}</strong>
          <div className="compare-progress-track">
            <div style={{ width: '30%' }} />
          </div>
        </div>
      ) : null}

      {status === 'idle' || status === 'cancelled' || (status === 'done' && groups.length === 0) ? (
        sameNameMode ? null : (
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
        )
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
            <button
              className="btn small"
              onClick={() => {
                const next = !allExpanded
                setAllExpanded(next)
                setExpanded(Object.fromEntries(groups.map((group) => [group.id, next])))
              }}
            >
              {allExpanded ? t('compareCollapseAll') : t('compareExpandAll')}
            </button>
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
        {visibleGroups.map(({ group }, position) => (
          <GroupCard
            key={group.id}
            group={group}
            index={position}
            keep={keeps[group.id]}
            selected={selected}
            expanded={expanded[group.id] ?? false}
            invalid={selected.length > 0 && validation.invalidGroups.includes(group.id)}
            devices={devices}
            verified={verified[group.id]}
            verifyChecked={verifySelected.includes(group.id)}
            onVerifyToggle={() => setVerifySelected((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}
            onExpand={() => setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))}
            onKeep={(path) => {
              setKeeps((current) => {
                if (!path) {
                  const next = { ...current }
                  delete next[group.id]
                  return next
                }
                return { ...current, [group.id]: path }
              })
              if (path) setSelected((current) => current.filter((item) => item !== path))
            }}
            onSelect={(path) => setSelected((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path])}
          />
        ))}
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

      {sameNameResult && sameNameOpen ? (
        <div className="result-modal-backdrop">
          <div className="result-modal same-name-modal" role="dialog" aria-modal="true" aria-label={t('sameNameTitle')}>
            <div className="result-modal-head">
              <Icon name="scan" />
              <strong>{t('sameNameTitle')}</strong>
              <span
                className="result-scope"
                title={`${sameNameResult.sourceRoot}\n${sameNameResult.targetRoot}`}
              >
                {`${humanPathName(sameNameResult.sourceRoot)} → ${humanPathName(sameNameResult.targetRoot)}`}
              </span>
              <span className="toolbar-spacer" />
              <button className="btn small" onClick={() => setSameNameOpen(false)}>
                {t('compareCloseResults')}
              </button>
            </div>
            <div className="result-modal-body">
              <SameNameComparePanel
                key={sameNameKey}
                result={sameNameResult}
                onDelete={(entries, guard) => setOperation({ type: 'delete', entries, guard, ignored: {} })}
              />
            </div>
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

      {operation ? (
        <OperationDialog
          request={operation}
          cwd={cwd}
          devices={devices}
          onClose={() => setOperation(null)}
          onCompleted={(message) => {
            setNotice(t('compareClearedNotice', { message }))
            if (sameNameMode) {
              setSameNameOpen(false)
              setSameNameResult(null)
              setSameNameStatus('idle')
              void reloadDir()
              void runSameNameRef.current()
              return
            }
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
    </section>
  )
}
