import { describe, expect, it } from 'vitest'
import type { CompareItem } from '../src/shared/types'
import { buildCleanupPlan, hasExtraContent, joinChildPath } from '../src/shared/cleanup-plan'

function folder(overrides: Partial<CompareItem> = {}): CompareItem {
  return {
    path: '/Volumes/JOHNNY/photos',
    realPath: '/Volumes/JOHNNY/photos',
    physicalId: 'folder-1',
    name: 'photos',
    size: 0,
    mtime: 0,
    isDirectory: true,
    side: 'target',
    members: [
      { relativePath: 'a.jpg', size: 10, hash: 'h1', physicalId: 'p1' },
      { relativePath: 'raw/b.jpg', size: 20, hash: 'h2', physicalId: 'p2' }
    ],
    ...overrides
  }
}

describe('buildCleanupPlan', () => {
  it('沒有額外內容的資料夾整批刪除', () => {
    const plan = buildCleanupPlan([folder()], {})
    expect(plan.deleteEntries.map((entry) => entry.path)).toEqual(['/Volumes/JOHNNY/photos'])
    expect(plan.movePaths).toEqual([])
  })

  it('保留：只刪除與來源相符的成員檔案', () => {
    const item = folder({
      ignoredFiles: 2,
      ignoredBytes: 30,
      ignoredItems: [
        { path: '/Volumes/JOHNNY/photos/.DS_Store', size: 10, isDirectory: false },
        { path: '/Volumes/JOHNNY/photos/cache', size: 20, isDirectory: true }
      ]
    })
    const plan = buildCleanupPlan([item], { [item.path]: 'keep' })

    expect(plan.deleteEntries.map((entry) => entry.path)).toEqual([
      '/Volumes/JOHNNY/photos/a.jpg',
      '/Volumes/JOHNNY/photos/raw/b.jpg'
    ])
    expect(plan.deleteEntries.every((entry) => !entry.isDirectory)).toBe(true)
    expect(plan.movePaths).toEqual([])
  })

  it('刪除：整個資料夾連同額外內容一起刪除', () => {
    const item = folder({ ignoredFiles: 1, ignoredBytes: 10 })
    const plan = buildCleanupPlan([item], { [item.path]: 'delete' })

    expect(plan.deleteEntries).toHaveLength(1)
    expect(plan.deleteEntries[0]).toMatchObject({ path: item.path, isDirectory: true })
    expect(plan.movePaths).toEqual([])
  })

  it('搬移：列出額外內容並只刪除相符成員', () => {
    const item = folder({
      ignoredFiles: 1,
      ignoredBytes: 10,
      ignoredItems: [{ path: '/Volumes/JOHNNY/photos/.DS_Store', size: 10, isDirectory: false }]
    })
    const plan = buildCleanupPlan([item], { [item.path]: 'move' })

    expect(plan.movePaths).toEqual(['/Volumes/JOHNNY/photos/.DS_Store'])
    expect(plan.deleteEntries).toHaveLength(2)
  })

  it('未指定選擇時預設保留額外內容', () => {
    const item = folder({ ignoredFiles: 1, ignoredBytes: 10 })
    const plan = buildCleanupPlan([item], {})

    expect(plan.deleteEntries).toHaveLength(2)
    expect(plan.movePaths).toEqual([])
  })

  it('hasExtraContent 只針對有額外項目的資料夾', () => {
    expect(hasExtraContent(folder())).toBe(false)
    expect(hasExtraContent(folder({ ignoredFiles: 1 }))).toBe(true)
    expect(hasExtraContent(folder({ isDirectory: false, ignoredFiles: 1 }))).toBe(false)
  })
})

describe('joinChildPath', () => {
  it('沿用父路徑分隔符', () => {
    expect(joinChildPath('/a/b/', 'c/d')).toBe('/a/b/c/d')
    expect(joinChildPath('C:\\a\\b', 'c\\d')).toBe('C:\\a\\b\\c\\d')
  })
})
