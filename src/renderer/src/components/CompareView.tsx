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
import { fileExtension, formatBytes, formatDate } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { validateCompareSelection } from '../../../shared/compare-selection'
import { useAppStore } from '../store'
import { Icon } from './Icon'
import { OperationDialog, type OperationDialogRequest } from './OperationDialog'

const phaseLabels = {
  scan: '掃描來源',
  quick: '快速指紋',
  hash: '完整 SHA-256',
  folders: '資料夾指紋'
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
                <span className={`badge ${isExternalPath(devices, item.path) ? 'amber' : 'blue'}`}>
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

export function CompareView(): ReactElement {
  const cwd = useAppStore((state) => state.cwd)
  const devices = useAppStore((state) => state.devices)
  const reloadDir = useAppStore((state) => state.reloadDir)
  const [sources, setSources] = useState<string[]>(cwd ? [cwd] : [])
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
  const [operation, setOperation] = useState<OperationDialogRequest | null>(null)
  const jobRef = useRef<string | null>(null)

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

  const groups = useMemo(() => result?.groups ?? [], [result])
  const validation = useMemo(() => validateCompareSelection(groups, keeps, selected), [groups, keeps, selected])
  const blockReason =
    selected.length === 0
      ? '每組先選主要保留，再勾選要清理的其他份'
      : groups.some((group) => !keeps[group.id])
        ? '請先為每個群組選擇「主要保留」'
        : validation.errors[0] ?? ''

  const start = async () => {
    setError('')
    setNotice('')
    setResult(null)
    setSelected([])
    setKeeps({})
    setStatus('running')
    try {
      const jobId = await window.api.startCompare({
        sources,
        exclusions: DEFAULT_EXCLUSIONS,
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

  const addSource = async () => {
    const path = await window.api.chooseDirectory()
    if (path) setSources((current) => (current.includes(path) ? current : [...current, path]))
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
    <section className="view compare-view">
      <div className="view-head compare-heading">
        <div>
          <div className="eyebrow">重複檔案比對</div>
          <h1 className="view-title">內容完全一致才算重複</h1>
          <p className="compare-subtitle">大小分組 → 前後 64KB 快速指紋 → 完整 SHA-256；0 byte 與空資料夾不列入。</p>
        </div>
      </div>

      <div className="compare-setup">
        <div className="source-list">
          {sources.map((source) => (
            <span className="source-chip" key={source} title={source}>
              <Icon name="folder" className="sm" />
              <span>{source}</span>
              <button
                disabled={status === 'running'}
                onClick={() => setSources((current) => current.filter((path) => path !== source))}
                aria-label={`移除來源 ${source}`}
              >
                <Icon name="x" className="sm" />
              </button>
            </span>
          ))}
          <button className="btn small" disabled={status === 'running'} onClick={() => void addSource()}>
            <Icon name="plus" className="sm" />加入資料夾
          </button>
          <button
            className="btn small ghost"
            disabled={!cwd || sources.includes(cwd) || status === 'running'}
            onClick={() => setSources((current) => [...current, cwd])}
          >
            使用目前資料夾
          </button>
        </div>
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
          {status === 'running' ? (
            <button className="btn" onClick={() => jobRef.current && void window.api.cancelCompare(jobRef.current)}>取消比對</button>
          ) : (
            <button className="btn primary" disabled={sources.length === 0 || (!includeFiles && !includeFolders)} onClick={() => void start()}>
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
        <div className="compare-summary">
          <strong>{groups.length} 個重複群組</strong>
          <span>{groups.reduce((sum, group) => sum + group.items.length, 0)} 份</span>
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
      ) : null}

      <div className="compare-results">
        {status === 'idle' || status === 'cancelled' ? (
          <div className="empty-state"><Icon name="scan" /><strong>{status === 'cancelled' ? '比對已取消' : '加入一個或多個資料夾開始比對'}</strong><span>單一資料夾也會比對夾內的重複項目</span></div>
        ) : null}
        {status === 'done' && groups.length === 0 ? (
          <div className="empty-state"><Icon name="check" /><strong>沒有找到完全重複的項目</strong><span>部分重複資料夾不會列入，避免誤判</span></div>
        ) : null}
        {groups.map((group, index) => (
          <GroupCard
            key={group.id}
            group={group}
            index={index}
            keep={keeps[group.id]}
            selected={selected}
            expanded={expanded[group.id] ?? false}
            invalid={selected.length > 0 && validation.invalidGroups.includes(group.id)}
            devices={devices}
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
