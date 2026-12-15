import { describe, expect, it } from 'vitest'
import {
  buildResultTree,
  collectResultTreeFolderKeys,
  collectResultTreeLeaves,
  type ResultTreeEntry
} from '../src/shared/result-tree'

function entry(path: string, key = path): ResultTreeEntry<string> {
  return {
    key,
    path,
    name: path.split('/').filter(Boolean).pop() ?? path,
    isDirectory: false,
    item: key
  }
}

describe('buildResultTree', () => {
  it('同一資料夾的項目直接掛在根節點', () => {
    const root = buildResultTree([entry('/a/b.txt'), entry('/a/a.txt')])
    expect(root.folders).toHaveLength(0)
    expect(root.leaves.map((leaf) => leaf.name)).toEqual(['a.txt', 'b.txt'])
  })

  it('只顯示彼此不同的資料夾層級', () => {
    const root = buildResultTree([
      entry('/a/top.txt'),
      entry('/a/sub/one.txt'),
      entry('/a/sub/two.txt')
    ])
    expect(root.leaves.map((leaf) => leaf.name)).toEqual(['top.txt'])
    expect(root.folders.map((folder) => folder.name)).toEqual(['sub'])
    expect(root.folders[0].leaves.map((leaf) => leaf.name)).toEqual(['one.txt', 'two.txt'])
  })

  it('不同上層路徑各自展開為獨立資料夾', () => {
    const root = buildResultTree([entry('/a/sub/x.txt'), entry('/b/sub/y.txt')])
    expect(root.folders.map((folder) => folder.name)).toEqual(['a', 'b'])
    expect(collectResultTreeFolderKeys(root)).toEqual(['a', 'a/sub', 'b', 'b/sub'])
    expect(collectResultTreeLeaves(root).map((leaf) => leaf.name)).toEqual(['x.txt', 'y.txt'])
  })

  it('相同路徑在不同群組時各自保留一個葉節點', () => {
    const root = buildResultTree([
      entry('/a/x.txt', 'g1:/a/x.txt'),
      entry('/a/x.txt', 'g2:/a/x.txt')
    ])
    expect(root.leaves.map((leaf) => leaf.key)).toEqual(['g1:/a/x.txt', 'g2:/a/x.txt'])
  })

  it('可自訂葉節點排序', () => {
    const root = buildResultTree(
      [entry('/a/small.txt'), entry('/a/big.txt')],
      (left, right) => right.item.length - left.item.length
    )
    expect(root.leaves.map((leaf) => leaf.name)).toEqual(['small.txt', 'big.txt'])
  })

  it('空結果回傳空樹', () => {
    const root = buildResultTree([])
    expect(root.folders).toHaveLength(0)
    expect(root.leaves).toHaveLength(0)
    expect(collectResultTreeFolderKeys(root)).toEqual([])
  })
})
