import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { DataSet, Network } from 'vis-network/standalone'
import 'vis-network/styles/vis-network.css'
import type { CompareGroup, CompareItem } from '../../../shared/types'
import { buildGraphData, type GraphNodeSpec } from '../../../shared/graph-data'
import { formatBytes, formatDate } from '../../../shared/format'
import { useI18n } from '../i18n'

interface Props {
  groups: CompareGroup[]
  /** 每個 item 是否已勾選清理 */
  isItemChecked: (group: CompareGroup, item: CompareItem) => boolean
  /** 每個 item 是否為保留項 */
  isItemKept: (group: CompareGroup, item: CompareItem) => boolean
  /** 切換單個 item 勾選 */
  onToggleItem: (group: CompareGroup, item: CompareItem, checked: boolean) => void
  /** 設為保留 */
  onSetKeep?: (group: CompareGroup, item: CompareItem) => void
  /** 資料夾深度比對 */
  onAnalyzeFolder?: (groupId: string) => void
  /** 移動單一項目（走既有安全流程） */
  onMoveItem?: (group: CompareGroup, item: CompareItem) => void
  /** 刪除單一項目（走既有安全流程） */
  onDeleteItem?: (group: CompareGroup, item: CompareItem) => void
  /** 差異內容面板（深度比對後顯示） */
  renderDifference?: (groupId: string) => ReactNode
  /** 節點上限 */
  maxNodes?: number
}

interface VisualFlag {
  id: string
  checked: boolean
  kept: boolean
}

const COLORS = {
  group: { bg: '#6366f1', border: '#4338ca' },
  source: { bg: '#60a5fa', border: '#2563eb' },
  target: { bg: '#34d399', border: '#059669' },
  plain: { bg: '#cbd5e1', border: '#94a3b8' },
  checked: { bg: '#f87171', border: '#dc2626' },
  kept: { bg: '#10b981', border: '#047857' }
}

function shortLabel(name: string, max: number): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name
}

function toVisNode(
  spec: GraphNodeSpec,
  flag: VisualFlag,
  matched: boolean,
  dim: boolean,
  selected: boolean
): Record<string, unknown> {
  const base =
    spec.kind === 'group'
      ? COLORS.group
      : flag.kept
        ? COLORS.kept
        : flag.checked
          ? COLORS.checked
          : spec.side === 'source'
            ? COLORS.source
            : spec.side === 'target'
              ? COLORS.target
              : COLORS.plain
  const border = selected || matched ? '#f59e0b' : base.border
  return {
    id: spec.id,
    label: shortLabel(spec.label, spec.kind === 'group' ? 14 : 16),
    title: spec.title,
    shape: spec.kind === 'group' ? 'dot' : spec.kind === 'folder' ? 'box' : 'dot',
    size: spec.kind === 'group' ? 22 : spec.kind === 'folder' ? 13 : 8,
    borderWidth: selected || matched ? 3 : 1,
    borderWidthSelected: 3,
    color: {
      background: base.bg,
      border,
      highlight: { background: base.bg, border: '#f59e0b' }
    },
    font: {
      color: '#1e293b',
      size: spec.kind === 'group' ? 12 : 10,
      face: 'system-ui, -apple-system, sans-serif'
    },
    opacity: dim ? 0.2 : 1
  }
}

