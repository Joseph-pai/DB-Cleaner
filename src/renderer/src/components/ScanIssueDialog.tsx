import type { ReactElement } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

export interface ScanIssue {
  type: 'protection' | 'permission'
  paths: string[]
}

interface Props {
  issue: ScanIssue
  busy: boolean
  onResolve: () => void
  onCancel: () => void
}

const PREVIEW_LIMIT = 8

/** 掃描受限提示：保護清單可一鍵解除，權限不足則引導至系統設定授權。 */
export function ScanIssueDialog({ issue, busy, onResolve, onCancel }: Props): ReactElement {
  const { t } = useI18n()
  const isProtection = issue.type === 'protection'
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="modal-card scan-issue-modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <Icon name="scan" />
          <strong>{isProtection ? t('scanIssueProtectionTitle') : t('scanIssuePermissionTitle')}</strong>
          <button className="icon-btn" onClick={onCancel} disabled={busy} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>
        <p className="empty-hint">{isProtection ? t('scanIssueProtectionHint') : t('scanIssuePermissionHint')}</p>
        <div className="scan-issue-paths">
          {issue.paths.slice(0, PREVIEW_LIMIT).map((path) => (
            <code key={path} title={path}>{path}</code>
          ))}
          {issue.paths.length > PREVIEW_LIMIT ? (
            <small>{t('scanIssueMore', { count: issue.paths.length - PREVIEW_LIMIT })}</small>
          ) : null}
        </div>
        <div className="modal-actions">
          <button className="btn" onClick={onCancel} disabled={busy}>{t('cancel')}</button>
          <button className="btn primary" onClick={onResolve} disabled={busy}>
            {busy ? t('processing') : isProtection ? t('scanIssueUnprotect') : t('scanIssueOpenSettings')}
          </button>
        </div>
      </div>
    </div>
  )
}
