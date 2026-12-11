import { describe, expect, it } from 'vitest'
import {
  compareSelectionState,
  selectionPaths,
  toggleCompareSelection,
  type CompareSelectionEntry
} from '../src/shared/compare-tree'

describe('compareSelectionState', () => {
  it('自己或父層被選時為 full，只有子項目被選時為 partial', () => {
    const selection: CompareSelectionEntry[] = [{ path: '/Volumes/Photos', isDirectory: true }]

    expect(compareSelectionState(selection, '/Volumes/Photos')).toBe('full')
    expect(compareSelectionState(selection, '/Volumes/Photos/2024')).toBe('full')
    expect(compareSelectionState(selection, '/Volumes')).toBe('partial')
    expect(compareSelectionState(selection, '/Volumes/Music')).toBe('none')
  })

  it('避免 /foo 誤配 /foobar', () => {
    const selection: CompareSelectionEntry[] = [{ path: '/Volumes/foo', isDirectory: true }]
    expect(compareSelectionState(selection, '/Volumes/foobar')).toBe('none')
  })
})

describe('toggleCompareSelection', () => {
  it('勾選資料夾會移除其下已選的子項目', () => {
    const selection: CompareSelectionEntry[] = [
      { path: '/Volumes/Photos/2024', isDirectory: true },
      { path: '/Volumes/Music', isDirectory: true }
    ]

    expect(selectionPaths(toggleCompareSelection(selection, '/Volumes/Photos', true))).toEqual([
      '/Volumes/Music',
      '/Volumes/Photos'
    ])
  })

  it('取消勾選資料夾會移除父層選擇', () => {
    const selection: CompareSelectionEntry[] = [{ path: '/Volumes/Photos', isDirectory: true }]
    expect(toggleCompareSelection(selection, '/Volumes/Photos/2024', true)).toEqual([])
  })

  it('可勾選單一檔案作為參考檔案', () => {
    const selection = toggleCompareSelection([], '/Volumes/Photos/a.jpg', false)
    expect(selection).toEqual([{ path: '/Volumes/Photos/a.jpg', isDirectory: false }])
    expect(compareSelectionState(selection, '/Volumes/Photos/a.jpg')).toBe('full')
  })
})
