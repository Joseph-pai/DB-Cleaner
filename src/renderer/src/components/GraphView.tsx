import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { CompareGroup, CompareItem } from '../../../shared/types'
import { formatBytes } from '../../../shared/format'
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
  /** 開啟資料夾差異分析 */
  onAnalyzeFolder?: (groupId: string) => void
  /** 最大節點數（超過彈警示並截斷） */
  maxNodes?: number
}

interface GNode {
  id: string
  label: string
  sub: string
  type: 'group' | 'item'
  kind: 'folder' | 'file'
  groupId: string
  side?: 'source' | 'target'
  checked: boolean
  kept: boolean
  x: number
  y: number
  vx: number
  vy: number
  r: number
}

interface GEdge {
  id: string
  from: string
  to: string
  color: string
  width: number
}

const MAX_NODES_DEFAULT = 250
const GROUP_RADIUS = 30
const ITEM_RADIUS = 14

/** 力导向布局：圆形初始 + 吸引力/排斥力迭代 */
function layout(nodes: GNode[], edges: GEdge[], width: number, height: number, iterations = 120) {
  const cx = width / 2
  const cy = height / 2
  const groupNodes = nodes.filter((n) => n.type === 'group')
  const itemNodes = nodes.filter((n) => n.type === 'item')

  // group 先圆形布局
  const groupRadius = Math.min(width, height) * 0.25
  groupNodes.forEach((g, i) => {
    const a = (i / Math.max(groupNodes.length, 1)) * Math.PI * 2
    g.x = cx + Math.cos(a) * groupRadius
    g.y = cy + Math.sin(a) * groupRadius
  })
  // item 挂在 parent group 附近
  const groupById = new Map(groupNodes.map((g) => [g.id, g]))
  itemNodes.forEach((item, i) => {
    const parent = groupById.get(item.groupId)
    if (parent) {
      const a = (i / Math.max(itemNodes.length, 1)) * Math.PI * 2
      item.x = parent.x + Math.cos(a) * 100 + (Math.random() - 0.5) * 20
      item.y = parent.y + Math.sin(a) * 100 + (Math.random() - 0.5) * 20
    } else {
      item.x = cx + (Math.random() - 0.5) * 100
      item.y = cy + (Math.random() - 0.5) * 100
    }
  })

  // 迭代优化
  const K_REPULSE = 1200
  const K_ATTRACT = 0.008
  const DAMP = 0.82
  for (let t = 0; t < iterations; t++) {
    // 排斥力
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]
        const b = nodes[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const d2 = dx * dx + dy * dy + 1
        const f = K_REPULSE / d2
        const d = Math.sqrt(d2)
        const fx = (f * dx) / d
        const fy = (f * dy) / d
        a.vx += fx; a.vy += fy
        b.vx -= fx; b.vy -= fy
      }
    }
    // 吸引力（沿边）
    for (const e of edges) {
      const a = nodes.find((n) => n.id === e.from)
      const b = nodes.find((n) => n.id === e.to)
      if (!a || !b) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      a.vx += dx * K_ATTRACT
      a.vy += dy * K_ATTRACT
      b.vx -= dx * K_ATTRACT
      b.vy -= dy * K_ATTRACT
    }
    // 应用 + 阻尼 + 边界
    const temp = 1 - t / iterations * 0.7 // 温度冷却
    for (const n of nodes) {
      n.vx *= DAMP * temp
      n.vy *= DAMP * temp
      n.x += n.vx
      n.y += n.vy
      const pad = 60
      n.x = Math.max(pad, Math.min(width - pad, n.x))
      n.y = Math.max(pad, Math.min(height - pad, n.y))
    }
  }
}

