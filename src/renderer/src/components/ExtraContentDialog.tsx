import { useState, type ReactElement } from 'react'
import type { CompareItem } from '../../../shared/types'
import { formatBytes } from '../../../shared/format'
import type { ExtraContentAction } from '../../../shared/cleanup-plan'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface Props {
  folders: CompareItem[]
  onCancel: () => void
  onConfirm: (actions: Record<string, ExtraContentAction>, destination: string) => Promise<void>
}

const PREVIEW_LIMIT = 20

/** 刪除含額外內容的資料夾前，讓使用者選擇保留／刪除／搬移 */
export function ExtraContentDialog({ folders, onCancel, onConfirm }: Props): ReactElement {
  const { t } = useI18n()
  const [actions, setActions] = useState<Record<string, ExtraContentAction>>(() =>
    Object.fromEntries(folders.map((folder) => [folder.path, 'keep' as ExtraContentAction]))
  )
  const [destination, setDestination] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const needsDestination = Object.values(actions).includes('move')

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
      <div className="modal-card extra-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <strong>{t('extraDialogTitle')}</strong>
          <button className="icon-btn" onClick={onCancel} disabled={busy} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>
        <p className="empty-hint">{t('extraDialogHint')}</p>
        <div className="extra-list">
          {folders.map((folder) => {
            const ignoredItems = folder.ignoredItems ?? []
            return (
              <div className="extra-row" key={folder.path}>
                <div className="extra-head">
                  <Icon name="folder" />
                  <span className="extra-name" title={folder.path}>
                    {folder.path}
                  </span>
                  <span className="badge amber">
                    {t('extraStats', {
                      files: folder.ignoredFiles ?? 0,
                      size: formatBytes(folder.ignoredBytes ?? 0)
                    })}
                  </span>
                </div>
                <div className="extra-choices">
                  {(['keep', 'delete', 'move'] as const).map((action) => (
                    <label
                      className={`extra-choice${actions[folder.path] === action ? ' active' : ''}`}
                      key={action}
                    >
                      <input
                        type="radio"
                        name={`extra-${folder.path}`}
                        checked={actions[folder.path] === action}
                        disabled={busy}
                        onChange={() =>
                          setActions((current) => ({ ...current, [folder.path]: action }))
                        }
                      />
                      {t(action === 'keep' ? 'extraKeep' : action === 'delete' ? 'extraDelete' : 'extraMove')}
                    </label>
                  ))}
                </div>
                {ignoredItems.length > 0 ? (
                  <details className="extra-details">
                    <summary>{t('extraItemsPreview')}</summary>
                    {ignoredItems.slice(0, PREVIEW_LIMIT).map((entry) => (
                      <div key={entry.path}>
                        <span title={entry.path}>{entry.path}</span>
                        {entry.isDirectory ? <span className="badge gray">{t('typeFolder')}</span> : null}
                      </div>
                    ))}
                    {ignoredItems.length > PREVIEW_LIMIT ? (
                      <small>{t('extraItemsMore', { count: ignoredItems.length })}</small>
                    ) : null}
                  </details>
                ) : null}
              </div>
            )
          })}
        </div>
        <p className="empty-hint">{t('extraKeepHint')}</p>
        {needsDestination ? (
          <label className="field">
            <span>{t('extraDestination')}</span>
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
          <button className="btn" onClick={onCancel} disabled={busy}>
            {t('cancel')}
          </button>
          <button className="btn primary" onClick={() => void confirm()} disabled={busy}>
            {t('confirm')}
          </button>
        </div>
      </div>
    </div>
  )
}
