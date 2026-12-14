import { describe, expect, it } from 'vitest'
import type { CompareGroup, CompareItem } from '../src/shared/types'
import { validateCompareSelection } from '../src/shared/compare-selection'
import {
  buildQuickCleanGuard,
  filterQuickCleanGroups,
  quickCleanFileEntry,
  quickCleanSelectedPaths,
  setQuickCleanVisibleSelection,
  updateQuickCleanGroupsAfterOperation
} from '../src/shared/quick-clean'

function item(path: string, directory = false): CompareItem {
  const physicalId = path
  return {
    path,
    realPath: path,
    physicalId,
    name: path.split('/').pop() ?? path,
    size: 100,
    mtime: 123,
    isDirectory: directory,
    side: 'source',
    members: [{ relativePath: 'file.txt', size: 100, hash: '', physicalId }]
  }
}

function group(id: string, items: CompareItem[], hash = 'name:backup.txt'): CompareGroup {
  return {
    id,
    kind: items[0]?.isDirectory ? 'folder' : 'file',
    hash,
    size: 100,
    nameDiffers: false,
    items
  }
}

describe('quick cleanup selection', () => {
  it('三份副本選擇保留一份後，只將另外兩份列入清理', () => {
    const groups = [group('g', [item('/one/backup.txt'), item('/two/backup.txt'), item('/three/backup.txt')])]
    const keeps = { g: '/one/backup.txt' }
    const selected = quickCleanSelectedPaths(groups, ['g'], keeps)

    expect(selected).toEqual(['/two/backup.txt', '/three/backup.txt'])
    expect(validateCompareSelection(groups, keeps, selected).valid).toBe(true)
    const guard = buildQuickCleanGuard(groups, keeps, selected)
    expect(guard.items.map((entry) => entry.path)).toEqual(selected)
    expect(guard.keeps.map((entry) => entry.path)).toEqual(['/one/backup.txt'])
    expect(guard.items.every((entry) => entry.hash === undefined)).toBe(true)
  })

  it('未選保留份時會選到整組，但現有安全驗證會阻擋清理', () => {
    const groups = [group('g', [item('/one/backup.txt'), item('/two/backup.txt')])]
    const selected = quickCleanSelectedPaths(groups, ['g'], {})

    expect(selected).toHaveLength(2)
    expect(validateCompareSelection(groups, {}, selected).valid).toBe(false)
  })

  it('只建立已選群組的复核資料，詳細模式保留 SHA-256', () => {
    const hash = 'a'.repeat(64)
    const first = group('one', [item('/a/note.txt'), item('/b/note.txt')], hash)
    const second = group('two', [item('/c/other.txt'), item('/d/other.txt')], hash)
    const selected = quickCleanSelectedPaths([first, second], ['one'], { one: '/a/note.txt' })

    const guard = buildQuickCleanGuard([first, second], { one: '/a/note.txt', two: '/c/other.txt' }, selected)
    expect(guard.items).toHaveLength(1)
    expect(guard.items[0]).toMatchObject({ path: '/b/note.txt', hash, size: 100, mtime: 123 })
    expect(guard.keeps.map((entry) => entry.path)).toEqual(['/a/note.txt'])
  })

  it('轉換檔案與資料夾刪除項目時保留正確容量與類型', () => {
    expect(quickCleanFileEntry(item('/backup/photo.jpg'))).toMatchObject({
      name: 'photo.jpg',
      isDirectory: false,
      size: 100,
      ext: 'jpg'
    })
    expect(quickCleanFileEntry(item('/backup/photos', true))).toMatchObject({
      name: 'photos',
      isDirectory: true,
      size: null,
      ext: ''
    })
  })

  it('類型篩選只改變可見群組，全選與清除不影響隱藏群組的已選狀態', () => {
    const files = group('files', [item('/a/note.txt'), item('/b/note.txt')])
    const folders = group('folders', [item('/a/photos', true), item('/b/photos', true)])
    const groups = [files, folders]

    expect(filterQuickCleanGroups(groups, 'file').map((entry) => entry.id)).toEqual(['files'])
    expect(filterQuickCleanGroups(groups, 'folder').map((entry) => entry.id)).toEqual(['folders'])
    expect(filterQuickCleanGroups(groups, 'all')).toHaveLength(2)

    const withVisible = setQuickCleanVisibleSelection([files], ['folders'], true)
    expect(withVisible).toEqual(['folders', 'files'])
    expect(setQuickCleanVisibleSelection([files], withVisible, false)).toEqual(['folders'])
  })

  it('部分删除失敗時保留該組的失敗副本與保留份，全部成功後才移除群組', () => {
    const folders = group('folders', [
      item('/keep/photos', true),
      item('/done/photos', true),
      item('/failed/photos', true)
    ])
    const keeps = { folders: '/keep/photos' }
    const partial = updateQuickCleanGroupsAfterOperation(
      [folders],
      ['folders'],
      keeps,
      ['/done/photos']
    )
    expect(partial.completedGroupIds).toEqual([])
    expect(partial.groups[0].items.map((entry) => entry.path)).toEqual(['/keep/photos', '/failed/photos'])

    const completed = updateQuickCleanGroupsAfterOperation(
      partial.groups,
      ['folders'],
      keeps,
      ['/failed/photos']
    )
    expect(completed.groups).toEqual([])
    expect(completed.completedGroupIds).toEqual(['folders'])
  })

  it('資料夾分析快照雜湊會加入待清理項與保留項的删除 guard', () => {
    const folders = group('folders', [item('/a/photos', true), item('/b/photos', true)])
    const hashes = { '/a/photos': 'a'.repeat(64), '/b/photos': 'b'.repeat(64) }
    const guard = buildQuickCleanGuard([folders], { folders: '/a/photos' }, ['/b/photos'], hashes)

    expect(guard.items[0].treeHash).toBe('b'.repeat(64))
    expect(guard.keeps[0].treeHash).toBe('a'.repeat(64))
  })
})