/** 把 CompareGroup 列表转成 nodes + edges，超過 maxNodes 時截断並回傳 warn */
function buildGraph(
  groups: CompareGroup[],
  isItemChecked: (g: CompareGroup, i: CompareItem) => boolean,
  isItemKept: (g: CompareGroup, i: CompareItem) => boolean,
  maxNodes: number
): { nodes: GNode[]; edges: GEdge[]; truncated: boolean; total: number } {
  const nodes: GNode[] = []
  const edges: GEdge[] = []
  let truncated = false

  for (const g of groups) {
    if (nodes.length >= maxNodes) { truncated = true; break }
    nodes.push({
      id: `g:${g.id}`,
      label: g.items[0]?.name ?? '',
      sub: `${g.items.length} 份 · ${formatBytes(g.size)}`,
      type: 'group',
      kind: g.kind,
      groupId: g.id,
      checked: false,
      kept: false,
      x: 0, y: 0, vx: 0, vy: 0,
      r: GROUP_RADIUS
    })

    for (const item of g.items) {
      if (nodes.length >= maxNodes) { truncated = true; break }
      nodes.push({
        id: `i:${item.path}`,
        label: item.name,
        sub: formatBytes(item.size),
        type: 'item',
        kind: item.isDirectory ? 'folder' : 'file',
        groupId: g.id,
        side: item.side,
        checked: isItemChecked(g, item),
        kept: isItemKept(g, item),
        x: 0, y: 0, vx: 0, vy: 0,
        r: ITEM_RADIUS
      })
      edges.push({
        id: `e:${g.id}:${item.path}`,
        from: `g:${g.id}`,
        to: `i:${item.path}`,
        color: '#cbd5e1',
        width: 1.5
      })
    }
  }

  // 跨 group 的 side 配对（同一 pair 的 source/target 用边连）
  const total = nodes.length
  return { nodes, edges, truncated, total }
}

