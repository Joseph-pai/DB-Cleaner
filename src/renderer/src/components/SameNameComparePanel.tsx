import { useMemo, useState, type ReactElement } from 'react'
import type {
  FileEntry,
  OperationGuard,
  SameNameCompareResult,
  SameNameNode,
  SameNameStatus
} from '../../../shared/types'
import type { TranslationKey } from '../../../shared/i18n'
import { fileExtension, formatBytes, formatDate } from '../../../shared/format'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const STATUS_KEYS: Record<SameNameStatus, TranslationKey> = {
  identical: 'sameNameStatusIdentical',
  older: 'sameNameStatusOlder',
  newer: 'sameNameStatusNewer',
  different: 'sameNameStatusDifferent',
  onlyTarget: 'sameNameStatusOnlyTarget',
  protected: 'sameNameStatusProtected',
  unreadable: 'sameNameStatusUnreadable'
}

const STATUS_BADGES: Record<SameNameStatus, string> = {
  identical: 'green',
  older: 'amber',
  newer: 'blue',
  different: 'red',
  onlyTarget: 'gray',
  protected: 'gray',
  unreadable: 'gray'
}

/** 只有「相同」與「目標較舊」預設可勾選，其餘需使用者個別判斷 */
function isSelectable(node: SameNameNode): boolean {
  return !node.protected && (node.status === 'identical' || node.status === 'older')
}

function collectFiles(nodes: SameNameNode[]): { files: number; folders: number } {
  let files = 0
  let folders = 0
  const walk = (node: SameNameNode): void => {
    if (node.kind === 'folder') folders += 1
    else files += 1
    for (const child of node.children ?? []) walk(child)
  }
  for (const node of nodes) walk(node)
  return { files, folders }
}

interface Props {
  result: SameNameCompareResult
  onDelete: (entries: FileEntry[], guard: OperationGuard) => void
}

