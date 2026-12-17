import type { ReactElement, ReactNode } from 'react'
import type { CompareGroup, CompareHashKind, CompareItem } from '../../../shared/types'
import { formatBytes, formatDate } from '../../../shared/format'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface Props {
  groups: CompareGroup[]
  /** 每個 item 是否已勾選清理 */
  isItemChecked: (group: CompareGroup, item: CompareItem) => boolean
  /** 每個 item 是否禁用（如主要保留不可清理） */
  isItemDisabled?: (group: CompareGroup, item: CompareItem) => boolean
  /** 單個 item 勾選切換 */
  onToggleItem: (group: CompareGroup, item: CompareItem, checked: boolean) => void
  /** 整組勾選切換 */
  onToggleGroup: (group: CompareGroup, checked: boolean) => void
  /** 每行副本後面的附加徽章/資訊（tier、keep/clean、source/target…） */
  renderItemInfo?: (group: CompareGroup, item: CompareItem) => ReactNode
  /** 每行副本後面的操作按鈕（比對內容、設為保留…） */
  renderItemActions?: (group: CompareGroup, item: CompareItem) => ReactNode
  /** 自訂群組標題列額外內容 */
  renderGroupHeader?: (group: CompareGroup) => ReactNode
  /** 群組下方的差異展開內容（若存在則顯示展開按鈕） */
  renderDifference?: (group: CompareGroup) => ReactNode
  /** 哪些群組的差異已展開 */
  expandedGroups?: Record<string, boolean>
  /** 展開/收合差異 */
  onToggleExpand?: (groupId: string) => void
  /** 顯示分組依據徽章 */
  showHashKind?: boolean
  /** 計算上層資料夾路徑的函式；未提供時使用內建 parentPathOf */
  parentPathOf?: (path: string) => string
}

function defaultParentPathOf(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return index > 0 ? normalized.slice(0, index) : normalized
}

function hashKindLabel(kind?: CompareHashKind): TranslationKey {
  if (kind === 'sha') return 'groupBlockHashSha'
  if (kind === 'quick') return 'groupBlockHashQuick'
  return 'groupBlockHashName'
}

import type { TranslationKey } from '../../../shared/i18n'

/** 同名群組區塊列表：每個 CompareGroup 一張卡片，卡片內列出全部副本 */
export function GroupBlockList({
  groups,
  isItemChecked,
  isItemDisabled,
  onToggleItem,
  onToggleGroup,
  renderItemInfo,
  renderItemActions,
  renderGroupHeader,
  renderDifference,
  expandedGroups,
  onToggleExpand,
  showHashKind = true,
  parentPathOf
}: Props): ReactElement {
  const { t } = useI18n()
  const getParent = parentPathOf ?? defaultParentPathOf

  if (groups.length === 0) {
    return (
      <div className="empty-state">
        <Icon name="scan" />
        <strong>{t('compareNoFilterGroups')}</strong>
      </div>
    )
  }

  return (
    <div className="group-block-list">
      {groups.map((group) => {
        const checkedItems = group.items.filter((item) => isItemChecked(group, item))
        const disabledItems = group.items.filter((item) => isItemDisabled?.(group, item) ?? false)
        const enabledCount = group.items.length - disabledItems.length
        const allChecked = enabledCount > 0 && checkedItems.length === enabledCount
        const someChecked = checkedItems.length > 0 && !allChecked
        const open = expandedGroups?.[group.id] ?? false
        const hasDifference = Boolean(renderDifference && group.kind === 'folder')
        const onlyOnePath = group.items.every((item) => getParent(item.path) === getParent(group.items[0].path))
        return (
          <section className="group-block" key={group.id}>
            <header className="group-block-header">
              <input
                type="checkbox"
                className="group-block-header-check"
                checked={allChecked}
                ref={(element) => {
                  if (element) element.indeterminate = someChecked
                }}
                disabled={enabledCount === 0}
                onChange={(event) => onToggleGroup(group, event.target.checked)}
                aria-label={t(allChecked ? 'groupBlockClearAll' : 'groupBlockSelectAll')}
              />
              <Icon name={group.kind === 'folder' ? 'folder' : 'file'} />
              <strong className="group-block-name" title={group.items[0]?.name}>{group.items[0]?.name ?? ''}</strong>
              <span className="badge gray">{t('compareCopies', { count: group.items.length })}</span>
              {showHashKind ? <span className="badge gray">{t(hashKindLabel(group.hashKind))}</span> : null}
              {group.size > 0 ? <span className="badge gray">{formatBytes(group.size)}</span> : null}
              {renderGroupHeader ? renderGroupHeader(group) : null}
              <span className="toolbar-spacer" />
              {hasDifference && onToggleExpand ? (
                <button
                  className="btn small"
                  onClick={() => onToggleExpand(group.id)}
                  aria-expanded={open}
                >
                  <Icon name="chevron" className={`sm${open ? ' expanded' : ''}`} />
                  {t('groupBlockDifferences')}
                </button>
              ) : null}
            </header>
            <div className="group-block-body">
              {group.items.map((item) => {
                const checked = isItemChecked(group, item)
                const disabled = isItemDisabled?.(group, item) ?? false
                const parent = getParent(item.path)
                return (
                  <div
                    key={item.path}
                    className={`group-block-row${checked ? ' selected' : ''}${disabled ? ' disabled' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={(event) => onToggleItem(group, item, event.target.checked)}
                      aria-label={item.name}
                    />
                    <Icon name={item.isDirectory ? 'folder' : 'file'} />
                    <span className="group-block-row-name" title={item.path}>{item.name}</span>
                    {!onlyOnePath ? (
                      <span className="result-tree-parent" title={parent}>{parent}</span>
                    ) : null}
                    {renderItemInfo ? <span className="group-block-row-info">{renderItemInfo(group, item)}</span> : null}
                    <span className="group-block-row-date">{formatDate(item.mtime)}・{formatBytes(item.size)}</span>
                    {renderItemActions ? <span className="group-block-row-actions">{renderItemActions(group, item)}</span> : null}
                  </div>
                )
              })}
              {hasDifference && open && renderDifference ? (
                <div className="group-block-diff">
                  {renderDifference(group)}
                </div>
              ) : null}
            </div>
          </section>
        )
      })}
    </div>
  )
}