export function GraphView({
  groups,
  isItemChecked,
  isItemKept,
  onToggleItem,
  onSetKeep,
  onAnalyzeFolder,
  maxNodes = MAX_NODES_DEFAULT
}: Props): ReactElement {
  const { t } = useI18n()
  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 900, h: 560 })
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const [drag, setDrag] = useState<{ nodeId?: string; startX: number; startY: number; moved: boolean; panMode: boolean } | null>(null)
  const [selectedNode, setSelectedNode] = useState<string | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; nodeId: string } | null>(null)
  const [search, setSearch] = useState('')
  const [warnShown, setWarnShown] = useState(false)

  // 尺寸观察
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0].contentRect
      setSize({ w: cr.width, h: cr.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // 构图 + 布局
  const { nodes, edges, truncated } = useMemo(() => {
    const g = buildGraph(groups, isItemChecked, isItemKept, maxNodes)
    layout(g.nodes, g.edges, size.w, size.h, 100)
    return g
  }, [groups, isItemChecked, isItemKept, maxNodes, size.w, size.h])

  // 超节点数弹警告
  useEffect(() => {
    if (truncated && !warnShown) {
      setWarnShown(true)
      alert(t('graphLimitWarning', { max: maxNodes }))
    }
  }, [truncated, warnShown, maxNodes, t])

  // 搜索匹配节点 id
  const matchedIds = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return null
    const hit = new Set<string>()
    for (const n of nodes) {
      if (n.label.toLowerCase().includes(s) || n.sub.toLowerCase().includes(s)) hit.add(n.id)
    }
    return hit
  }, [search, nodes])

  const nodeById = useMemo(() => {
    const m = new Map<string, GNode>()
    for (const n of nodes) m.set(n.id, n)
    return m
  }, [nodes])

  // 鼠标事件
  const clientToSvg = (cx: number, cy: number) => {
    const rect = containerRef.current!.getBoundingClientRect()
    return { x: (cx - rect.left - view.x) / view.scale, y: (cy - rect.top - view.y) / view.scale }
  }

  const onPointerDown = (ev: React.PointerEvent) => {
    if (ev.button === 2) return
    const { x, y } = clientToSvg(ev.clientX, ev.clientY)
    const target = ev.target as SVGElement
    const nodeEl = target.closest('[data-node-id]') as SVGElement | null
    const nodeId = nodeEl?.dataset.nodeId
    if (nodeId) {
      setDrag({ nodeId, startX: x, startY: y, moved: false, panMode: false })
      setSelectedNode(nodeId)
    } else {
      setDrag({ startX: x, startY: y, moved: false, panMode: true })
      setSelectedNode(null)
    }
    ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
    setCtxMenu(null)
  }

  const onPointerMove = (ev: React.PointerEvent) => {
    if (!drag) return
    const { x, y } = clientToSvg(ev.clientX, ev.clientY)
    const dx = x - drag.startX
    const dy = y - drag.startY
    if (Math.hypot(dx, dy) > 3) setDrag({ ...drag, moved: true })
    if (drag.panMode) {
      setView((v) => ({ ...v, x: v.x + dx * view.scale, y: v.y + dy * view.scale }))
      setDrag({ ...drag, startX: x, startY: y })
    } else if (drag.nodeId) {
      const n = nodeById.get(drag.nodeId)
      if (n) { n.x = x; n.y = y }
      setDrag({ ...drag, startX: x, startY: y })
    }
  }

  const onPointerUp = () => setDrag(null)

  const onWheel = (ev: React.WheelEvent) => {
    ev.preventDefault()
    const factor = ev.deltaY > 0 ? 0.88 : 1.12
    setView((v) => {
      const newScale = Math.max(0.25, Math.min(4, v.scale * factor))
      const rect = containerRef.current!.getBoundingClientRect()
      const mx = ev.clientX - rect.left
      const my = ev.clientY - rect.top
      // 以鼠标位置为缩放中心
      const nx = mx - (mx - v.x) * (newScale / v.scale)
      const ny = my - (my - v.y) * (newScale / v.scale)
      return { x: nx, y: ny, scale: newScale }
    })
  }

  const onNodeContextMenu = (ev: React.MouseEvent, nodeId: string) => {
    ev.preventDefault()
    setCtxMenu({ x: ev.clientX, y: ev.clientY, nodeId })
    setSelectedNode(nodeId)
  }

  const resetView = () => setView({ x: 0, y: 0, scale: 1 })

  const handleCtxAction = (action: 'toggle' | 'keep' | 'analyze') => {
    if (!ctxMenu) return
    const n = nodeById.get(ctxMenu.nodeId)
    if (!n) return
    const g = groups.find((gg) => gg.id === n.groupId)
    if (!g) return
    if (n.type === 'item') {
      const item = g.items.find((i) => i.path === n.id.slice(2))
      if (!item) return
      if (action === 'toggle') onToggleItem(g, item, !isItemChecked(g, item))
      else if (action === 'keep' && onSetKeep) onSetKeep(g, item)
    } else if (action === 'analyze' && onAnalyzeFolder && g.kind === 'folder') {
      onAnalyzeFolder(g.id)
    }
    setCtxMenu(null)
  }

  // 节点颜色
  const fillColor = (n: GNode): string => {
    if (matchedIds && !matchedIds.has(n.id)) return '#e2e8f0'
    if (n.type === 'group') return '#6366f1'
    if (n.checked) return '#ef4444'
    if (n.kept) return '#10b981'
    if (n.side === 'source') return '#3b82f6'
    if (n.side === 'target') return '#22c55e'
    return '#64748b'
  }
  const strokeColor = (n: GNode): string => n.id === selectedNode ? '#f59e0b' : '#334155'

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <input
          className="graph-search"
          placeholder={t('graphSearchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button className="btn small" onClick={resetView}>{t('graphResetView')}</button>
        <span className="badge gray">{t('graphNodesInfo', { total: nodes.length, max: maxNodes })}</span>
        {matchedIds ? (
          <span className="badge amber">{t('graphMatchCount', { count: matchedIds.size })}</span>
        ) : null}
        {truncated ? <span className="badge red">{t('graphTruncated')}</span> : null}
      </div>
      <div
        ref={containerRef}
        className="graph-canvas"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null) }}
      >
        <svg width={size.w} height={size.h} style={{ background: 'radial-gradient(circle at center, #f8fafc 0%, #eef2f7 100%)', cursor: drag?.panMode ? 'grabbing' : 'grab' }}>
          <g transform={`translate(${view.x}, ${view.y}) scale(${view.scale})`}>
            {edges.map((e) => {
              const a = nodeById.get(e.from)
              const b = nodeById.get(e.to)
              if (!a || !b) return null
              const active = !matchedIds || matchedIds.has(a.id) || matchedIds.has(b.id)
              return (
                <line
                  key={e.id}
                  x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  stroke={active ? e.color : '#f1f5f9'}
                  strokeWidth={e.width}
                  opacity={matchedIds && !active ? 0.2 : 0.8}
                />
              )
            })}
            {nodes.map((n) => {
              const fill = fillColor(n)
              const stroke = strokeColor(n)
              const active = !matchedIds || matchedIds.has(n.id)
              return (
                <g
                  key={n.id}
                  data-node-id={n.id}
                  transform={`translate(${n.x}, ${n.y})`}
                  style={{ cursor: 'pointer', opacity: matchedIds && !active ? 0.25 : 1 }}
                  onContextMenu={(e) => onNodeContextMenu(e, n.id)}
                >
                  {n.type === 'group' ? (
                    <>
                      <circle r={n.r} fill={fill} stroke={stroke} strokeWidth={n.id === selectedNode ? 3 : 2} />
                      <text y={4} textAnchor="middle" fontSize={11} fontWeight={600} fill="#fff" style={{ pointerEvents: 'none' }}>
                        {n.label.length > 8 ? n.label.slice(0, 7) + '…' : n.label}
                      </text>
                    </>
                  ) : (
                    <>
                      {n.kind === 'folder' ? (
                        <path
                          d={`M ${-n.r} ${-n.r * 0.3} L ${-n.r * 0.6} ${-n.r} L ${n.r} ${-n.r} L ${n.r} ${n.r * 0.7} L ${-n.r} ${n.r * 0.7} Z`}
                          fill={fill} stroke={stroke} strokeWidth={n.id === selectedNode ? 2.5 : 1.5}
                        />
                      ) : (
                        <rect x={-n.r} y={-n.r} width={n.r * 2} height={n.r * 2} rx={3}
                          fill={fill} stroke={stroke} strokeWidth={n.id === selectedNode ? 2.5 : 1.5} />
                      )}
                    </>
                  )}
                  <title>{`${n.label}\n${n.sub}`}</title>
                </g>
              )
            })}
          </g>
        </svg>
      </div>
      {ctxMenu ? (
        <div
          className="graph-ctx-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <button onClick={() => handleCtxAction('toggle')}>
            {nodeById.get(ctxMenu.nodeId)?.checked ? t('graphMenuUncheck') : t('graphMenuCheck')}
          </button>
          {nodeById.get(ctxMenu.nodeId)?.type === 'item' && onSetKeep ? (
            <button onClick={() => handleCtxAction('keep')}>{t('graphMenuSetKeep')}</button>
          ) : null}
          {nodeById.get(ctxMenu.nodeId)?.type === 'group' && onAnalyzeFolder ? (
            <button onClick={() => handleCtxAction('analyze')}>{t('graphMenuAnalyze')}</button>
          ) : null}
        </div>
      ) : null}
      <div className="graph-legend">
        <span><span className="legend-dot" style={{ background: '#6366f1' }} />{t('graphLegendGroup')}</span>
        <span><span className="legend-dot" style={{ background: '#3b82f6' }} />{t('graphLegendSource')}</span>
        <span><span className="legend-dot" style={{ background: '#22c55e' }} />{t('graphLegendTarget')}</span>
        <span><span className="legend-dot" style={{ background: '#ef4444' }} />{t('graphLegendCleanup')}</span>
        <span><span className="legend-dot" style={{ background: '#10b981' }} />{t('graphLegendKept')}</span>
      </div>
    </div>
  )
}
