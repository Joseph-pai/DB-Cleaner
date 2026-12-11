import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  CompareGroup,
  CompareItem,
  CompareProgress,
  CompareResult,
  DeviceInfo,
  FileEntry,
  OperationGuard,
  OperationGuardItem
} from '../../../shared/types'
import { DEFAULT_EXCLUSIONS } from '../../../shared/exclusions'
import { fileExtension, formatBytes, formatDate, humanPathName } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { isSameOrWithin, validateCompareSelection } from '../../../shared/compare-selection'
import { selectionPaths, toggleCompareSelection, type CompareSelectionEntry } from '../../../shared/compare-tree'
import { matchesKind, type FileKind } from '../../../shared/file-kind'
import { useAppStore } from '../store'
import { CompareTree } from './CompareTree'
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'

const phaseLabels = {
  scan: '掃描來源',
  quick: '快速指紋',
  hash: '完整 SHA-256',
  folders: '資料夾指紋'
}

const typeFilters: { value: FileKind | 'all'; label: string }[] = [
  { value: 'all', label: '全部類型' },
  { value: 'image', label: '圖片' },
  { value: 'audio', label: '音樂' },
  { value: 'video', label: '影片' },
  { value: 'document', label: '文件' }
]

interface Sides {
  sources: string[]
  targets: string[]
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
    hash: group.kind === 'file' ? group.hash : undefined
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
  sides,
  onKeep,
  onSelect,
  onExpand
}: {
  group: CompareGroup
  index: number
  keep?: string
  selected: string[]
  expanded: boolean
  invalid: boolean
  devices: DeviceInfo[]
  sides: Sides
  onKeep: (path: string) => void
  onSelect: (path: string) => void
  onExpand: () => void
}): ReactElement {
  const keepItem = group.items.find((item) => item.path === keep)
  const keepExternal = Boolean(keepItem && isExternalPath(devices, keepItem.path))
  return (
    <article className={`compare-group${invalid ? ' invalid' : ''}`}>
      <div className="compare-group-head">
        <button className={`tree-toggle${expanded ? ' expanded' : ''}`} onClick={onExpand} aria-label="展開群組">
          <Icon name="chevron" className="sm" />
        </button>
        <Icon name={group.kind === 'folder' ? 'folder' : 'file'} />
        <button className="compare-group-title" onClick={onExpand}>
          <strong>群組 #{index + 1}</strong>
          <span>{group.kind === 'folder' ? '資料夾' : '檔案'}・內容完全一致・{group.items.length} 份</span>
        </button>
        {group.nameDiffers ? <span className="badge amber">檔名不同</span> : null}
        <span className="badge gray">SHA {group.hash.slice(0, 8)}</span>
        <strong>{formatBytes(group.size)}</strong>
      </div>
      {expanded ? (
        <div className="compare-group-body">
          <div className="keep-hint">請手動選擇一份「主要保留」，再勾選其他份清理。系統不會自動建議或預選。</div>
          {keepExternal ? (
            <div className="notice error">主要保留位於外接裝置，拔除後本機將沒有可用副本。</div>
          ) : null}
          {group.items.map((item) => {
            const isKeep = keep === item.path
            const inSource = sides.sources.some((root) => isSameOrWithin(root, item.path))
            const inTarget = sides.targets.some((root) => isSameOrWithin(root, item.path))
            return (
              <div className={`compare-item${isKeep ? ' keeping' : ''}`} key={item.path}>
                <input
                  type="radio"
                  name={`keep-${group.id}`}
                  checked={isKeep}
                  onChange={() => onKeep(item.path)}
                  aria-label={`主要保留 ${item.path}`}
                />
                <span className={isKeep ? 'badge green' : 'badge gray'}>{isKeep ? '主要保留' : '設為保留'}</span>
                {inSource ? <span className="badge blue">來源</span> : null}
                {inTarget ? <span className="badge green">目標</span> : null}
                <span className={`badge ${isExternalPath(devices, item.path) ? 'amber' : 'gray'}`}>
                  {isExternalPath(devices, item.path) ? '外接' : '本機'}
                </span>
                <div className="compare-path" title={item.path}>
                  <strong>{item.path}</strong>
                  <small>
                    {formatDate(item.mtime)}・{formatBytes(item.size)}
                    {item.isDirectory && (item.ignoredFiles ?? 0) > 0
                      ? `・另有 ${item.ignoredFiles} 個未納入比對項目（${formatBytes(item.ignoredBytes ?? 0)}）`
                      : ''}
                  </small>
                </div>
                <label className="clean-check">
                  <input
                    type="checkbox"
                    checked={selected.includes(item.path)}
                    disabled={!keep || isKeep}
                    onChange={() => onSelect(item.path)}
                  />
                  清理
                </label>
              </div>
            )
          })}
          {group.kind === 'folder' ? (
            <details className="compare-members">
              <summary>逐檔比對明細（{group.items[0].members.length} 個檔案）</summary>
              {group.items[0].members.slice(0, 100).map((member) => (
                <div key={member.relativePath}>
                  <span>{member.relativePath}</span>
                  <code>{member.hash.slice(0, 8)}</code>
                  <small>{formatBytes(member.size)}</small>
                </div>
              ))}
              {group.items[0].members.length > 100 ? <small>僅顯示前 100 項</small> : null}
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
  const reloadDir = useAppStore((state) => state.reloadDir)
  const [sourceSelection, setSourceSelection] = useState<CompareSelectionEntry[]>(
    cwd ? [{ path: cwd, isDirectory: true }] : []
  )
  const [targetSelection, setTargetSelection] = useState<CompareSelectionEntry[]>([])
  const [includeFiles, setIncludeFiles] = useState(true)
  const [includeFolders, setIncludeFolders] = useState(true)
  const [includeHidden, setIncludeHidden] = useState(false)
  const [maxDepth, setMaxDepth] = useState<number | null>(null)
  const [sameFolderName, setSameFolderName] = useState(true)
  const [strict, setStrict] = useState(false)
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle')
  const [progress, setProgress] = useState<CompareProgress | null>(null)
  const [result, setResult] = useState<CompareResult | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [keeps, setKeeps] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<string[]>([])
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [allExpanded, setAllExpanded] = useState(false)
  const [groupKind, setGroupKind] = useState<'all' | 'file' | 'folder'>('all')
  const [typeFilter, setTypeFilter] = useState<FileKind | 'all'>('all')
  const [scanSides, setScanSides] = useState<Sides>({ sources: [], targets: [] })
  const [scanReference, setScanReference] = useState<string | null>(null)
  const [operation, setOperation] = useState<OperationDialogRequest | null>(null)
  const jobRef = useRef<string | null>(null)
  /** 只在第一次取得目前資料夾時預填來源，之後不覆蓋使用者選擇 */
  const seededRef = useRef(Boolean(cwd))

  useEffect(() => {
    if (seededRef.current || !cwd) return
    seededRef.current = true
    setSourceSelection([{ path: cwd, isDirectory: true }])
  }, [cwd])

  useEffect(() => {
    const offProgress = window.api.onCompareProgress((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      setProgress(payload)
    })
    const offDone = window.api.onCompareDone((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      jobRef.current = payload.jobId
      setResult(payload)
      setStatus('done')
      setProgress(null)
      setSelected([])
      setKeeps({})
      setExpanded({})
      setAllExpanded(false)
      const offline = payload.skipped.filter((item) => item.reason === 'offline').length
      if (offline > 0) {
        setNotice(`有 ${offline} 項因裝置離線而中止，請重新連接後再比對`)
      }
    })
    const offError = window.api.onCompareError((payload) => {
      if (jobRef.current && payload.jobId !== jobRef.current) return
      setStatus('error')
      setError(payload.message)
      setProgress(null)
    })
    const offCancelled = window.api.onCompareCancelled((jobId) => {
      if (jobRef.current && jobId !== jobRef.current) return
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
    sourceSelection.length === 1 && !sourceSelection[0].isDirectory ? sourceSelection[0].path : null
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
  const validation = useMemo(() => validateCompareSelection(groups, keeps, selected), [groups, keeps, selected])
  const visibleGroups = useMemo(
    () =>
      groups
        .map((group, index) => ({ group, index }))
        .filter(({ group }) => {
          if (groupKind !== 'all' && group.kind !== groupKind) return false
          if (scanReference && !group.items.some((item) => item.path === scanReference)) return false
          if (typeFilter !== 'all' && group.kind === 'file' && !matchesKind(group.items[0].name, false, typeFilter)) {
            return false
          }
          return true
        }),
    [groups, groupKind, typeFilter, scanReference]
  )
  const blockReason = selected.length === 0 ? '勾選要清理的項目後即可執行' : validation.errors[0] ?? ''

  const start = async () => {
    if (scopePaths.length === 0) {
      setError('請先在來源區勾選要比對的資料夾或檔案')
      return
    }
    setError('')
    setNotice('')
    setResult(null)
    setSelected([])
    setKeeps({})
    setScanSides({ sources: selectionPaths(sourceSelection), targets: selectionPaths(targetSelection) })
    setScanReference(selectionReference)
    setStatus('running')
    try {
      const jobId = await window.api.startCompare({
        sources: scopePaths,
        exclusions: useDefaultExclusions ? DEFAULT_EXCLUSIONS : [],
        includeHidden,
        includeFiles,
        includeFolders,
        maxDepth,
        sameFolderName,
        strict
      })
      jobRef.current = jobId
    } catch (cause) {
      setStatus('error')
      setError((cause as Error).message)
    }
  }

  const openOperation = (type: 'move' | 'delete') => {
    if (!validation.valid) return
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

  return (
    <section className="view compare-view" hidden={hidden}>
      <div className="view-head compare-heading">
        <div>
          <div className="eyebrow">重複檔案比對</div>
          <h1 className="view-title">內容完全一致才算重複</h1>
          <p className="compare-subtitle">大小分組 → 前後 64KB 快速指紋 → 完整 SHA-256；0 byte 與空資料夾不列入。</p>
        </div>
      </div>

      <div className="compare-setup">
        <div className="setup-label">01 · 選擇比對範圍（左：來源、右：目標；目標留白則在來源內自我比對）</div>
        <div className="dual-tree">
          <CompareTree
            title="來源區"
            devices={devices}
            selection={sourceSelection}
            disabled={status === 'running'}
            onToggle={(node) =>
              setSourceSelection((current) => toggleCompareSelection(current, node.path, node.isDirectory))
            }
            onClear={() => setSourceSelection([])}
            onAddCurrent={
              cwd
                ? () => setSourceSelection((current) => toggleCompareSelection(current, cwd, true))
                : undefined
            }
          />
          <CompareTree
            title="目標區"
            devices={devices}
            selection={targetSelection}
            disabled={status === 'running'}
            onToggle={(node) =>
              setTargetSelection((current) => toggleCompareSelection(current, node.path, node.isDirectory))
            }
            onClear={() => setTargetSelection([])}
          />
        </div>
        {selectionReference ? (
          <div className="reference-hint">
            <span className="badge blue">單檔參考模式</span>
            <span>
              以「{humanPathName(selectionReference)}」為基準，在目標區搜尋內容完全相同的檔案；目標區留白時只會比對
              App 內其他已勾選來源。
            </span>
          </div>
        ) : null}
        <div className="setup-label">02 · 範圍與比對條件</div>
        <div className="compare-options">
          <label><input type="checkbox" checked={includeFiles} onChange={(event) => setIncludeFiles(event.target.checked)} />重複檔案</label>
          <label><input type="checkbox" checked={includeFolders} onChange={(event) => setIncludeFolders(event.target.checked)} />重複資料夾</label>
          <label><input type="checkbox" checked={sameFolderName} disabled={!includeFolders} onChange={(event) => setSameFolderName(event.target.checked)} />資料夾同名才比對</label>
          <label><input type="checkbox" checked={strict} onChange={(event) => setStrict(event.target.checked)} />嚴格模式（名稱＋大小＋時間）</label>
          <label><input type="checkbox" checked={includeHidden} onChange={(event) => setIncludeHidden(event.target.checked)} />包含隱藏檔</label>
          <select
            className="compact-select"
            value={maxDepth === null ? 'all' : String(maxDepth)}
            onChange={(event) => setMaxDepth(event.target.value === 'all' ? null : Number(event.target.value))}
            aria-label="比對深度"
          >
            <option value="all">全部子資料夾</option>
            <option value="0">僅目前層</option>
            <option value="2">最多 2 層</option>
            <option value="3">最多 3 層</option>
          </select>
          <span className="toolbar-spacer" />
          <span className="badge gray">範圍 {scopePaths.length} 個路徑</span>
          {status === 'running' ? (
            <button className="btn" onClick={() => jobRef.current && void window.api.cancelCompare(jobRef.current)}>取消比對</button>
          ) : (
            <button className="btn primary" disabled={scopePaths.length === 0 || (!includeFiles && !includeFolders)} onClick={() => void start()}>
              <Icon name="scan" className="sm" />開始比對
            </button>
          )}
        </div>
      </div>

      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <div className="notice error">{error}</div> : null}
      {result?.excludedSources.length ? (
        <div className="notice">已自動排除重複或父子巢狀來源：{result.excludedSources.join('、')}</div>
      ) : null}

      {status === 'running' ? (
        <div className="compare-progress-box">
          <span className="status-dot running" />
          <strong>{phaseLabels[progress?.phase ?? 'scan']}</strong>
          <div className="compare-progress-track">
            <div style={{ width: progress?.total ? `${Math.round((progress.processed / progress.total) * 100)}%` : '12%' }} />
          </div>
          <span>{progress?.processed ?? 0} / {progress?.total ?? '—'}</span>
          <span>快取命中 {progress?.cacheHits ?? 0}</span>
          <small title={progress?.currentPath}>{progress?.currentPath}</small>
        </div>
      ) : null}

      {result ? (
        <>
          <div className="compare-summary">
            <strong>{groups.length} 個重複群組</strong>
            <span>{groups.reduce((sum, group) => sum + group.items.length, 0)} 份</span>
            <span>待清理 <strong>{validation.selectedItems.length}</strong> 項</span>
            <span>預估可釋放 <strong>{formatBytes(validation.selectedBytes)}</strong></span>
            <span>掃描 {result.files.toLocaleString()} 檔案・{result.folders.toLocaleString()} 資料夾</span>
            <span>快取命中 {result.cacheHits}</span>
            <span>{result.durationMs} ms</span>
            {result.skipped.length ? (
              <span className="badge amber" title={result.skipped.map((item) => `${item.path}（${item.reason}）`).join('\n')}>略過 {result.skipped.length}</span>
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
              {allExpanded ? '全收合' : '全展開'}
            </button>
          </div>
          <div className="filter-bar">
            <div className="view-switch">
              <button className={groupKind === 'all' ? 'active' : ''} onClick={() => setGroupKind('all')}>全部群組</button>
              <button className={groupKind === 'file' ? 'active' : ''} onClick={() => setGroupKind('file')}>僅檔案</button>
              <button className={groupKind === 'folder' ? 'active' : ''} onClick={() => setGroupKind('folder')}>僅資料夾</button>
            </div>
            <div className="type-chips">
              {typeFilters.map((filter) => (
                <button
                  key={filter.value}
                  className={`type-chip${typeFilter === filter.value ? ' active' : ''}`}
                  onClick={() => setTypeFilter(filter.value)}
                >
                  {filter.label}
                </button>
              ))}
            </div>
            {scanReference ? (
              <span className="badge blue" title={scanReference}>
                參考檔案：{humanPathName(scanReference)}
              </span>
            ) : null}
            <span className="toolbar-spacer" />
            <span className="badge gray">顯示 {visibleGroups.length} / {groups.length} 組</span>
          </div>
        </>
      ) : null}

      <div className="compare-results">
        {status === 'idle' || status === 'cancelled' ? (
          <div className="empty-state"><Icon name="scan" /><strong>{status === 'cancelled' ? '比對已取消' : '在來源區勾選資料夾或檔案開始比對'}</strong><span>目標區留白時，會在來源範圍內自我比對</span></div>
        ) : null}
        {status === 'done' && groups.length === 0 ? (
          <div className="empty-state">
            <Icon name="check" />
            <strong>{scanReference ? '沒有找到其他相同內容的檔案' : '沒有找到完全重複的項目'}</strong>
            <span>{scanReference ? '可調整目標區或關閉嚴格模式後重試' : '部分重複資料夾不會列入，避免誤判'}</span>
          </div>
        ) : null}
        {status === 'done' && groups.length > 0 && visibleGroups.length === 0 ? (
          <div className="empty-state"><Icon name="scan" /><strong>目前篩選條件沒有符合的群組</strong><span>切換群組類型或檔案類型即可看到其他結果</span></div>
        ) : null}
        {visibleGroups.map(({ group, index }) => (
          <GroupCard
            key={group.id}
            group={group}
            index={index}
            keep={keeps[group.id]}
            selected={selected}
            expanded={expanded[group.id] ?? false}
            invalid={selected.length > 0 && validation.invalidGroups.includes(group.id)}
            devices={devices}
            sides={scanSides}
            onExpand={() => setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))}
            onKeep={(path) => {
              setKeeps((current) => ({ ...current, [group.id]: path }))
              setSelected((current) => current.filter((item) => item !== path))
            }}
            onSelect={(path) => setSelected((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path])}
          />
        ))}
      </div>

      {result && groups.length > 0 ? (
        <div className="compare-actionbar">
          <span>已選 <strong>{validation.selectedItems.length}</strong> 項</span>
          <span>實體容量 <strong>{formatBytes(validation.selectedBytes)}</strong></span>
          <span className={validation.valid ? 'selection-valid' : 'selection-warning'}>
            {validation.valid ? '保留檢查通過' : blockReason}
          </span>
          <span className="toolbar-spacer" />
          <button className="btn" disabled={!validation.valid} onClick={() => openOperation('move')}><Icon name="move" className="sm" />移動到…</button>
          <button className="btn danger" disabled={!validation.valid} onClick={() => openOperation('delete')}><Icon name="trash" className="sm" />刪除所選</button>
        </div>
      ) : null}

      {operation ? (
        <OperationDialog
          request={operation}
          cwd={cwd}
          devices={devices}
          onClose={() => setOperation(null)}
          onCompleted={(message) => {
            setNotice(`${message}；比對結果已清除，請重新比對`)
            setResult(null)
            setSelected([])
            setKeeps({})
            setStatus('idle')
            void reloadDir()
          }}
        />
      ) : null}
    </section>
  )
}
