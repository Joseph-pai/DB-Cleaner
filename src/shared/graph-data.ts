import type { CompareGroup } from './types'

/** 圖譜節點（與 vis-network 無關的中間結構，方便測試） */
export interface GraphNodeSpec {
  id: string
  label: string
  title: string
  groupId: string
  kind: 'group' | 'file' | 'folder'
  side?: 'source' | 'target'
  /** 節點代表的項目路徑（群組節點為空字串） */
  path: string
  size: number
  name: string
}

/** 圖譜連線 */
export interface GraphEdgeSpec {
  id: string
  from: string
  to: string
  kind: 'member' | 'pair'
}

export interface GraphDataOptions {
  /** 節點上限，預設 250 */
  maxNodes?: number
  /** 容量文字格式化，預設顯示位元組 */
  sizeText?: (bytes: number) => string
}

export interface GraphData {
  nodes: GraphNodeSpec[]
  edges: GraphEdgeSpec[]
  /** 是否因超過上限而被截斷 */
  truncated: boolean
}

export const DEFAULT_GRAPH_MAX_NODES = 250

/**
 * 把同名群組轉成圖譜資料：每個群組一個中心節點，每個副本一個衛星節點。
 * 超過 maxNodes 時依序截斷（先保留完整群組，再保留副本）。
 */
export function buildGraphData(groups: CompareGroup[], options: GraphDataOptions = {}): GraphData {
  const maxNodes = options.maxNodes ?? DEFAULT_GRAPH_MAX_NODES
  const sizeText = options.sizeText ?? ((bytes: number) => `${bytes} B`)
  const nodes: GraphNodeSpec[] = []
  const edges: GraphEdgeSpec[] = []
  let truncated = false

  outer: for (const group of groups) {
    if (nodes.length >= maxNodes) {
      truncated = true
      break
    }
    const name = group.items[0]?.name ?? ''
    nodes.push({
      id: `g:${group.id}`,
      label: name,
      title: `${name}\n${group.items.length} · ${sizeText(group.size)}`,
      groupId: group.id,
      kind: 'group',
      path: '',
      size: group.size,
      name
    })

    for (const item of group.items) {
      if (nodes.length >= maxNodes) {
        truncated = true
        break outer
      }
      nodes.push({
        id: `i:${item.path}`,
        label: item.name,
        title: `${item.path}\n${sizeText(item.size)}`,
        groupId: group.id,
        kind: item.isDirectory ? 'folder' : 'file',
        side: item.side,
        path: item.path,
        size: item.size,
        name: item.name
      })
      edges.push({
        id: `e:${group.id}:${item.path}`,
        from: `g:${group.id}`,
        to: `i:${item.path}`,
        kind: 'member'
      })
    }
  }

  return { nodes, edges, truncated }
}
