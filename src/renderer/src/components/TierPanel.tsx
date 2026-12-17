import { type ReactElement } from 'react'
import {
  MAX_PARENT_DEPTH,
  SAFETY_TIERS,
  conditionsFor,
  contentModeForTier,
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

export const TIER_BADGE_CLASS: Record<SafetyTier, string> = { 1: 'green', 2: 'blue', 3: 'amber' }

export function tierNameKey(tier: SafetyTier): TranslationKey {
  return tierNames[tier]
}

interface TierPanelProps {
  config: SafetyConfig
  disabled?: boolean
  onChange: (next: SafetyConfig) => void
}

/**
 * 條件一（檔案／資料夾擇一）＋ 條件二（三組擇一）＋ 該組條件勾選區。
 * 選擇與條件全部保存在 SafetyConfig，下次打開自動恢復最後一次的勾選。
 */
export function TierPanel({ config, disabled = false, onChange }: TierPanelProps): ReactElement {
  const { t } = useI18n()
  const target = config.lastTarget ?? 'file'
  const tier = config.lastTier ?? 1
  const rule = config[target][tier - 1]
  const mode = contentModeForTier(config, target, tier)
  const parentDepth = config.parentDepth ?? 1

  const setTarget = (next: 'file' | 'folder') => {
    if (next === target) return
    onChange({ ...config, lastTarget: next })
  }

  const setTier = (next: SafetyTier) => {
    if (next === tier) return
    // 選中的組立即啟用（第三組預設關閉，選它就打開）
    const rules = config[target].map((item, index) => (index === next - 1 ? { ...item, enabled: true } : item))
    onChange({ ...config, lastTier: next, [target]: rules })
  }

  const toggleCondition = (key: ConditionKey) => {
    const conditions = rule.conditions.includes(key)
      ? rule.conditions.filter((item) => item !== key)
      : [...rule.conditions, key]
    const rules = config[target].map((item, index) => (index === tier - 1 ? { ...item, conditions } : item))
    onChange({ ...config, [target]: rules })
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

      <div className="tier-selector-row" role="radiogroup" aria-label={t('safetyTargetLabel')}>
        <span className="tier-selector-label">{t('safetyTargetLabel')}</span>
        <label>
          <input
            type="radio"
            name="tier-target"
            checked={target === 'file'}
            disabled={disabled}
            onChange={() => setTarget('file')}
          />
          {t('safetyTargetFiles')}
        </label>
        <label>
          <input
            type="radio"
            name="tier-target"
            checked={target === 'folder'}
            disabled={disabled}
            onChange={() => setTarget('folder')}
          />
          {t('safetyTargetFolders')}
        </label>
      </div>

      <div className="tier-selector-row" role="radiogroup" aria-label={t('safetyTierLabel')}>
        <span className="tier-selector-label">{t('safetyTierLabel')}</span>
        {SAFETY_TIERS.map((item) => (
          <label key={item} className="tier-mode" title={t(tierHints[item])}>
            <input
              type="radio"
              name="tier-mode"
              checked={tier === item}
              disabled={disabled}
              onChange={() => setTier(item)}
            />
            <span className={`badge ${TIER_BADGE_CLASS[item]}`}>{t(tierNames[item])}</span>
          </label>
        ))}
      </div>

      <div className="tier-group">
        <div className="tier-group-title">
          {target === 'file' ? t('safetyFileGroup') : t('safetyFolderGroup')}
          <span className="empty-hint">{t(tierHints[tier])}</span>
        </div>
        <div className="tier-conditions">
          {conditionsFor(target).map((condition) => {
            const isParent = condition.key === 'parentExact' || condition.key === 'parentPartial'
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
                  onChange={() => toggleCondition(condition.key)}
                />
                {t(condition.labelKey)}
              </label>
            )
          })}
        </div>
      </div>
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
