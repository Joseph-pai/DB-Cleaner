import { describe, expect, it } from 'vitest'
import { restoreConflictAction } from '../src/shared/restore'

describe('restoreConflictAction', () => {
  it('目的地沒有同名項目時直接還原', () => {
    expect(restoreConflictAction(false)).toBe('direct')
    expect(restoreConflictAction(false, 'replace')).toBe('direct')
  })

  it('同名時預設改名保留兩份', () => {
    expect(restoreConflictAction(true)).toBe('unique')
  })

  it('選擇取代時先備份現有項目', () => {
    expect(restoreConflictAction(true, 'replace')).toBe('backup')
    expect(restoreConflictAction(true, 'rename')).toBe('unique')
  })
})
