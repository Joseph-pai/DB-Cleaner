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
import { useI18n, type Translate } from '../i18n'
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
  onCompleted: (message: string, results?: OperationItemResult[]) => void
}

function resultLabel(t: Translate, result: OperationItemResult): string {
  if (result.status === 'success') return t('statusSuccess')
  if (result.status === 'skipped') return t('statusSkipped')
  if (result.status === 'requires-permanent') return t('resultRequiresPermanent')
  return t('statusFailed')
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
  const { t } = useI18n()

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
      ? t('newFolder')
      : request.type === 'rename'
        ? t('rename')
        : request.type === 'copy'
          ? t('dialogCopyTitle')
          : request.type === 'move'
            ? t('dialogMoveTitle')
            : t('dialogDeleteTitle')

  const finish = (batch: OperationBatchResult) => {
    const success = batch.results.filter((item) => item.status === 'success').length
    const failed = batch.results.filter((item) => item.status === 'failed').length
    const skipped = batch.results.filter((item) => item.status === 'skipped').length
    const requires = batch.results.filter((item) => item.status === 'requires-permanent')
    const summary = `${t('summarySuccess', { count: success })}${failed ? t('summaryFailed', { count: failed }) : ''}${
      skipped ? t('summarySkipped', { count: skipped }) : ''
    }`
    if (success + failed + skipped > 0) onCompleted(summary, batch.results)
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
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>

        {request.type !== 'create-folder' ? (
          <div className="operation-summary">
            <strong>{entries.length}</strong>{' '}
            {t('dialogItemsSuffix', { size: measuring ? t('dialogMeasuring') : formatBytes(totalBytes) })}
            {measureFailed ? <span className="danger-text">{t('dialogMeasureFailed')}</span> : null}
            {pendingPermanent.length > 0 ? (
              <span className="danger-text">{t('dialogPermanentWarning', { count: pendingPermanent.length })}</span>
            ) : null}
          </div>
        ) : null}

        {ignoredWarnings.length > 0 ? (
          <div className="notice error">
            {ignoredWarnings.map((warning) => (
              <div key={warning.name}>
                {t('dialogIgnoredWarning', {
                  name: warning.name,
                  files: warning.files,
                  size: formatBytes(warning.bytes)
                })}
              </div>
            ))}
          </div>
        ) : null}

        {request.type === 'create-folder' ? (
          <label className="field">
            <span>{t('dialogFolderName')}</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('dialogFolderNamePlaceholder')}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !confirmDisabled) void run(() => window.api.createFolder(cwd, name))
              }}
            />
          </label>
        ) : null}

        {request.type === 'rename' ? (
          <label className="field">
            <span>{t('dialogNewName')}</span>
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
              <span>{request.type === 'copy' ? t('dialogCopyDestination') : t('dialogMoveDestination')}</span>
              <div className="destination-row">
                <input value={destination} readOnly placeholder={t('dialogChooseDestination')} />
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    void window.api.chooseDirectory().then((path) => {
                      if (path) setDestination(path)
                    })
                  }}
                >
                  {t('dialogBrowse')}
                </button>
              </div>
            </label>
            <div className="field">
              <span>{t('dialogConflictHeading')}</span>
              <div className="radio-group">
                {([
                  ['skip', t('statusSkipped')],
                  ['rename', t('conflictRename')],
                  ['overwrite', t('conflictOverwrite')]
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
                {t('dialogOverwriteConfirm')}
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
                  <span className={`badge ${external ? 'amber' : 'blue'}`}>
                    {external ? t('external') : t('local')}
                  </span>
                  <span title={entry.path}>{entry.name}</span>
                  <small>{external ? t('systemTrash') : t('appQuarantine')}</small>
                </div>
              )
            })}
          </div>
        ) : null}

        {pendingPermanent.length > 0 ? (
          <div className="permanent-box">
            <strong>{t('dialogPermanentTitle')}</strong>
            <p>{t('dialogPermanentHint')}</p>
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
              {t('dialogPermanentConfirm')}
            </label>
          </div>
        ) : null}

        {results ? (
          <div className="operation-results">
            {results.map((result) => (
              <div key={`${result.source}-${result.status}`}>
                <span className={`badge ${result.status === 'success' ? 'green' : result.status === 'skipped' ? 'gray' : 'red'}`}>
                  {resultLabel(t, result)}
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
            {results ? t('done') : t('cancel')}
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
                ? t('processing')
                : pendingPermanent.length > 0
                  ? t('actionPermanentDelete')
                  : request.type === 'delete'
                    ? t('confirmDelete')
                    : request.type === 'copy'
                      ? t('confirmCopy')
                      : request.type === 'move'
                        ? t('confirmMove')
                        : request.type === 'rename'
                          ? t('rename')
                          : t('confirm')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
