import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { OperationLogEntry } from '../../../shared/types'
import { formatBytes, formatDate } from '../../../shared/format'
import { Icon } from './Icon'

const actionLabels: Record<OperationLogEntry['action'], string> = {
  'create-folder': '新增資料夾',
  rename: '重新命名',
  copy: '複製',
  move: '移動',
  quarantine: '移至隔離區',
  trash: '移至垃圾桶',
  'permanent-delete': '永久刪除',
  restore: '還原'
}

const statusLabels: Record<OperationLogEntry['status'], string> = {
  success: '成功',
  failed: '失敗',
  skipped: '略過',
  restored: '已還原'
}

export function HistoryView(): ReactElement {
  const [logs, setLogs] = useState<OperationLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [retentionDays, setRetentionDays] = useState(30)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [entries, settings] = await Promise.all([
        window.api.listOperationLogs(),
        window.api.getSettings()
      ])
      setLogs(entries)
      setRetentionDays(settings.quarantineRetentionDays)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const restore = async (entry: OperationLogEntry) => {
    setBusyId(entry.id)
    setMessage('')
    setError('')
    try {
      const result = await window.api.restoreOperation(entry.id)
      setMessage(result.results[0]?.destination ? `已還原到：${result.results[0].destination}` : '還原完成')
      await load()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusyId('')
    }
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

  return (
    <section className="view">
      <div className="view-head">
        <div>
          <div className="eyebrow">安全紀錄</div>
          <h1 className="view-title">清理紀錄與還原</h1>
          <div className="breadcrumb">
            本機刪除項目可從 App 隔離區完整還原；外接項目請由系統垃圾桶手動還原。
            隔離區保留 {retentionDays} 天，到期自動清除。
          </div>
        </div>
        <div className="head-actions">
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

      {message ? <div className="notice">{message}</div> : null}
      {error ? <div className="notice error">{error}</div> : null}

      {loading ? (
        <div className="empty-state">
          <Icon name="refresh" />
          <strong>正在讀取紀錄…</strong>
        </div>
      ) : logs.length === 0 ? (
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
              {logs.map((entry) => (
                <tr key={entry.id} className="file-row">
                  <td>{formatDate(entry.timestamp)}</td>
                  <td>{actionLabels[entry.action]}</td>
                  <td>
                    <div className="history-path" title={entry.destination ? `${entry.source}\n→ ${entry.destination}` : entry.source}>
                      {entry.source}
                      {entry.destination && entry.action !== 'quarantine' ? <small>→ {entry.destination}</small> : null}
                    </div>
                  </td>
                  <td>{formatBytes(entry.size)}</td>
                  <td>
                    <span
                      className={`badge ${entry.status === 'success' || entry.status === 'restored' ? 'green' : entry.status === 'skipped' ? 'gray' : 'red'}`}
                    >
                      {statusLabels[entry.status]}
                    </span>
                  </td>
                  <td>
                    {entry.action === 'quarantine' && entry.status === 'success' ? (
                      Date.now() - entry.timestamp > retentionDays * 24 * 60 * 60 * 1000 ? (
                        <span className="badge gray">已到期清除</span>
                      ) : (
                        <button className="btn small" disabled={busyId === entry.id} onClick={() => void restore(entry)}>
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
