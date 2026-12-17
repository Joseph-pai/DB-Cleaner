import { describe, expect, it } from 'vitest'
import { buildGraphData } from '../src/shared/graph-data'
import type { CompareGroup, CompareItem } from '../src/shared/types'

function makeItem(path: string, size: number, isDirectory: boolean, side: 'source' | 'target'): CompareItem {
  const name = path.split('/').pop() ?? path
  return {
    path,
    realPath: path,
    physicalId: path,
    name,
    size,
    mtime: 0,
    isDirectory,
    side,
    members: []
  }
}

function makeGroup(id: string, items: CompareItem[], size = items[0]?.size ?? 0): CompareGroup {
  return {
    id,
    kind: items[0]?.isDirectory ? 'folder' : 'file',
    hash: id,
    size,
    nameDiffers: false,
    items
  }
}

describe('buildGraphData', () => {
  it('每個群組一個中心節點，每個副本一個節點與連線', () => {
    const groups = [
      makeGroup('a', [
        makeItem('/src/a.txt', 10, false, 'source'),
        makeItem('/dst/a.txt', 10, false, 'target')
      ]),
      makeGroup('b', [makeItem('/src/b.txt', 5, false, 'source'), makeItem('/dst/b.txt', 5, false, 'target')])
    ]

    const data = buildGraphData(groups)

    expect(data.truncated).toBe(false)
    // 2 個群組節點 + 4 個副本節點
    expect(data.nodes).toHaveLength(6)
    expect(data.edges).toHaveLength(4)
    expect(data.nodes.filter((node) => node.kind === 'group')).toHaveLength(2)
    expect(data.nodes.filter((node) => node.kind === 'file')).toHaveLength(4)
  })

  it('副本節點保留完整路徑（title）與側別', () => {
    const groups = [
      makeGroup('a', [
        makeItem('/Volumes/USB/photos/2024/a.jpg', 123, false, 'source'),
        makeItem('/Users/me/photos/2024/a.jpg', 123, false, 'target')
      ])
    ]

    const data = buildGraphData(groups)
    const source = data.nodes.find((node) => node.side === 'source')

    expect(source?.title).toContain('/Volumes/USB/photos/2024/a.jpg')
    expect(source?.path).toBe('/Volumes/USB/photos/2024/a.jpg')
    expect(source?.label).toBe('a.jpg')
  })

  it('資料夾副本標記為 folder', () => {
    const groups = [makeGroup('f', [
      makeItem('/src/backup', 0, true, 'source'),
      makeItem('/dst/backup', 0, true, 'target')
    ])]

    const data = buildGraphData(groups)
    expect(data.nodes.filter((node) => node.kind === 'folder')).toHaveLength(2)
  })

  it('超過 maxNodes 時截斷並回報 truncated', () => {
    const groups = Array.from({ length: 5 }, (_, index) =>
      makeGroup(`g${index}`, [
        makeItem(`/src/f${index}.bin`, 1, false, 'source'),
        makeItem(`/dst/f${index}.bin`, 1, false, 'target')
      ])
    )

    const data = buildGraphData(groups, { maxNodes: 7 })

    expect(data.truncated).toBe(true)
    expect(data.nodes).toHaveLength(7)
    // 節點與連線必須成對，不能出現指向不存在節點的連線
    const ids = new Set(data.nodes.map((node) => node.id))
    expect(data.edges.every((edge) => ids.has(edge.from) && ids.has(edge.to))).toBe(true)
  })

  it('自訂容量格式化會出現在 title', () => {
    const groups = [makeGroup('a', [makeItem('/src/a.bin', 2048, false, 'source')])]
    const data = buildGraphData(groups, { sizeText: (bytes) => `${bytes} bytes` })
    const node = data.nodes.find((entry) => entry.kind === 'file')

    expect(node?.title).toContain('2048 bytes')
  })
})
