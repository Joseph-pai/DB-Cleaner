import type { ReactElement, ReactNode } from 'react'
import type { ResultTreeFolder, ResultTreeLeaf } from '../../../shared/result-tree'
import { collectResultTreeLeaves } from '../../../shared/result-tree'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface Props<T> {
  root: ResultTreeFolder<T>
  /** 展開狀態；未設定時採用 defaultExpanded */
  expanded: Record<string, boolean>
  defaultExpanded?: boolean
  onToggleExpand: (key: string) => void
  isChecked: (leaf: ResultTreeLeaf<T>) => boolean
  isDisabled?: (leaf: ResultTreeLeaf<T>) => boolean
  /** 勾選資料夾時連動其下所有葉項目 */
  onToggleLeaves: (leaves: ResultTreeLeaf<T>[], checked: boolean) => void
  renderLeafInfo?: (leaf: ResultTreeLeaf<T>) => ReactNode
  renderLeafActions?: (leaf: ResultTreeLeaf<T>) => ReactNode
  /** 可選：在樹頂端顯示一個掃描根路徑的錨點列，讓使用者知道整棵樹掛在哪裡 */
  rootLabel?: string
}

/** 比對結果的通用樹狀勾選清單：資料夾連動子項目，並顯示半勾狀態 */
export function ResultTree<T>({
  root,
  expanded,
  defaultExpanded = false,
  onToggleExpand,
  isChecked,
  isDisabled,
  onToggleLeaves,
  renderLeafInfo,
  renderLeafActions,
  rootLabel
}: Props<T>): ReactElement {
  const { t } = useI18n()

  const renderLeaf = (leaf: ResultTreeLeaf<T>, depth: number): ReactElement => {
    const checked = isChecked(leaf)
    return (
      <div
        key={leaf.key}
        className={`result-tree-row leaf${checked ? ' selected' : ''}`}
        style={{ paddingLeft: 6 + depth * 16 }}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={isDisabled?.(leaf) ?? false}
          onChange={(event) => onToggleLeaves([leaf], event.target.checked)}
          aria-label={leaf.name}
        />
        {/* 與資料夾列的展開按鈕對齊 */}
        <span className="result-tree-spacer" />
        <Icon name={leaf.isDirectory ? 'folder' : 'file'} />
        <span className="result-tree-name" title={leaf.path}>{leaf.name}</span>
        {renderLeafInfo ? <span className="result-tree-info">{renderLeafInfo(leaf)}</span> : null}
        <span className="result-tree-actions">{renderLeafActions?.(leaf)}</span>
      </div>
    )
  }

  const renderFolder = (folder: ResultTreeFolder<T>, depth: number): ReactElement => {
    const leaves = collectResultTreeLeaves(folder)
    const checkedCount = leaves.filter((leaf) => isChecked(leaf)).length
    const allChecked = leaves.length > 0 && checkedCount === leaves.length
    const partial = checkedCount > 0 && !allChecked
    const open = expanded[folder.key] ?? defaultExpanded
    return (
      <div key={folder.key}>
        <div className="result-tree-row folder" style={{ paddingLeft: 6 + depth * 16 }}>
          <input
            type="checkbox"
            checked={allChecked}
            ref={(element) => {
              if (element) element.indeterminate = partial
            }}
            onChange={(event) => onToggleLeaves(leaves, event.target.checked)}
            aria-label={folder.name}
          />
          <button
            className={`tree-toggle${open ? ' expanded' : ''}`}
            onClick={() => onToggleExpand(folder.key)}
            aria-label={open ? t('compareCollapseAll') : t('compareExpandAll')}
          >
            <Icon name="chevron" className="sm" />
          </button>
          <Icon name="folder" />
          <span className="result-tree-name" title={folder.key}>{folder.name}</span>
          <span className="result-tree-info">{t('resultTreeFolderCount', { count: leaves.length })}</span>
        </div>
        {open ? (
          <div>
            {folder.folders.map((child) => renderFolder(child, depth + 1))}
            {folder.leaves.map((leaf) => renderLeaf(leaf, depth + 1))}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="result-tree">
      {rootLabel ? (
        <div className="result-tree-root" title={rootLabel}>
          <Icon name="folder" />
          <span className="result-tree-name">{rootLabel}</span>
          <span className="result-tree-info">{t('resultTreeScanRoot')}</span>
        </div>
      ) : null}
      {root.folders.map((folder) => renderFolder(folder, 0))}
      {root.leaves.map((leaf) => renderLeaf(leaf, 0))}
    </div>
  )
}
