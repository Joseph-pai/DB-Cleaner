import { useEffect, useState, type ReactElement } from 'react'
import type { DeviceInfo, FileEntry } from '../../../shared/types'
import { compareSelectionState, deviceSelectionState, type CompareSelection, type CompareSelectionEntry } from '../../../shared/compare-tree'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface TreeNodeProps {
  path: string
  name: string
  isDirectory: boolean
  selection: CompareSelection
  includeHidden: boolean
  disabled: boolean
  /** 所有頂層裝置路徑，用於判斷裝置勾選互不連動 */
  devicePaths: string[]
  /** 是否為頂層裝置節點 */
  isDeviceNode?: boolean
  onToggle: (node: CompareSelectionEntry) => void
}

function TreeNode({
  path,
  name,
  isDirectory,
  selection,
  includeHidden,
  disabled,
  devicePaths,
  isDeviceNode = false,
  onToggle
}: TreeNodeProps): ReactElement {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FileEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const { t } = useI18n()
  const state = isDeviceNode
    ? deviceSelectionState(selection, path, devicePaths)
    : compareSelectionState(selection, path)

  // 隱藏檔設定改變後，已載入的子項目需要重新取得
  useEffect(() => {
    setChildren(null)
  }, [includeHidden])

  const toggle = async () => {
    if (expanded) {
      setExpanded(false)
      return
    }
    setExpanded(true)
    if (children) return
    setLoading(true)
    try {
      const result = await window.api.readDir(path, includeHidden)
      setChildren(includeHidden ? result.entries : result.entries.filter((entry) => !entry.name.startsWith('.')))
    } catch {
      setChildren([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <div className={`tree-row${expanded ? ' expanded' : ''}`}>
        <button className="tree-toggle" onClick={() => void toggle()} aria-label={expanded ? t('collapse') : t('expand')}>
          <Icon name="chevron" className="sm" />
        </button>
        <input
          type="checkbox"
          className="tree-check"
          checked={state === 'full'}
          ref={(element) => {
            if (element) element.indeterminate = state === 'partial'
          }}
          disabled={disabled}
          onChange={() => onToggle({ path, isDirectory })}
          aria-label={t('selectItem', { name })}
        />
        <button className="tree-label" onClick={() => void toggle()} title={path}>
          <Icon name={isDirectory ? 'folder' : 'file'} />
          <span>{name}</span>
        </button>
      </div>
      {expanded ? (
        <div className="tree-children">
          {loading ? <div className="tree-loading">{t('loading')}</div> : null}
          {!loading && children && children.length === 0 ? <div className="tree-empty">{t('treeNoItems')}</div> : null}
          {(children ?? []).map((child) => (
            <TreeNode
              key={child.path}
              path={child.path}
              name={child.name}
              isDirectory={child.isDirectory}
              selection={selection}
              includeHidden={includeHidden}
              disabled={disabled}
              devicePaths={devicePaths}
              onToggle={onToggle}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function CompareTree({
  title,
  devices,
  selection,
  includeHidden,
  disabled,
  onToggle,
  onClear,
  onAddCurrent
}: {
  title: string
  devices: DeviceInfo[]
  selection: CompareSelection
  includeHidden: boolean
  disabled: boolean
  onToggle: (node: CompareSelectionEntry) => void
  onClear: () => void
  onAddCurrent?: () => void
}): ReactElement {
  const { t } = useI18n()
  const devicePaths = devices.map((device) => device.path)
  return (
    <div className="tree-pane">
      <div className="tree-pane-head">
        <strong>{title}</strong>
        <span className="badge gray">{selection.includes.length}</span>
        <span className="toolbar-spacer" />
        {onAddCurrent ? (
          <button className="btn small ghost" disabled={disabled} onClick={onAddCurrent}>
            {t('currentFolder')}
          </button>
        ) : null}
        <button className="btn small ghost" disabled={disabled || selection.includes.length === 0} onClick={onClear}>
          {t('clear')}
        </button>
      </div>
      <div className="tree-pane-body">
        {devices.map((device) => (
          <TreeNode
            key={device.path}
            path={device.path}
            name={device.name}
            isDirectory
            selection={selection}
            includeHidden={includeHidden}
            disabled={disabled}
            devicePaths={devicePaths}
            isDeviceNode
            onToggle={onToggle}
          />
        ))}
      </div>
    </div>
  )
}