export function SameNameComparePanel({ result, onDelete }: Props): ReactElement {
  const { t } = useI18n()
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    const walk = (node: SameNameNode): void => {
      if (isSelectable(node)) initial[node.path] = node.defaultChecked
      for (const child of node.children ?? []) walk(child)
    }
    for (const node of result.nodes) walk(node)
    return initial
  })
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  /** 每個節點底下所有可勾選項目的 id，供連動與半勾狀態使用 */
  const selectableMap = useMemo(() => {
    const map = new Map<string, string[]>()
    const walk = (node: SameNameNode): string[] => {
      const list: string[] = []
      if (isSelectable(node)) list.push(node.path)
      for (const child of node.children ?? []) list.push(...walk(child))
      map.set(node.path, list)
      return list
    }
    for (const node of result.nodes) walk(node)
    return map
  }, [result])

  const totals = useMemo(() => collectFiles(result.nodes), [result])

  /** 勾選的最上層項目；父資料夾被勾選時不再重複列出子項 */
  const selectedRoots = useMemo(() => {
    const roots: SameNameNode[] = []
    const walk = (node: SameNameNode): void => {
      if (isSelectable(node) && checked[node.path]) {
        roots.push(node)
        return
      }
      for (const child of node.children ?? []) walk(child)
    }
    for (const node of result.nodes) walk(node)
    return roots
  }, [checked, result])

  const selectedBytes = useMemo(
    () =>
      selectedRoots.reduce((sum, node) => {
        if (node.kind === 'file') return sum + (node.size ?? 0)
        return sum + (node.targetBytes ?? 0)
      }, 0),
    [selectedRoots]
  )

  const allSelectableIds = useMemo(() => {
    const ids: string[] = []
    for (const list of selectableMap.values()) ids.push(...list)
    return [...new Set(ids)]
  }, [selectableMap])

  const setMany = (ids: string[], value: boolean): void => {
    setChecked((current) => {
      const next = { ...current }
      for (const id of ids) next[id] = value
      return next
    })
  }

  const toggleNode = (node: SameNameNode, value: boolean): void => {
    const ids = selectableMap.get(node.path) ?? []
    if (ids.length === 0) return
    setMany(ids, value)
  }

  const expandAll = (value: boolean): void => {
    const next: Record<string, boolean> = {}
    const walk = (node: SameNameNode): void => {
      if (node.kind === 'folder' && (node.children?.length ?? 0) > 0) {
        next[node.path] = value
        for (const child of node.children ?? []) walk(child)
      }
    }
    for (const node of result.nodes) walk(node)
    setExpanded(next)
  }

  const handleDelete = (): void => {
    if (selectedRoots.length === 0) return
    const entries: FileEntry[] = selectedRoots.map((node) => ({
      name: node.name,
      path: node.path,
      isDirectory: node.kind === 'folder',
      size: node.kind === 'folder' ? null : node.size,
      mtime: node.mtime,
      ext: node.kind === 'folder' ? '' : fileExtension(node.name)
    }))
    const guard: OperationGuard = {
      items: selectedRoots.map((node) => ({
        path: node.path,
        isDirectory: node.kind === 'folder',
        size: node.kind === 'folder' ? null : node.size,
        mtime: node.mtime,
        hash: node.kind === 'file' ? node.hash : undefined
      })),
      keeps: []
    }
    onDelete(entries, guard)
  }

  const renderNode = (node: SameNameNode, depth: number): ReactElement => {
    const ids = selectableMap.get(node.path) ?? []
    const selectable = ids.length > 0
    const selectedCount = ids.filter((id) => checked[id]).length
    const allSelected = selectable && selectedCount === ids.length
    const partial = selectedCount > 0 && selectedCount < ids.length
    const isFolder = node.kind === 'folder'
    const hasChildren = isFolder && (node.children?.length ?? 0) > 0
    const open = expanded[node.path] ?? false
    return (
      <div key={node.path} className="same-name-branch">
        <div className={`same-name-row${node.protected ? ' protected' : ''}`} style={{ paddingLeft: 6 + depth * 18 }}>
          <input
            type="checkbox"
            checked={allSelected}
            disabled={!selectable}
            ref={(element) => {
              if (element) element.indeterminate = partial
            }}
            onChange={(event) => toggleNode(node, event.target.checked)}
            aria-label={node.name}
          />
          {hasChildren ? (
            <button
              className={`tree-toggle${open ? ' expanded' : ''}`}
              onClick={() => setExpanded((current) => ({ ...current, [node.path]: !open }))}
              aria-label={open ? t('sameNameCollapseAll') : t('sameNameExpandAll')}
            >
              <Icon name="chevron" className="sm" />
            </button>
          ) : (
            <span className="same-name-spacer" />
          )}
          <Icon name={isFolder ? 'folder' : 'file'} />
          <span className="same-name-name" title={node.path}>{node.name}</span>
          <span className={`badge ${STATUS_BADGES[node.status]}`}>{t(STATUS_KEYS[node.status])}</span>
          {isFolder ? (
            <span className="same-name-meta">
              {t('sameNameCounts', { source: node.sourceFiles ?? 0, target: node.targetFiles ?? 0 })}
              {(node.sourceFiles ?? 0) > (node.targetFiles ?? 0) ? (
                <span className="badge amber">{t('sameNameFewer')}</span>
              ) : null}
            </span>
          ) : (
            <span className="same-name-meta">{formatBytes(node.size)} · {formatDate(node.mtime)}</span>
          )}
        </div>
        {hasChildren && open ? <div>{node.children!.map((child) => renderNode(child, depth + 1))}</div> : null}
      </div>
    )
  }

  return (
    <div className="same-name-panel">
      <div className="same-name-summary">
        <strong>{t('sameNameSummary', { files: totals.files, folders: totals.folders })}</strong>
        {result.skipped.length > 0 ? (
          <span className="badge amber" title={result.skipped.join('\n')}>
            {t('sameNameSkipped', { count: result.skipped.length })}
          </span>
        ) : null}
        {result.protectedSkipped > 0 ? (
          <span className="badge gray">{t('sameNameProtectedSkipped', { count: result.protectedSkipped })}</span>
        ) : null}
        {result.truncated ? <span className="badge amber">{t('sameNameTruncated', { count: 20000 })}</span> : null}
      </div>

      <div className="same-name-toolbar">
        <button className="btn sm" onClick={() => expandAll(true)}>{t('sameNameExpandAll')}</button>
        <button className="btn sm" onClick={() => expandAll(false)}>{t('sameNameCollapseAll')}</button>
        <button
          className="btn sm"
          disabled={allSelectableIds.length === 0}
          onClick={() => setMany(allSelectableIds, true)}
        >
          {t('sameNameSelectAll')}
        </button>
        <button className="btn sm" onClick={() => setMany(allSelectableIds, false)}>{t('sameNameClear')}</button>
        <span className="toolbar-spacer" />
        <span className="same-name-selected">
          {t('sameNameSelected', { count: selectedRoots.length })} · {formatBytes(selectedBytes)}
        </span>
        <button className="btn danger" disabled={selectedRoots.length === 0} onClick={handleDelete}>
          <Icon name="trash" className="sm" />
          {t('sameNameDelete')}
        </button>
      </div>

      <p className="same-name-hint">{t('sameNameCascadeHint')}</p>

      {result.nodes.length === 0 ? (
        <div className="empty-state">
          <Icon name="scan" />
          <strong>{t('sameNameEmpty')}</strong>
          <span>{t('sameNameEmptyHint')}</span>
        </div>
      ) : (
        <div className="same-name-tree">{result.nodes.map((node) => renderNode(node, 0))}</div>
      )}
    </div>
  )
}
