import { Fragment, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import type { OperationLogEntry, RestoreCandidate, RestoreConflict } from '../../../shared/types'
import { ACTION_LABELS, STATUS_LABELS } from '../../../shared/history'
import { formatBytes, formatDate, humanPathName } from '../../../shared/format'
import { Icon } from './Icon'

type Tab = 'logs' | 'restore'

const DAY_MS = 24 * 60 * 60 * 1000

export function HistoryView({ hidden = false }: { hidden?: boolean }): ReactElement {
  const [tab, setTab] = useState<Tab>('logs')
  const [logs, setLogs] = useState<OperationLogEntry[]>([])
  const [candidates, setCandidates] = useState<RestoreCandidate[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [retentionDays, setRetentionDays] = useState(30)
  const [openBatches, setOpenBatches] = useState<string[]>([])
  const [conflict, setConflict] = useState<{
    id: string
    destination: string
    targetDirectory?: string
  } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [entries, restorable, settings] = await Promise.all([
        window.api.listOperationLogs(),
        window.api.listRestorable(),
        window.api.getSettings()
      ])
      setLogs(entries)
      setCandidates(restorable)
      setRetentionDays(settings.quarantineRetentionDays)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (hidden) return
    void load()
  }, [hidden, load])

  const runRestore = async (id: string, targetDirectory?: string, policy?: RestoreConflict) => {
    setMessage('')
    setError('')
    if (!policy) {
      try {
        const check = await window.api.checkRestoreConflict(id, targetDirectory)
        if (check.exists) {
          setConflict({ id, destination: check.destination, targetDirectory })
          return
        }
      } catch (cause) {
        setError((cause as Error).message)
        return
      }
    }
    setBusyId(id)
    try {
      const result = targetDirectory
        ? await window.api.restoreOperationTo(id, targetDirectory, policy)
        : await window.api.restoreOperation(id, policy)
      const destination = result.results[0]?.destination
      setMessage(destination ? `已還原到：${destination}` : '還原完成')
      await load()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusyId('')
    }
  }

  const resolveConflict = async (policy: RestoreConflict) => {
    if (!conflict) return
    const pending = conflict
    setConflict(null)
    await runRestore(pending.id, pending.targetDirectory, policy)
  }

  const chooseAndRestore = async (id: string) => {
    const directory = await window.api.chooseDirectory()
    if (!directory) return
    await runRestore(id, directory)
  }

  const openTrash = async (devicePath?: string) => {
    setError('')
    try {
      const result = await window.api.openSystemTrash(devicePath)
      if (result) setError(result)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  const exportCsv = async () => {
    setMessage('')
    setError('')
    try {
      const path = await window.api.exportHistory()
      if (path) setMessage(`已匯出紀錄：${path}`)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  const restorableCount = candidates.filter((candidate) => candidate.available).length

  const logsByBatch = useMemo(() => {
    const map: Record<string, OperationLogEntry[]> = {}
    for (const entry of logs) (map[entry.batchId] ??= []).push(entry)
    return map
  }, [logs])

  const toggleBatch = (batchId: string) => {
    setOpenBatches((current) =>
      current.includes(batchId) ? current.filter((id) => id !== batchId) : [...current, batchId]
    )
  }

  return (
    <section className="view" hidden={hidden}>
      <div className="view-head">
        <div>
          <div className="eyebrow">安全紀錄</div>
          <h1 className="view-title">復原中心</h1>
          <div className="breadcrumb">
            隔離區項目可還原回原位置；移動項目會反向移回來源。隔離區保留 {retentionDays} 天，到期自動清除。
          </div>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={() => void exportCsv()} disabled={logs.length === 0}>
            <Icon name="download" className="sm" />
            匯出 CSV
          </button>
          <button className="btn" onClick={() => void openTrash()}>
            <Icon name="trash" className="sm" />
            開啟系統垃圾桶
          </button>
          <button className="btn" onClick={() => void load()} disabled={loading}>
            <Icon name="refresh" className="sm" />
            重新整理
          </button>
        </div>
      </div>

      <div className="history-tabs">
        <div className="view-switch">
          <button className={tab === 'logs' ? 'active' : ''} onClick={() => setTab('logs')}>
            操作紀錄（{logs.length}）
          </button>
          <button className={tab === 'restore' ? 'active' : ''} onClick={() => setTab('restore')}>
            可復原（{restorableCount}）
          </button>
        </div>
      </div>

      {message ? <div className="notice">{message}</div> : null}
      {error ? <div className="notice error">{error}</div> : null}

      {loading ? (
        <div className="empty-state">
          <Icon name="refresh" />
          <strong>正在讀取紀錄…</strong>
        </div>
      ) : tab === 'logs' ? (
        logs.length === 0 ? (
          <div className="empty-state">
            <Icon name="trash" />
            <strong>尚無操作紀錄</strong>
            <span>新增、移動、刪除與還原結果都會記錄在這裡</span>
          </div>
        ) : (
          <div className="file-container">
            <table className="file-table history-table">
              <thead>
                <tr>
                  <th>時間</th>
                  <th>操作</th>
                  <th>來源路徑</th>
                  <th>大小</th>
                  <th>狀態</th>
                  <th>動作</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry) => {
                  const batch = logsByBatch[entry.batchId] ?? []
                  const open = openBatches.includes(entry.batchId)
                  return (
                    <Fragment key={entry.id}>
                      <tr className="file-row">
                        <td>
                          <div className="history-time">
                            <span>{formatDate(entry.timestamp)}</span>
                            {batch.length > 1 ? (
                              <button className="batch-toggle" onClick={() => toggleBatch(entry.batchId)}>
                                {open ? '收合批次' : `批次 ${batch.length} 項`}
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td>{ACTION_LABELS[entry.action]}</td>
                        <td>
                          <div
                            className="history-path"
                            title={entry.destination ? `${entry.source}\n→ ${entry.destination}` : entry.source}
                          >
                            {entry.source}
                            {entry.destination && entry.action !== 'quarantine' ? (
                              <small>→ {entry.destination}</small>
                            ) : null}
                          </div>
                        </td>
                        <td>{formatBytes(entry.size)}</td>
                        <td>
                          <span
                            className={`badge ${entry.status === 'success' || entry.status === 'restored' ? 'green' : entry.status === 'skipped' ? 'gray' : 'red'}`}
                          >
                            {STATUS_LABELS[entry.status]}
                          </span>
                        </td>
                        <td>
                          {entry.action === 'quarantine' && entry.status === 'success' ? (
                            Date.now() - entry.timestamp > retentionDays * DAY_MS ? (
                              <span className="badge gray">已到期清除</span>
                            ) : (
                              <button
                                className="btn small"
                                disabled={busyId === entry.id}
                                onClick={() => void runRestore(entry.id)}
                              >
                                {busyId === entry.id ? '還原中…' : '還原'}
                              </button>
                            )
                          ) : null}
                          {entry.action === 'trash' ? (
                            <button className="btn small" onClick={() => void openTrash(entry.devicePath)}>
                              垃圾桶
                            </button>
                          ) : null}
                        </td>
                      </tr>
                      {open ? (
                        <tr className="batch-detail">
                          <td colSpan={6}>
                            <div className="batch-detail-list">
                              {batch.map((sibling) => (
                                <div key={sibling.id}>
                                  <span>{formatDate(sibling.timestamp)}</span>
                                  <span className="badge gray">{ACTION_LABELS[sibling.action]}</span>
                                  <span
                                    title={
                                      sibling.destination ? `${sibling.source} → ${sibling.destination}` : sibling.source
                                    }
                                  >
                                    {sibling.source}
                                  </span>
                                  <span
                                    className={`badge ${sibling.status === 'success' || sibling.status === 'restored' ? 'green' : sibling.status === 'skipped' ? 'gray' : 'red'}`}
                                  >
                                    {STATUS_LABELS[sibling.status]}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )
      ) : candidates.length === 0 ? (
        <div className="empty-state">
          <Icon name="refresh" />
          <strong>目前沒有可復原的項目</strong>
          <span>移至隔離區或移動成功後，會在這裡提供復原選項</span>
        </div>
      ) : (
        <div className="restore-list">
          {candidates.map((candidate) => (
            <article className={`restore-card${candidate.available ? '' : ' unavailable'}`} key={candidate.id}>
              <span className={`badge ${candidate.action === 'quarantine' ? 'blue' : 'amber'}`}>
                {candidate.action === 'quarantine' ? '隔離區' : '移動'}
              </span>
              <div className="restore-main">
                <strong title={candidate.source}>{humanPathName(candidate.source)}</strong>
                <small title={candidate.source}>{candidate.source}</small>
                {candidate.available ? (
                  <small>可還原到原位置</small>
                ) : (
                  <div className="restore-reasons">{candidate.reasons.join('、')}</div>
                )}
              </div>
              <div className="restore-meta">
                <small>{formatDate(candidate.timestamp)}</small>
                <small>{formatBytes(candidate.size)}</small>
              </div>
              <div className="restore-actions">
                <button
                  className="btn small"
                  disabled={!candidate.available || busyId === candidate.id}
                  onClick={() => void runRestore(candidate.id)}
                >
                  {busyId === candidate.id ? '還原中…' : '還原到原位置'}
                </button>
                <button
                  className="btn small soft"
                  disabled={busyId === candidate.id}
                  onClick={() => void chooseAndRestore(candidate.id)}
                >
                  還原到新位置
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {conflict ? (
        <div className="modal-backdrop" onClick={() => setConflict(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <strong>還原位置已有同名項目</strong>
                <div className="compare-subtitle">請選擇要保留兩份，或先備份現有項目再還原。</div>
              </div>
              <button className="icon-btn" onClick={() => setConflict(null)} aria-label="關閉">
                <Icon name="x" className="sm" />
              </button>
            </div>
            <div className="conflict-path" title={conflict.destination}>
              {conflict.destination}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setConflict(null)}>
                取消
              </button>
              <button className="btn" onClick={() => void resolveConflict('replace')}>
                取代並先備份
              </button>
              <button className="btn primary" onClick={() => void resolveConflict('rename')}>
                改名保留兩份
              </button>
            </div>
            <p className="empty-hint">
              改名會存成「名稱 (1)」；取代會先把現有項目移入隔離區（外接裝置則移至系統垃圾桶），失敗就中止，不會直接覆蓋。
            </p>
          </div>
        </div>
      ) : null}
    </section>
  )
}
