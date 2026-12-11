import { useState, type ReactElement } from 'react'
import type { DeviceInfo, FileEntry } from '../../../shared/types'
import { compareSelectionState, type CompareSelectionEntry } from '../../../shared/compare-tree'
import { Icon } from './Icon'

interface TreeNodeProps {
  path: string
  name: string
  isDirectory: boolean
  selection: CompareSelectionEntry[]
  disabled: boolean
  onToggle: (node: CompareSelectionEntry) => void
}

function TreeNode({ path, name, isDirectory, selection, disabled, onToggle }: TreeNodeProps): ReactElement {
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FileEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const state = compareSelectionState(selection, path)

  const toggle = async () => {
    if (expanded) {
      setExpanded(false)
      return
    }
    setExpanded(true)
    if (children) return
    setLoading(true)
    try {
      const result = await window.api.readDir(path, false)
      setChildren(result.entries.filter((entry) => !entry.name.startsWith('.')))
    } catch {
      setChildren([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <div className={`tree-row${expanded ? ' expanded' : ''}`}>
        <button className="tree-toggle" onClick={() => void toggle()} aria-label={expanded ? '收合' : '展開'}>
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
          aria-label={`選取 ${name}`}
        />
        <button className="tree-label" onClick={() => void toggle()} title={path}>
          <Icon name={isDirectory ? 'folder' : 'file'} />
          <span>{name}</span>
        </button>
      </div>
      {expanded ? (
        <div className="tree-children">
          {loading ? <div className="tree-loading">載入中…</div> : null}
          {!loading && children && children.length === 0 ? <div className="tree-empty">沒有項目</div> : null}
          {(children ?? []).map((child) => (
            <TreeNode
              key={child.path}
              path={child.path}
              name={child.name}
              isDirectory={child.isDirectory}
              selection={selection}
              disabled={disabled}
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
  disabled,
  onToggle,
  onClear,
  onAddCurrent
}: {
  title: string
  devices: DeviceInfo[]
  selection: CompareSelectionEntry[]
  disabled: boolean
  onToggle: (node: CompareSelectionEntry) => void
  onClear: () => void
  onAddCurrent?: () => void
}): ReactElement {
  return (
    <div className="tree-pane">
      <div className="tree-pane-head">
        <strong>{title}</strong>
        <span className="badge gray">{selection.length}</span>
        <span className="toolbar-spacer" />
        {onAddCurrent ? (
          <button className="btn small ghost" disabled={disabled} onClick={onAddCurrent}>
            目前資料夾
          </button>
        ) : null}
        <button className="btn small ghost" disabled={disabled || selection.length === 0} onClick={onClear}>
          清除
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
            disabled={disabled}
            onToggle={onToggle}
          />
        ))}
      </div>
    </div>
  )
}
