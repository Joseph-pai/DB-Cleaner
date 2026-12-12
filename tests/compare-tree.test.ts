import { describe, expect, it } from 'vitest'
import {
  compareSelectionState,
  selectionPaths,
  toggleCompareSelection,
  emptyCompareSelection,
  type CompareSelection
} from '../src/shared/compare-tree'

describe('compareSelectionState', () => {
  it('自己或父層被選時為 full，只有子項目被選時為 partial', () => {
    const selection: CompareSelection = { includes: [{ path: '/Volumes/Photos', isDirectory: true }], excludes: [] }

    expect(compareSelectionState(selection, '/Volumes/Photos')).toBe('full')
    expect(compareSelectionState(selection, '/Volumes/Photos/2024')).toBe('full')
    expect(compareSelectionState(selection, '/Volumes')).toBe('partial')
    expect(compareSelectionState(selection, '/Volumes/Music')).toBe('none')
  })

  it('避免 /foo 誤配 /foobar', () => {
    const selection: CompareSelection = { includes: [{ path: '/Volumes/foo', isDirectory: true }], excludes: [] }
    expect(compareSelectionState(selection, '/Volumes/foobar')).toBe('none')
  })

  it('被 excludes 涵蓋的路徑為 none', () => {
    const selection: CompareSelection = {
      includes: [{ path: '/Volumes/Photos', isDirectory: true }],
      excludes: ['/Volumes/Photos/2024']
    }
    expect(compareSelectionState(selection, '/Volumes/Photos/2024')).toBe('none')
    expect(compareSelectionState(selection, '/Volumes/Photos/2024/sub')).toBe('none')
    expect(compareSelectionState(selection, '/Volumes/Photos/2025')).toBe('full')
  })

  it('頂層裝置節點不因子孫被勾選而顯示半選', () => {
    const selection: CompareSelection = { includes: [{ path: '/Volumes/JOHNNY', isDirectory: true }], excludes: [] }

    expect(compareSelectionState(selection, '/', false)).toBe('none')
    expect(compareSelectionState(selection, '/Volumes', false)).toBe('none')
    expect(compareSelectionState(selection, '/Volumes/JOHNNY', false)).toBe('full')
  })
})

describe('toggleCompareSelection', () => {
  it('勾選資料夾會移除其下已選的子項目', () => {
    const selection: CompareSelection = {
      includes: [
        { path: '/Volumes/Photos/2024', isDirectory: true },
        { path: '/Volumes/Music', isDirectory: true }
      ],
      excludes: []
    }

    expect(selectionPaths(toggleCompareSelection(selection, '/Volumes/Photos', true))).toEqual([
      '/Volumes/Music',
      '/Volumes/Photos'
    ])
  })

  it('點擊父層下的子項只排除該子項，其父層仍選取', () => {
    const selection: CompareSelection = { includes: [{ path: '/Volumes/Photos', isDirectory: true }], excludes: [] }
    const next = toggleCompareSelection(selection, '/Volumes/Photos/2024', true)
    expect(next.includes).toEqual([{ path: '/Volumes/Photos', isDirectory: true }])
    expect(next.excludes).toEqual(['/Volumes/Photos/2024'])
    expect(compareSelectionState(next, '/Volumes/Photos/2024')).toBe('none')
    expect(compareSelectionState(next, '/Volumes/Photos/2025')).toBe('full')
  })

  it('再次點擊被排除的子項可重新納入', () => {
    const selection: CompareSelection = {
      includes: [{ path: '/Volumes/Photos', isDirectory: true }],
      excludes: ['/Volumes/Photos/2024']
    }
    const next = toggleCompareSelection(selection, '/Volumes/Photos/2024', true)
    expect(next.excludes).toEqual([])
    expect(compareSelectionState(next, '/Volumes/Photos/2024')).toBe('full')
  })

  it('直接點擊已選取的根節點會取消選取', () => {
    const selection: CompareSelection = { includes: [{ path: '/Volumes/Photos', isDirectory: true }], excludes: [] }
    const next = toggleCompareSelection(selection, '/Volumes/Photos', true)
    expect(next).toEqual(emptyCompareSelection)
  })

  it('可勾選單一檔案作為參考檔案', () => {
    const selection = toggleCompareSelection(emptyCompareSelection, '/Volumes/Photos/a.jpg', false)
    expect(selection.includes).toEqual([{ path: '/Volumes/Photos/a.jpg', isDirectory: false }])
    expect(compareSelectionState(selection, '/Volumes/Photos/a.jpg')).toBe('full')
  })

  it('勾選外接磁碟後，本機磁碟仍為未勾選', () => {
    const selection = toggleCompareSelection(emptyCompareSelection, '/Volumes/JOHNNY', true)
    expect(compareSelectionState(selection, '/', false)).toBe('none')
    expect(compareSelectionState(selection, '/Volumes/JOHNNY', false)).toBe('full')
  })
})
