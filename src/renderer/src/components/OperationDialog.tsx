import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type {
  ConflictPolicy,
  DeviceInfo,
  FileEntry,
  OperationBatchResult,
  OperationGuard,
  OperationItemResult
} from '../../../shared/types'
import { formatBytes } from '../../../shared/format'
import { isExternalPath } from '../../../shared/device-path'
import { Icon } from './Icon'

export type OperationDialogRequest =
  | { type: 'create-folder' }
  | { type: 'rename'; entries: FileEntry[] }
  | {
      type: 'copy' | 'move' | 'delete'
      entries: FileEntry[]
      guard?: OperationGuard
      /** 資料夾內未納入比對、但刪除時會一併移除的內容 */
      ignored?: Record<string, { files: number; bytes: number }>
    }

interface Props {
  request: OperationDialogRequest
  cwd: string
  devices: DeviceInfo[]
  onClose: () => void
  onCompleted: (message: string) => void
}

function resultLabel(result: OperationItemResult): string {
  if (result.status === 'success') return '成功'
  if (result.status === 'skipped') return '略過'
  if (result.status === 'requires-permanent') return '需永久刪除確認'
  return '失敗'
}

export function OperationDialog({ request, cwd, devices, onClose, onCompleted }: Props): ReactElement {
  const [name, setName] = useState(request.type === 'rename' ? request.entries[0]?.name ?? '' : '')
  const [destination, setDestination] = useState('')
  const [conflict, setConflict] = useState<ConflictPolicy>('rename')
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false)
  const [permanentConfirmed, setPermanentConfirmed] = useState(false)
  const [pendingPermanent, setPendingPermanent] = useState<string[]>([])
  const [results, setResults] = useState<OperationItemResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [measured, setMeasured] = useState<Record<string, number>>({})
  const [measuring, setMeasuring] = useState(false)
  const [measureFailed, setMeasureFailed] = useState(false)

  const entries = request.type === 'create-folder' ? [] : request.entries
  const guard = request.type === 'move' || request.type === 'delete' ? request.guard : undefined
  const ignored = request.type === 'move' || request.type === 'delete' ? request.ignored : undefined
  const folderPaths = useMemo(
    () => entries.filter((entry) => entry.isDirectory && entry.size === null).map((entry) => entry.path),
    [entries]
  )
  const ignoredWarnings = useMemo(() => {
    if (!ignored) return []
    return entries
      .filter((entry) => entry.isDirectory && (ignored[entry.path]?.files ?? 0) > 0)
      .map((entry) => {
        const stats = ignored[entry.path] ?? { files: 0, bytes: 0 }
        return { name: entry.name, files: stats.files, bytes: stats.bytes }
      })
  }, [entries, ignored])

  useEffect(() => {
    if (folderPaths.length === 0) return
    let active = true
    setMeasuring(true)
    setMeasureFailed(false)
    void window.api
      .measurePaths(folderPaths)
      .then((result) => {
        if (!active) return
        setMeasured(
          Object.fromEntries(Object.entries(result).map(([path, stats]) => [path, stats.bytes]))
        )
      })
      .catch(() => {
        if (active) setMeasureFailed(true)
      })
      .finally(() => {
        if (active) setMeasuring(false)
      })
    return () => {
      active = false
    }
  }, [folderPaths])

  const totalBytes = entries.reduce((sum, entry) => sum + (entry.size ?? measured[entry.path] ?? 0), 0)
  const title =
    request.type === 'create-folder'
      ? '新增資料夾'
      : request.type === 'rename'
        ? '重新命名'
        : request.type === 'copy'
          ? '複製所選項目'
          : request.type === 'move'
            ? '移動所選項目'
            : '刪除確認'

  const finish = (batch: OperationBatchResult) => {
    const success = batch.results.filter((item) => item.status === 'success').length
    const failed = batch.results.filter((item) => item.status === 'failed').length
    const skipped = batch.results.filter((item) => item.status === 'skipped').length
    const requires = batch.results.filter((item) => item.status === 'requires-permanent')
    const summary = `成功 ${success} 項${failed ? `・失敗 ${failed} 項` : ''}${skipped ? `・略過 ${skipped} 項` : ''}`
    if (success + failed + skipped > 0) onCompleted(summary)
    if (requires.length > 0) {
      setPendingPermanent(requires.map((item) => item.source))
      setResults(null)
      setPermanentConfirmed(false)
      return
    }
    if (failed > 0 || skipped > 0) setResults(batch.results)
    else onClose()
  }

  const run = async (callback: () => Promise<OperationBatchResult>) => {
    setBusy(true)
    setError('')
    try {
      finish(await callback())
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirmDisabled =
    busy ||
    measuring ||
    (request.type === 'create-folder' && !name.trim()) ||
    (request.type === 'rename' && (!name.trim() || name === entries[0]?.name)) ||
    ((request.type === 'copy' || request.type === 'move') &&
      (!destination || (conflict === 'overwrite' && !overwriteConfirmed))) ||
    (request.type === 'delete' && pendingPermanent.length > 0 && !permanentConfirmed)

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <strong>{title}</strong>
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="關閉">
            <Icon name="x" className="sm" />
          </button>
        </div>

        {request.type !== 'create-folder' ? (
          <div className="operation-summary">
            <strong>{entries.length}</strong> 個項目・{measuring ? '容量計算中…' : formatBytes(totalBytes)}
            {measureFailed ? <span className="danger-text">部分資料夾容量無法計算</span> : null}
            {pendingPermanent.length > 0 ? <span className="danger-text">其中 {pendingPermanent.length} 項將永久刪除</span> : null}
          </div>
        ) : null}

        {ignoredWarnings.length > 0 ? (
          <div className="notice error">
            {ignoredWarnings.map((warning) => (
              <div key={warning.name}>
                資料夾「{warning.name}」內另有 {warning.files} 個未納入比對的項目（
                {formatBytes(warning.bytes)}），刪除時會一併移除。
              </div>
            ))}
          </div>
        ) : null}

        {request.type === 'create-folder' ? (
          <label className="field">
            <span>資料夾名稱</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="輸入新資料夾名稱"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !confirmDisabled) void run(() => window.api.createFolder(cwd, name))
              }}
            />
          </label>
        ) : null}

        {request.type === 'rename' ? (
          <label className="field">
            <span>新名稱</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !confirmDisabled) {
                  void run(() => window.api.renameItem(entries[0].path, name))
                }
              }}
            />
          </label>
        ) : null}

        {request.type === 'copy' || request.type === 'move' ? (
          <>
            <label className="field">
              <span>{request.type === 'copy' ? '要複製到哪個資料夾？' : '要移動到哪個資料夾？'}</span>
              <div className="destination-row">
                <input value={destination} readOnly placeholder="請選擇目的地" />
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    void window.api.chooseDirectory().then((path) => {
                      if (path) setDestination(path)
                    })
                  }}
                >
                  瀏覽…
                </button>
              </div>
            </label>
            <div className="field">
              <span>目的地已有同名項目時</span>
              <div className="radio-group">
                {([
                  ['skip', '略過'],
                  ['rename', '自動改名'],
                  ['overwrite', '覆蓋']
                ] as const).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="conflict"
                      checked={conflict === value}
                      onChange={() => setConflict(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            {conflict === 'overwrite' ? (
              <label className="danger-confirm">
                <input
                  type="checkbox"
                  checked={overwriteConfirmed}
                  onChange={(event) => setOverwriteConfirmed(event.target.checked)}
                />
                我了解同名項目會被覆蓋，原有內容無法復原
              </label>
            ) : null}
          </>
        ) : null}

        {request.type === 'delete' && pendingPermanent.length === 0 ? (
          <div className="delete-route-list">
            {entries.map((entry) => {
              const external = isExternalPath(devices, entry.path)
              return (
                <div key={entry.path}>
                  <span className={`badge ${external ? 'amber' : 'blue'}`}>{external ? '外接' : '本機'}</span>
                  <span title={entry.path}>{entry.name}</span>
                  <small>{external ? '系統垃圾桶' : 'App 隔離區・可還原'}</small>
                </div>
              )
            })}
          </div>
        ) : null}

        {pendingPermanent.length > 0 ? (
          <div className="permanent-box">
            <strong>以下項目不支援系統垃圾桶</strong>
            <p>繼續將永久刪除，無法復原。系統不會自動升級刪除方式，必須由你再次確認。</p>
            <div className="permanent-paths">
              {pendingPermanent.map((path) => (
                <div key={path}>{path}</div>
              ))}
            </div>
            <label className="danger-confirm">
              <input
                type="checkbox"
                checked={permanentConfirmed}
                onChange={(event) => setPermanentConfirmed(event.target.checked)}
              />
              我了解這些項目將永久刪除且無法復原
            </label>
          </div>
        ) : null}

        {results ? (
          <div className="operation-results">
            {results.map((result) => (
              <div key={`${result.source}-${result.status}`}>
                <span className={`badge ${result.status === 'success' ? 'green' : result.status === 'skipped' ? 'gray' : 'red'}`}>
                  {resultLabel(result)}
                </span>
                <span title={result.source}>{result.source}</span>
                {result.message ? <small>{result.message}</small> : null}
              </div>
            ))}
          </div>
        ) : null}

        {error ? <div className="notice error">{error}</div> : null}

        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            {results ? '完成' : '取消'}
          </button>
          {!results ? (
            <button
              className={`btn ${request.type === 'delete' ? 'danger' : 'primary'}`}
              disabled={confirmDisabled}
              onClick={() => {
                if (request.type === 'create-folder') {
                  void run(() => window.api.createFolder(cwd, name))
                } else if (request.type === 'rename') {
                  void run(() => window.api.renameItem(entries[0].path, name))
                } else if (request.type === 'copy') {
                  void run(() =>
                    window.api.copyItems({
                      sources: entries.map((entry) => entry.path),
                      destination,
                      conflict,
                      overwriteConfirmed
                    })
                  )
                } else if (request.type === 'move') {
                  void run(() =>
                    window.api.moveItems({
                      sources: entries.map((entry) => entry.path),
                      destination,
                      conflict,
                      overwriteConfirmed,
                      guard
                    })
                  )
                } else {
                  const paths = pendingPermanent.length > 0 ? pendingPermanent : entries.map((entry) => entry.path)
                  const activeGuard =
                    guard && pendingPermanent.length > 0
                      ? { ...guard, items: guard.items.filter((item) => pendingPermanent.includes(item.path)) }
                      : guard
                  void run(() =>
                    window.api.deleteItems({
                      paths,
                      permanentConfirmed: pendingPermanent.length > 0,
                      guard: activeGuard
                    })
                  )
                }
              }}
            >
              {busy
                ? '處理中…'
                : pendingPermanent.length > 0
                  ? '永久刪除'
                  : request.type === 'delete'
                    ? '確認刪除'
                    : request.type === 'copy'
                      ? '確認複製'
                      : request.type === 'move'
                        ? '確認移動'
                        : request.type === 'rename'
                          ? '重新命名'
                          : '確認'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
