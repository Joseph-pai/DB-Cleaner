import { describe, expect, it } from 'vitest'
import { isPathSelected, pathSelectionState, togglePathSelection } from '../src/shared/selection'

describe('階層式選取', () => {
  it('勾選資料夾會連同子項視為已選', () => {
    const next = togglePathSelection([], [], '/Volumes/Photos')
    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos')).toBe('full')
    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos/2024/a.jpg')).toBe('full')
    expect(isPathSelected(next.includes, next.excludes, '/Volumes/Music')).toBe(false)
  })

  it('已勾選父層時取消子項只排除該子樹', () => {
    const selected = togglePathSelection([], [], '/Volumes/Photos')
    const next = togglePathSelection(selected.includes, selected.excludes, '/Volumes/Photos/2024')

    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos/2024')).toBe('none')
    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos/2025')).toBe('full')
    expect(next.includes).toEqual(['/Volumes/Photos'])
  })

  it('再次勾選被排除的子項會重新納入', () => {
    const selected = togglePathSelection([], [], '/Volumes/Photos')
    const excluded = togglePathSelection(selected.includes, selected.excludes, '/Volumes/Photos/2024')
    const restored = togglePathSelection(excluded.includes, excluded.excludes, '/Volumes/Photos/2024')

    expect(restored.excludes).toEqual([])
    expect(pathSelectionState(restored.includes, restored.excludes, '/Volumes/Photos/2024')).toBe('full')
  })

  it('只有子項被選時父層為部分選取', () => {
    const next = togglePathSelection([], [], '/Volumes/Photos/2024/a.jpg')
    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos')).toBe('partial')
    expect(pathSelectionState(next.includes, next.excludes, '/Volumes/Photos/2024/a.jpg')).toBe('full')
  })

  it('勾選父層會清除其下既有的子項選取與排除', () => {
    const child = togglePathSelection([], [], '/Volumes/Photos/2024')
    const next = togglePathSelection(child.includes, child.excludes, '/Volumes/Photos')
    expect(next).toEqual({ includes: ['/Volumes/Photos'], excludes: [] })
  })

  it('直接取消明確勾選的根路徑會一併清除其排除清單', () => {
    const selected = togglePathSelection([], [], '/Volumes/Photos')
    const excluded = togglePathSelection(selected.includes, selected.excludes, '/Volumes/Photos/2024')
    const cleared = togglePathSelection(excluded.includes, excluded.excludes, '/Volumes/Photos')

    expect(cleared).toEqual({ includes: [], excludes: [] })
  })
})
