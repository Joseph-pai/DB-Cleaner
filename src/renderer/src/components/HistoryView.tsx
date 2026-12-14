import { Fragment, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import type { OperationLogEntry, RestoreCandidate, RestoreConflict } from '../../../shared/types'
import { ACTION_LABEL_KEYS, STATUS_LABEL_KEYS, translateReason } from '../../../shared/i18n'
import { formatBytes, formatDate, humanPathName } from '../../../shared/format'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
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
  const language = useAppStore((state) => state.settings.language)
  const { t } = useI18n()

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
      setMessage(destination ? t('historyRestoredTo', { path: destination }) : t('historyRestoreDone'))
      await load()
      await useAppStore.getState().reloadDir()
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
      if (path) setMessage(t('historyExported', { path }))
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
          <div className="eyebrow">{t('historyEyebrow')}</div>
          <h1 className="view-title">{t('historyTitle')}</h1>
          <div className="breadcrumb">{t('historySubtitle', { days: retentionDays })}</div>
        </div>
        <div className="head-actions">
          <button className="btn" onClick={() => void exportCsv()} disabled={logs.length === 0}>
            <Icon name="download" className="sm" />
            {t('exportCsv')}
          </button>
          <button className="btn" onClick={() => void openTrash()}>
            <Icon name="trash" className="sm" />
            {t('openSystemTrash')}
          </button>
          <button className="btn" onClick={() => void load()} disabled={loading}>
            <Icon name="refresh" className="sm" />
            {t('refresh')}
          </button>
        </div>
      </div>

      <div className="history-tabs">
        <div className="view-switch">
          <button className={tab === 'logs' ? 'active' : ''} onClick={() => setTab('logs')}>
            {t('historyLogsTab', { count: logs.length })}
          </button>
          <button className={tab === 'restore' ? 'active' : ''} onClick={() => setTab('restore')}>
            {t('historyRestoreTab', { count: restorableCount })}
          </button>
        </div>
      </div>

      {message ? <div className="notice">{message}</div> : null}
      {error ? <div className="notice error">{error}</div> : null}

      {loading ? (
        <div className="empty-state">
          <Icon name="refresh" />
          <strong>{t('historyLoading')}</strong>
        </div>
      ) : tab === 'logs' ? (
        logs.length === 0 ? (
          <div className="empty-state">
            <Icon name="trash" />
            <strong>{t('historyEmptyTitle')}</strong>
            <span>{t('historyEmptyHint')}</span>
          </div>
        ) : (
          <div className="file-container">
            <table className="file-table history-table">
              <thead>
                <tr>
                  <th>{t('columnTime')}</th>
                  <th>{t('actionColumn')}</th>
                  <th>{t('columnSource')}</th>
                  <th>{t('sortSize')}</th>
                  <th>{t('columnStatus')}</th>
                  <th>{t('columnActions')}</th>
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
                                {open ? t('historyCollapseBatch') : t('historyBatchCount', { count: batch.length })}
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td>{t(ACTION_LABEL_KEYS[entry.action])}</td>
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
                            {t(STATUS_LABEL_KEYS[entry.status])}
                          </span>
                        </td>
                        <td>
                          {entry.action === 'quarantine' && entry.status === 'success' ? (
                            Date.now() - entry.timestamp > retentionDays * DAY_MS ? (
                              <span className="badge gray">{t('historyExpired')}</span>
                            ) : (
                              <button
                                className="btn small"
                                disabled={busyId === entry.id}
                                onClick={() => void runRestore(entry.id)}
                              >
                                {busyId === entry.id ? t('historyRestoring') : t('restore')}
                              </button>
                            )
                          ) : null}
                          {entry.action === 'trash' ? (
                            <button className="btn small" onClick={() => void openTrash(entry.devicePath)}>
                              {t('trash')}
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
                                  <span className="badge gray">{t(ACTION_LABEL_KEYS[sibling.action])}</span>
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
                                    {t(STATUS_LABEL_KEYS[sibling.status])}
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
          <strong>{t('historyRestoreEmptyTitle')}</strong>
          <span>{t('historyRestoreEmptyHint')}</span>
        </div>
      ) : (
        <div className="restore-list">
          {candidates.map((candidate) => (
            <article className={`restore-card${candidate.available ? '' : ' unavailable'}`} key={candidate.id}>
              <span className={`badge ${candidate.action === 'quarantine' ? 'blue' : 'amber'}`}>
                {candidate.action === 'quarantine' ? t('quarantineLabel') : t('move')}
              </span>
              <div className="restore-main">
                <strong title={candidate.source}>{humanPathName(candidate.source)}</strong>
                <small title={candidate.source}>{candidate.source}</small>
                {candidate.available ? (
                  <small>{t('historyRestorable')}</small>
                ) : (
                  <div className="restore-reasons">
                    {candidate.reasons
                      .map((reason) => translateReason(language, reason))
                      .join(t('reasonsSeparator'))}
                  </div>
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
                  {busyId === candidate.id ? t('historyRestoring') : t('historyRestoreToOriginal')}
                </button>
                <button
                  className="btn small soft"
                  disabled={busyId === candidate.id}
                  onClick={() => void chooseAndRestore(candidate.id)}
                >
                  {t('historyRestoreToNew')}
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
                <strong>{t('historyConflictTitle')}</strong>
                <div className="compare-subtitle">{t('historyConflictHint')}</div>
              </div>
              <button className="icon-btn" onClick={() => setConflict(null)} aria-label={t('close')}>
                <Icon name="x" className="sm" />
              </button>
            </div>
            <div className="conflict-path" title={conflict.destination}>
              {conflict.destination}
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setConflict(null)}>
                {t('cancel')}
              </button>
              <button className="btn" onClick={() => void resolveConflict('replace')}>
                {t('historyConflictReplace')}
              </button>
              <button className="btn primary" onClick={() => void resolveConflict('rename')}>
                {t('historyConflictRename')}
              </button>
            </div>
            <p className="empty-hint">{t('historyConflictDetail')}</p>
          </div>
        </div>
      ) : null}
    </section>
  )
}
