import { describe, expect, it } from 'vitest'
import { groupSortTime, sortCompareGroups } from '../src/shared/compare-sort'
import type { CompareGroup, CompareItem } from '../src/shared/types'

function item(path: string, mtime: number): CompareItem {
  return {
    name: path.split('/').pop() ?? path,
    path,
    realPath: path,
    physicalId: path,
    isDirectory: false,
    side: 'source',
    size: 10,
    mtime,
    ignoredFiles: 0,
    ignoredBytes: 0,
    members: []
  }
}

function group(id: string, size: number, mtimes: number[]): CompareGroup {
  return {
    id,
    kind: 'file',
    hash: id,
    size,
    nameDiffers: false,
    items: mtimes.map((mtime, index) => item(`/data/${id}-${index}.bin`, mtime))
  }
}

describe('sortCompareGroups', () => {
  const groups = [group('a', 100, [1000]), group('b', 300, [5000]), group('c', 200, [3000, 9000])]

  it('預設依容量由大到小', () => {
    expect(sortCompareGroups(groups.map((g) => ({ group: g })), 'size').map((e) => e.group.id)).toEqual([
      'b',
      'c',
      'a'
    ])
  })

  it('日期以群組內最新 mtime 排序', () => {
    const entries = groups.map((g) => ({ group: g }))
    expect(sortCompareGroups(entries, 'date-desc').map((e) => e.group.id)).toEqual(['c', 'b', 'a'])
    expect(sortCompareGroups(entries, 'date-asc').map((e) => e.group.id)).toEqual(['a', 'b', 'c'])
    expect(groupSortTime(groups[2])).toBe(9000)
  })

  it('名稱排序不影響原始陣列', () => {
    const entries = groups.map((g) => ({ group: g }))
    expect(sortCompareGroups(entries, 'name').map((e) => e.group.id)).toEqual(['a', 'b', 'c'])
    expect(entries.map((e) => e.group.id)).toEqual(['a', 'b', 'c'])
  })
})
