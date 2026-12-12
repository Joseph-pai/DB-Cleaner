import { describe, expect, it } from 'vitest'
import type { CompareGroup, CompareItem } from '../src/shared/types'
import { validateCompareSelection } from '../src/shared/compare-selection'

function item(path: string, physicalId: string, directory = false): CompareItem {
  return {
    path,
    realPath: path,
    physicalId,
    name: path.split('/').pop() ?? path,
    size: 100,
    mtime: 0,
    isDirectory: directory,
    side: 'source',
    members: [{ relativePath: 'file.txt', size: 100, hash: 'hash', physicalId }]
  }
}

function group(id: string, items: CompareItem[]): CompareGroup {
  return { id, kind: 'file', hash: 'hash', size: 100, nameDiffers: false, items }
}

describe('validateCompareSelection', () => {
  it('必須手動指定主要保留後才能清理其他份', () => {
    const groups = [group('g', [item('/a', 'a'), item('/b', 'b')])]

    expect(validateCompareSelection(groups, {}, ['/b']).valid).toBe(false)
    const valid = validateCompareSelection(groups, { g: '/a' }, ['/b'])
    expect(valid.valid).toBe(true)
    expect(valid.selectedBytes).toBe(100)
  })

  it('硬性阻擋主要保留被勾選或整組全選', () => {
    const groups = [group('g', [item('/a', 'a'), item('/b', 'b')])]

    expect(validateCompareSelection(groups, { g: '/a' }, ['/a', '/b']).valid).toBe(false)
    expect(validateCompareSelection(groups, { g: '/a' }, ['/a']).valid).toBe(false)
  })

  it('跨群組同一實體不可全部清理，容量以實體去重', () => {
    const groups = [
      group('g1', [item('/a', 'shared'), item('/b', 'b')]),
      group('g2', [item('/alias', 'shared'), item('/c', 'c')])
    ]

    const blocked = validateCompareSelection(groups, { g1: '/b', g2: '/c' }, ['/a', '/alias'])
    expect(blocked.valid).toBe(false)
    expect(blocked.errors.some((error) => error.includes('實體檔案'))).toBe(true)
    expect(blocked.selectedBytes).toBe(100)
  })

  it('目標側群組共用同一實體時不阻擋（來源副本不在清單中）', () => {
    const first = { ...item('/t/a', 'shared'), side: 'target' as const }
    const second = { ...item('/t/b', 'shared'), side: 'target' as const }
    const groups = [group('g1', [first]), group('g2', [second])]

    const result = validateCompareSelection(groups, {}, ['/t/a', '/t/b'])

    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('未勾選清理的群組不需要先指定主要保留', () => {
    const groups = [group('g1', [item('/a', 'a'), item('/b', 'b')]), group('g2', [item('/c', 'c'), item('/d', 'd')])]

    const result = validateCompareSelection(groups, { g1: '/a' }, ['/b'])

    expect(result.valid).toBe(true)
    expect(result.invalidGroups).toEqual([])
    expect(result.selectedBytes).toBe(100)
  })

  it('選取父資料夾時，子項目也視為會被清理', () => {
    const parent = item('/parent', 'parent', true)
    parent.members = [{ relativePath: 'child/file.txt', size: 100, hash: 'hash', physicalId: 'child' }]
    const child = item('/parent/child', 'child')
    const childCopy = item('/copy', 'copy')
    const groups = [group('folder', [parent, item('/other', 'other', true)]), group('file', [child, childCopy])]

    const result = validateCompareSelection(groups, { folder: '/other', file: '/copy' }, ['/parent'])

    expect(result.valid).toBe(false)
    expect(result.invalidGroups).toContain('file')
  })
})