export function GraphView({
  groups,
  isItemChecked,
  isItemKept,
  onToggleItem,
  onSetKeep,
  onAnalyzeFolder,
  onMoveItem,
  onDeleteItem,
  renderDifference,
  maxNodes = 250
}: Props): ReactElement {
  const { t } = useI18n()
  const containerRef = useRef<HTMLDivElement>(null)
  const networkRef = useRef<Network | null>(null)
  const nodesRef = useRef<DataSet<Record<string, unknown>> | null>(null)
  const edgesRef = useRef<DataSet<Record<string, unknown>> | null>(null)
  const warnedRef = useRef(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [expandedChildren, setExpandedChildren] = useState<Record<string, { name: string; path: string; isDirectory: boolean }[]>>({})
  const [search, setSearch] = useState('')
  const [diffGroupId, setDiffGroupId] = useState<string | null>(null)

  const specs = useMemo(
    () => buildGraphData(groups, { maxNodes, sizeText: formatBytes }),
    [groups, maxNodes]
  )

  const groupById = useMemo(() => {
    const map = new Map<string, CompareGroup>()
    for (const group of groups) map.set(group.id, group)
    return map
  }, [groups])

  // 勾選／保留狀態（會隨使用者操作改變）
  const flags = useMemo<VisualFlag[]>(() => {
    return specs.nodes.map((spec) => {
      if (spec.kind === 'group') return { id: spec.id, checked: false, kept: false }
      const group = groupById.get(spec.groupId)
      const item = group?.items.find((entry) => entry.path === spec.path)
      if (!group || !item) return { id: spec.id, checked: false, kept: false }
      return { id: spec.id, checked: isItemChecked(group, item), kept: isItemKept(group, item) }
    })
  }, [specs, groupById, isItemChecked, isItemKept])

  const matchedIds = useMemo(() => {
    const key = search.trim().toLowerCase()
    if (!key) return null
    const hit = new Set<string>()
    for (const node of specs.nodes) {
      if (node.label.toLowerCase().includes(key) || node.title.toLowerCase().includes(key)) hit.add(node.id)
    }
    return hit
  }, [search, specs])

  // 建立網路（群組變動時重建）
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const nodes = new DataSet<Record<string, unknown>>([])
    const edges = new DataSet<Record<string, unknown>>([])
    nodesRef.current = nodes
    edgesRef.current = edges
    const network = new Network(
      container,
      { nodes, edges },
      {
        autoResize: true,
        layout: { improvedLayout: true, randomSeed: 7 },
        physics: {
          enabled: true,
          barnesHut: {
            gravitationalConstant: -9000,
            centralGravity: 0.35,
            springLength: 95,
            springConstant: 0.05,
            damping: 0.45,
            avoidOverlap: 0.5
          },
          stabilization: { enabled: true, iterations: 400, updateInterval: 25, fit: true },
          minVelocity: 0.6,
          maxVelocity: 40
        },
        interaction: {
          hover: true,
          tooltipDelay: 120,
          multiselect: false,
          navigationButtons: false,
          zoomView: true,
          dragView: true
        },
        edges: { smooth: { enabled: true, type: 'continuous', roundness: 0.3 }, width: 1 }
      }
    )
    networkRef.current = network
    network.on('click', (params: { nodes: string[] }) => {
      if (params.nodes.length === 0) {
        setSelectedId(null)
        return
      }
      const clickedId = params.nodes[0]
      setSelectedId(clickedId)
      setSelectedIds((prev) =>
        prev.includes(clickedId) ? prev.filter((id) => id !== clickedId) : [...prev, clickedId]
      )
      const nodesData = nodesRef.current
      const edgesData = edgesRef.current
      const clickedNode = nodesData?.get(clickedId) as { path?: string; isDir?: boolean } | null
      const spec = specs.nodes.find((n) => n.id === clickedId)
      const targetPath = spec?.kind === 'folder' ? spec.path : clickedNode?.isDir ? clickedNode.path : null
      if (targetPath && !expandedChildren[targetPath]) {
        void window.api.readDir(targetPath).then((res) => {
          const entries = res.entries
          setExpandedChildren((prev) => ({ ...prev, [targetPath]: entries }))
          if (!nodesData || !edgesData) return
          for (const entry of entries.slice(0, 40)) {
            const childId = `child:${entry.path}`
            if (!nodesData.get(childId)) {
              nodesData.add({
                id: childId,
                label: shortLabel(entry.name, 16),
                title: entry.path,
                path: entry.path,
                isDir: entry.isDirectory,
                shape: entry.isDirectory ? 'box' : 'dot',
                size: entry.isDirectory ? 11 : 7,
                color: {
                  background: entry.isDirectory ? '#fee2e2' : '#f1f5f9',
                  border: entry.isDirectory ? '#ef4444' : '#64748b'
                },
                font: { color: '#1e293b', size: 10 }
              })
            }
            const edgeId = `edge:${clickedId}->${childId}`
            if (!edgesData.get(edgeId)) {
              edgesData.add({ id: edgeId, from: clickedId, to: childId, color: { color: '#cbd5e1' } })
            }
          }
        }).catch(() => undefined)
      }
    })
    network.on('doubleClick', (params: { nodes: string[] }) => {
      if (params.nodes.length > 0) network.focus(params.nodes[0], { scale: 1.4, animation: true })
    })
    network.once('stabilizationIterationsDone', () => {
      network.setOptions({ physics: { enabled: false } })
    })
    return () => {
      network.destroy()
      networkRef.current = null
      nodesRef.current = null
      edgesRef.current = null
    }
  }, [specs])

  // 節點與連線資料（含勾選狀態、搜尋高亮）
  useEffect(() => {
    const nodes = nodesRef.current
    const edges = edgesRef.current
    if (!nodes || !edges) return
    const flagById = new Map(flags.map((flag) => [flag.id, flag]))
    const dimAll = matchedIds !== null
    nodes.clear()
    nodes.add(
      specs.nodes.map((spec) => {
        const flag = flagById.get(spec.id) ?? { id: spec.id, checked: false, kept: false }
        const matched = matchedIds ? matchedIds.has(spec.id) : false
        return toVisNode(spec, flag, matched, dimAll && !matched, spec.id === selectedId)
      })
    )
    edges.clear()
    edges.add(
      specs.edges.map((edge) => {
        const active =
          matchedIds === null || (matchedIds.has(edge.from) && matchedIds.has(edge.to))
        return {
          id: edge.id,
          from: edge.from,
          to: edge.to,
          color: { color: dimAll && !active ? 'rgba(203,213,225,0.25)' : '#cbd5e1' },
          width: 1
        }
      })
    )
  }, [flags, matchedIds, selectedId, specs])

  // 搜尋後自動聚焦
  useEffect(() => {
    const network = networkRef.current
    if (!network) return
    if (!matchedIds || matchedIds.size === 0) return
    network.fit({ nodes: [...matchedIds], animation: true })
  }, [matchedIds])

  // 節點數超限提示（只提示一次）
  useEffect(() => {
    if (specs.truncated && !warnedRef.current) {
      warnedRef.current = true
      alert(t('graphLimitWarning', { max: maxNodes }))
    }
  }, [specs.truncated, maxNodes, t])

  const selected = useMemo(() => {
    if (!selectedId) return null
    if (selectedId.startsWith('g:')) {
      const group = groupById.get(selectedId.slice(2))
      return group ? { kind: 'group' as const, group, item: null } : null
    }
    const spec = specs.nodes.find((node) => node.id === selectedId)
    if (!spec) return null
    const group = groupById.get(spec.groupId)
    const item = group?.items.find((entry) => entry.path === spec.path)
    return group && item ? { kind: 'item' as const, group, item } : null
  }, [selectedId, groupById, specs])

  const handleAnalyze = (groupId: string): void => {
    if (!onAnalyzeFolder) return
    setDiffGroupId(groupId)
    onAnalyzeFolder(groupId)
  }

  const resetView = (): void => {
    setSearch('')
    setSelectedId(null)
    networkRef.current?.fit({ animation: true })
  }

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <input
          className="graph-search"
          type="search"
          placeholder={t('graphSearchPlaceholder')}
          aria-label={t('graphSearchPlaceholder')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <button className="btn small" onClick={resetView}>
          {t('graphResetView')}
        </button>
        <span className="badge gray">{t('graphNodesInfo', { total: specs.nodes.length, max: maxNodes })}</span>
        {matchedIds ? <span className="badge amber">{t('graphMatchCount', { count: matchedIds.size })}</span> : null}
        {specs.truncated ? <span className="badge red">{t('graphTruncated')}</span> : null}
        <span className="toolbar-spacer" />
        {selectedIds.length > 0 ? (
          <div className="graph-multi-actions" style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <span className="badge blue">{`已選 ${selectedIds.length} 項`}</span>
            <button className="btn small" onClick={() => { setSelectedIds([]); setSelectedId(null) }}>取消勾選</button>
            <button
              className="btn small"
              onClick={() => {
                for (const id of selectedIds) {
                  const spec = specs.nodes.find((n) => n.id === id)
                  const group = spec ? groupById.get(spec.groupId) : undefined
                  const item = group?.items.find((entry) => entry.path === spec?.path)
                  if (group && item) onSetKeep?.(group, item)
                }
              }}
            >
              設為保留
            </button>
            {onAnalyzeFolder ? (
              <button
                className="btn small"
                onClick={() => {
                  const first = specs.nodes.find((n) => selectedIds.includes(n.id))
                  if (first) handleAnalyze(first.groupId)
                }}
              >
                深度比對
              </button>
            ) : null}
            <button
              className="btn small"
              onClick={() => {
                for (const id of selectedIds) {
                  const spec = specs.nodes.find((n) => n.id === id)
                  const group = spec ? groupById.get(spec.groupId) : undefined
                  const item = group?.items.find((entry) => entry.path === spec?.path)
                  if (group && item) onToggleItem(group, item, true)
                }
              }}
            >
              移動／刪除勾選
            </button>
          </div>
        ) : (
          <span className="graph-hint">{t('graphSelectHint')}</span>
        )}
      </div>
      <div className="graph-body">
        <div className="graph-canvas" ref={containerRef} />
        {selected ? (
          <aside className="graph-info">
            {selected.kind === 'group' ? (
              <>
                <div className="graph-info-head">
                  <span className="badge blue">{t('graphLegendGroup')}</span>
                  <strong title={selected.group.items[0]?.name ?? ''}>
                    {selected.group.items[0]?.name ?? ''}
                  </strong>
                </div>
                <dl className="graph-info-meta">
                  <div>
                    <dt>{t('graphGroupItems')}</dt>
                    <dd>{selected.group.items.length}</dd>
                  </div>
                  <div>
                    <dt>{t('sortSize')}</dt>
                    <dd>{formatBytes(selected.group.size)}</dd>
                  </div>
                </dl>
                {selected.group.kind === 'folder' && onAnalyzeFolder ? (
                  <button className="btn small" onClick={() => handleAnalyze(selected.group.id)}>
                    {t('graphMenuAnalyze')}
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <div className="graph-info-head">
                  <span className={`badge ${selected.item.side === 'source' ? 'blue' : 'green'}`}>
                    {selected.item.side === 'source' ? t('graphLegendSource') : t('graphLegendTarget')}
                  </span>
                  <strong>{selected.item.name}</strong>
                </div>
                <div className="graph-info-path" title={selected.item.path}>
                  {selected.item.path}
                </div>
                <dl className="graph-info-meta">
                  <div>
                    <dt>{t('sortSize')}</dt>
                    <dd>{formatBytes(selected.item.size)}</dd>
                  </div>
                  <div>
                    <dt>{t('graphDate')}</dt>
                    <dd>{formatDate(selected.item.mtime)}</dd>
                  </div>
                </dl>
                <div className="graph-info-actions">
                  <button
                    className="btn small"
                    disabled={isItemKept(selected.group, selected.item)}
                    onClick={() =>
                      onToggleItem(selected.group, selected.item, !isItemChecked(selected.group, selected.item))
                    }
                  >
                    {isItemChecked(selected.group, selected.item) ? t('graphMenuUncheck') : t('graphMenuCheck')}
                  </button>
                  {onSetKeep ? (
                    <button className="btn small" onClick={() => onSetKeep(selected.group, selected.item)}>
                      {t('graphMenuSetKeep')}
                    </button>
                  ) : null}
                  {selected.item.isDirectory && onAnalyzeFolder ? (
                    <button className="btn small" onClick={() => handleAnalyze(selected.group.id)}>
                      {t('graphMenuAnalyze')}
                    </button>
                  ) : null}
                  {onMoveItem ? (
                    <button className="btn small" onClick={() => onMoveItem(selected.group, selected.item)}>
                      {t('graphMenuMove')}
                    </button>
                  ) : null}
                  {onDeleteItem ? (
                    <button
                      className="btn small danger"
                      onClick={() => onDeleteItem(selected.group, selected.item)}
                    >
                      {t('graphMenuDelete')}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </aside>
        ) : null}
      </div>
      {diffGroupId && renderDifference ? (
        <div className="graph-diff-panel">
          <div className="graph-diff-head">
            <strong>{t('groupBlockDifferences')}</strong>
            <button className="btn small" onClick={() => setDiffGroupId(null)}>
              {t('close')}
            </button>
          </div>
          {renderDifference(diffGroupId)}
        </div>
      ) : null}
      <div className="graph-legend">
        <span><i className="legend-dot" style={{ background: '#6366f1' }} />{t('graphLegendGroup')}</span>
        <span><i className="legend-dot" style={{ background: '#60a5fa' }} />{t('graphLegendSource')}</span>
        <span><i className="legend-dot" style={{ background: '#34d399' }} />{t('graphLegendTarget')}</span>
        <span><i className="legend-dot" style={{ background: '#f87171' }} />{t('graphLegendCleanup')}</span>
        <span><i className="legend-dot" style={{ background: '#10b981' }} />{t('graphLegendKept')}</span>
      </div>
    </div>
  )
}
