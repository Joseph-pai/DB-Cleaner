import { useState, type ReactElement } from 'react'
import type {
  QuickFolderAnalysisResult,
  QuickFolderDifferenceAction,
  QuickFolderDifferenceReason,
  QuickFolderEntryKind
} from '../../../shared/types'
import { formatBytes, formatDate } from '../../../shared/format'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface Props {
  analysis: QuickFolderAnalysisResult
  onCancel: () => void
  onConfirm: (actions: Record<string, QuickFolderDifferenceAction>, destination: string) => Promise<void>
}

const PREVIEW_LIMIT = 30

export function QuickFolderDifferenceDialog({ analysis, onCancel, onConfirm }: Props): ReactElement {
  const { t } = useI18n()
  const rows = (analysis?.groups ?? []).flatMap((group) =>
    (group?.sources ?? []).map((source) => ({ groupId: group.id, keepPath: group.keepPath, source }))
  )
  const [actions, setActions] = useState<Record<string, QuickFolderDifferenceAction>>(() =>
    Object.fromEntries(rows.map((row) => [row.source.sourcePath, 'move' as QuickFolderDifferenceAction]))
  )
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const needsDestination = Object.values(actions).includes('move')

  const kindLabel = (kind: QuickFolderEntryKind) =>
    kind === 'file'
      ? t('typeFile')
      : kind === 'folder'
        ? t('typeFolder')
        : kind === 'symlink'
          ? t('quickDiffSymlink')
          : t('quickDiffOther')

  const reasonLabel = (reason: QuickFolderDifferenceReason) =>
    reason === 'unique'
      ? t('quickDiffUnique')
      : reason === 'content'
        ? t('quickDiffContent')
        : reason === 'type'
          ? t('quickDiffType')
          : reason === 'newer'
            ? t('quickDiffNewer')
            : reason === 'older'
              ? t('quickDiffOlder')
              : t('quickDiffUnknown')

  const reasonBadgeClass = (reason: QuickFolderDifferenceReason) =>
    reason === 'unique'
      ? 'blue'
      : reason === 'content' || reason === 'type'
        ? 'red'
        : reason === 'newer'
          ? 'green'
          : reason === 'older'
            ? 'gray'
            : 'amber'

  const confirm = async () => {
    if (needsDestination && !destination) {
      setError(t('extraMoveRequired'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await onConfirm(actions, destination)
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal-card extra-modal quick-difference-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <strong>{t('quickDifferenceTitle')}</strong>
          <button className="icon-btn" onClick={onCancel} disabled={busy} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>
        <p className="empty-hint">{t('quickDifferenceHint')}</p>
        <div className="extra-list quick-difference-list">
          {rows.map((row, index) => {
            const path = row.source.sourcePath
            const action = actions[path]
            return (
              <section className="extra-row quick-difference-row" key={path}>
                <div className="quick-difference-keep">
                  <span>{t('quickDifferenceKeep')}</span>
                  <strong title={row.keepPath}>{row.keepPath}</strong>
                </div>
                <div className="extra-head">
                  <Icon name="folder" />
                  <span className="extra-name" title={path}>{path}</span>
                  <span className="badge amber">
                    {t('quickDifferenceCount', { count: row.source.differences.length })}
                  </span>
                </div>
                <div className="extra-choices">
                  <label className={`extra-choice${action === 'move' ? ' active' : ''}`}>
                    <input
                      type="radio"
                      name={`quick-difference-${index}`}
                      checked={action === 'move'}
                      disabled={busy}
                      onChange={() => setActions((current) => ({ ...current, [path]: 'move' }))}
                    />
                    {t('quickDifferenceMove')}
                  </label>
                  <label className={`extra-choice danger${action === 'delete' ? ' active' : ''}`}>
                    <input
                      type="radio"
                      name={`quick-difference-${index}`}
                      checked={action === 'delete'}
                      disabled={busy}
                      onChange={() => setActions((current) => ({ ...current, [path]: 'delete' }))}
                    />
                    {t('quickDifferenceDelete')}
                  </label>
                </div>
                <details className="extra-details">
                  <summary>{t('quickDifferenceDetails')}</summary>
                  <div className="quick-difference-entries">
                    {row.source.differences.slice(0, PREVIEW_LIMIT).map((entry) => (
                      <div key={`${entry.relativePath}-${entry.reason}`}>
                        <span className={`badge ${reasonBadgeClass(entry.reason)}`}>
                          {reasonLabel(entry.reason)}
                        </span>
                        <span title={entry.relativePath || path}>{entry.relativePath || path}</span>
                        <small>
                          {kindLabel(entry.kind)}
                          {entry.size !== null ? `・${formatBytes(entry.size)}` : ''}
                          {entry.mtime != null ? `・${formatDate(entry.mtime)}` : ''}
                        </small>
                        {entry.message ? <small className="danger-text">{entry.message}</small> : null}
                      </div>
                    ))}
                    {row.source.differences.length > PREVIEW_LIMIT ? (
                      <small>{t('extraItemsMore', { count: row.source.differences.length })}</small>
                    ) : null}
                  </div>
                  {row.source.keepOnly.length > 0 ? (
                    <div className="quick-keep-only">
                      <strong>{t('quickDiffKeepOnly')}</strong>
                      <span>{t('quickDiffKeepOnlyHint')}</span>
                      {row.source.keepOnly.slice(0, PREVIEW_LIMIT).map((entry) => (
                        <div key={entry.relativePath}>
                          <span className="badge gray">{kindLabel(entry.kind)}</span>
                          <span title={entry.relativePath}>{entry.relativePath}</span>
                        </div>
                      ))}
                      {row.source.keepOnly.length > PREVIEW_LIMIT ? (
                        <small>{t('extraItemsMore', { count: row.source.keepOnly.length })}</small>
                      ) : null}
                    </div>
                  ) : null}
                </details>
              </section>
            )
          })}
        </div>
        <p className="empty-hint">{t('quickDifferenceFooter')}</p>
        {needsDestination ? (
          <label className="field">
            <span>{t('quickDifferenceDestination')}</span>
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
        ) : null}
        {error ? <div className="notice error">{error}</div> : null}
        <div className="modal-actions">
          <button className="btn" onClick={onCancel} disabled={busy}>{t('cancel')}</button>
          <button className="btn primary" onClick={() => void confirm()} disabled={busy}>
            {busy ? t('processing') : t('quickDifferenceContinue')}
          </button>
        </div>
      </div>
    </div>
  )
}
