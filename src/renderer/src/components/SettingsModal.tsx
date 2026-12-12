import { useState, type ReactElement } from 'react'
import type { AppSettings } from '../../../shared/settings'
import { LOCALES, LOCALE_LABELS, type Locale } from '../../../shared/i18n'
import { useAppStore } from '../store'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

export function SettingsModal({
  onClose,
  onResetLayout
}: {
  onClose: () => void
  onResetLayout: () => void
}): ReactElement {
  const { t } = useI18n()
  const settings = useAppStore((state) => state.settings)
  const saveSettings = useAppStore((state) => state.saveSettings)
  const [draft, setDraft] = useState<AppSettings>(settings)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    setError('')
    setMessage('')
    try {
      setDraft(await saveSettings(draft))
      setMessage(t('settingsSaved'))
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const changeLanguage = (language: Locale) => {
    setDraft((current) => ({ ...current, language }))
    void saveSettings({ language }).catch((cause: Error) => setError(cause.message))
  }

  const addProtectedFolder = async () => {
    const directory = await window.api.chooseDirectory()
    if (!directory) return
    setDraft((current) =>
      current.protectedPaths.includes(directory)
        ? current
        : { ...current, protectedPaths: [...current.protectedPaths, directory] }
    )
  }

  const removeProtected = (path: string) => {
    setDraft((current) => ({ ...current, protectedPaths: current.protectedPaths.filter((item) => item !== path) }))
  }

  /** 恢復系統保護：移除該路徑的豁免 */
  const restoreSystemProtection = (path: string) => {
    setDraft((current) => ({
      ...current,
      systemProtectionExempt: current.systemProtectionExempt.filter((item) => item !== path)
    }))
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card settings-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div>
            <strong>{t('settingsTitle')}</strong>
            <div className="compare-subtitle">{t('settingsSubtitle')}</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>

        {message ? <div className="notice">{message}</div> : null}
        {error ? <div className="notice error">{error}</div> : null}

        <div className="settings-row">
          <div>
            <strong>{t('language')}</strong>
            <small>{t('languageHelp')}</small>
          </div>
          <select
            className="compact-select"
            value={draft.language}
            onChange={(event) => changeLanguage(event.target.value as Locale)}
          >
            {LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {LOCALE_LABELS[locale]}
              </option>
            ))}
          </select>
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('quarantineRetention')}</strong>
            <small>{t('quarantineRetentionHelp')}</small>
          </div>
          <div className="settings-inline">
            <input
              type="number"
              min={1}
              max={365}
              value={draft.quarantineRetentionDays}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  quarantineRetentionDays: Number(event.target.value) || 0
                }))
              }
            />
            <span>{t('days')}</span>
          </div>
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('exclusionToggle')}</strong>
            <small>{t('exclusionToggleHelp')}</small>
          </div>
          <input
            type="checkbox"
            className="settings-switch"
            checked={draft.useDefaultExclusions}
            onChange={(event) => setDraft((current) => ({ ...current, useDefaultExclusions: event.target.checked }))}
          />
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('settingsProtectedTitle')}</strong>
            <small>{t('settingsProtectedHelp')}</small>
          </div>
          <button className="btn small" onClick={() => void addProtectedFolder()}>
            {t('settingsProtectedAdd')}
          </button>
        </div>
        <div className="protected-list">
          {draft.protectedPaths.length === 0 ? (
            <small className="empty-hint">{t('settingsProtectedEmpty')}</small>
          ) : (
            draft.protectedPaths.map((path) => (
              <div className="protected-item" key={path}>
                <span title={path}>{path}</span>
                <button className="btn small" onClick={() => removeProtected(path)}>
                  {t('settingsProtectedRemove')}
                </button>
              </div>
            ))
          )}
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('settingsSystemProtectedTitle')}</strong>
            <small>{t('settingsSystemProtectedHelp')}</small>
          </div>
        </div>
        <div className="protected-list">
          {draft.systemProtectionExempt.length === 0 ? (
            <small className="empty-hint">{t('settingsSystemProtectedEmpty')}</small>
          ) : (
            draft.systemProtectionExempt.map((path) => (
              <div className="protected-item" key={path}>
                <span title={path}>{path}</span>
                <button className="btn small" onClick={() => restoreSystemProtection(path)}>
                  {t('settingsSystemProtectedRestore')}
                </button>
              </div>
            ))
          )}
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('autoplayAudio')}</strong>
            <small>{t('autoplayAudioHelp')}</small>
          </div>
          <input
            type="checkbox"
            className="settings-switch"
            checked={draft.autoplayAudio}
            onChange={(event) => setDraft((current) => ({ ...current, autoplayAudio: event.target.checked }))}
          />
        </div>

        <div className="settings-row">
          <div>
            <strong>{t('resetLayout')}</strong>
            <small>{t('resetLayoutHelp')}</small>
          </div>
          <button className="btn small" onClick={onResetLayout}>
            {t('resetLayoutAction')}
          </button>
        </div>

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            {t('close')}
          </button>
          <button className="btn primary" disabled={saving} onClick={() => void save()}>
            {t('saveSettings')}
          </button>
        </div>
      </div>
    </div>
  )
}
