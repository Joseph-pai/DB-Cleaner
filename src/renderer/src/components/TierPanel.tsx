import { useState, type ReactElement } from 'react'
import {
  MAX_PARENT_DEPTH,
  SAFETY_TIERS,
  conditionsFor,
  contentModeFor,
  type ConditionKey,
  type SafetyConfig,
  type SafetyTier
} from '../../../shared/safety'
import type { TranslationKey } from '../../../shared/i18n'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const tierNames: Record<SafetyTier, TranslationKey> = {
  1: 'safetyTier1',
  2: 'safetyTier2',
  3: 'safetyTier3'
}

const tierHints: Record<SafetyTier, TranslationKey> = {
  1: 'safetyTier1Hint',
  2: 'safetyTier2Hint',
  3: 'safetyTier3Hint'
}

const modeKeys: Record<'none' | 'quick' | 'full', TranslationKey> = {
  none: 'safetyModeNone',
  quick: 'safetyModeQuick',
  full: 'safetyModeFull'
}

const tierBadges: Record<SafetyTier, string> = { 1: 'green', 2: 'blue', 3: 'amber' }

export const TIER_BADGE_CLASS = tierBadges

export function tierNameKey(tier: SafetyTier): TranslationKey {
  return tierNames[tier]
}

interface TierPanelProps {
  config: SafetyConfig
  /** 依使用者選擇的範圍自動減少條件：只選檔案就只顯示檔案三組 */
  targets: { file: boolean; folder: boolean }
  disabled?: boolean
  onChange: (next: SafetyConfig) => void
}

/** 安全分三組的條件面板：每組可展開逐項勾選 */
export function TierPanel({ config, targets, disabled = false, onChange }: TierPanelProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const visible = (['file', 'folder'] as const).filter((target) => targets[target])
  const mode = contentModeFor(config, targets)
  const parentDepth = config.parentDepth ?? 1

  const update = (
    target: 'file' | 'folder',
    index: number,
    patch: { enabled?: boolean; conditions?: ConditionKey[] }
  ) => {
    const rules = config[target].map((rule, position) => (position === index ? { ...rule, ...patch } : rule))
    onChange({ ...config, [target]: rules })
  }

  const toggleCondition = (target: 'file' | 'folder', index: number, key: ConditionKey) => {
    const rule = config[target][index]
    const conditions = rule.conditions.includes(key)
      ? rule.conditions.filter((item) => item !== key)
      : [...rule.conditions, key]
    update(target, index, { conditions })
  }

  return (
    <div className="tier-panel">
      <div className="tier-panel-head">
        <strong>{t('safetyTitle')}</strong>
        <label className="tier-depth" title={t('safetyParentDepthHint')}>
          {t('safetyParentDepth')}
          <select
            className="compact-select"
            value={parentDepth}
            disabled={disabled}
            onChange={(event) => onChange({ ...config, parentDepth: Number(event.target.value) })}
          >
            <option value={0}>{t('safetyParentDepthNone')}</option>
            {Array.from({ length: MAX_PARENT_DEPTH }, (_, index) => index + 1).map((level) => (
              <option value={level} key={level}>{t('safetyParentDepthLevel', { count: level })}</option>
            ))}
          </select>
        </label>
        <span className="badge gray">{t('safetyModeLabel', { mode: t(modeKeys[mode]) })}</span>
      </div>
      {visible.length === 0 ? <span className="empty-hint">{t('compareSelectSourcesFirst')}</span> : null}
      {visible.map((target) => (
        <div className="tier-group" key={target}>
          <div className="tier-group-title">
            {target === 'file' ? t('safetyFileGroup') : t('safetyFolderGroup')}
          </div>
          {SAFETY_TIERS.map((tier, index) => {
            const rule = config[target][index]
            const key = `${target}-${tier}`
            const expanded = open[key] ?? false
            return (
              <div className={`tier-row tier-${tier}`} key={key}>
                <div className="tier-row-head">
                  <label className="tier-enable">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      disabled={disabled || tier !== 3}
                      title={tier === 3 ? t('safetyTier3Hint') : t(tierHints[tier])}
                      onChange={(event) => update(target, index, { enabled: event.target.checked })}
                    />
                    <span className={`badge ${tierBadges[tier]}`}>{t(tierNames[tier])}</span>
                  </label>
                  <span className="empty-hint">{t(tierHints[tier])}</span>
                  <span className="toolbar-spacer" />
                  <button
                    className={`btn small${expanded ? ' active' : ''}`}
                    onClick={() => setOpen((current) => ({ ...current, [key]: !expanded }))}
                  >
                    <Icon name="chevron" className="sm" />
                    {`${t('safetyConditions')}（${rule.conditions.length}）`}
                  </button>
                </div>
                {expanded ? (
                  <div className="tier-conditions">
                    {conditionsFor(target).map((condition) => {
                      const isParent =
                        condition.key === 'parentExact' || condition.key === 'parentPartial'
                      return (
                        <label
                          key={condition.key}
                          className={`tier-condition role-${condition.role}`}
                          title={isParent && parentDepth === 0 ? t('safetyParentDepthHint') : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={rule.conditions.includes(condition.key)}
                            disabled={disabled || (isParent && parentDepth === 0)}
                            onChange={() => toggleCondition(target, index, condition.key)}
                          />
                          {t(condition.labelKey)}
                        </label>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

interface TierConfirmProps {
  /** 第三組待處理項目數 */
  count: number
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}

/** 第三組項目的額外確認彈窗 */
export function TierConfirmDialog({ count, busy = false, onCancel, onConfirm }: TierConfirmProps): ReactElement {
  const { t } = useI18n()
  return (
    <div className="result-modal-backdrop">
      <div className="result-modal tier-confirm" role="dialog" aria-modal="true">
        <div className="result-modal-head">
          <Icon name="alert" />
          <strong>{t('safetyTier3ConfirmTitle')}</strong>
        </div>
        <div className="result-modal-body">
          <p className="tier-confirm-body">{t('safetyTier3ConfirmBody', { count })}</p>
        </div>
        <div className="tier-confirm-actions">
          <button className="btn" onClick={onCancel} disabled={busy}>{t('cancel')}</button>
          <button className="btn danger" onClick={onConfirm} disabled={busy}>
            {busy ? t('safetyShaUpgrading') : t('safetyTier3ConfirmAction')}
          </button>
        </div>
      </div>
    </div>
  )
}
