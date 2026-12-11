import { describe, expect, it } from 'vitest'
import { buildHistoryCsv, quarantineExpired, restorableEntry } from '../src/shared/history'
import type { OperationLogEntry } from '../src/shared/types'

const DAY = 24 * 60 * 60 * 1000

function makeEntry(overrides: Partial<OperationLogEntry> = {}): OperationLogEntry {
  return {
    id: 'log-1',
    batchId: 'batch-1',
    timestamp: Date.now(),
    action: 'quarantine',
    source: '/Users/test/a.txt',
    quarantinePath: '/Users/test/App/quarantine/batch-1/000-a.txt',
    size: 10,
    status: 'success',
    ...overrides
  }
}

describe('restorableEntry', () => {
  it('隔離成功且有隔離路徑時可還原', () => {
    expect(restorableEntry(makeEntry())).toEqual({
      action: 'quarantine',
      currentPath: '/Users/test/App/quarantine/batch-1/000-a.txt'
    })
  })

  it('移動成功時可反向還原', () => {
    expect(
      restorableEntry(makeEntry({ action: 'move', quarantinePath: undefined, destination: '/Volumes/USB/a.txt' }))
    ).toEqual({ action: 'move', currentPath: '/Volumes/USB/a.txt' })
  })

  it('缺少隔離或目的路徑時不可還原', () => {
    expect(restorableEntry(makeEntry({ quarantinePath: undefined }))).toBeNull()
    expect(restorableEntry(makeEntry({ action: 'move' }))).toBeNull()
  })

  it('非成功狀態或垃圾桶紀錄不可還原', () => {
    expect(restorableEntry(makeEntry({ status: 'failed' }))).toBeNull()
    expect(restorableEntry(makeEntry({ action: 'trash' }))).toBeNull()
  })
})

describe('quarantineExpired', () => {
  it('超過保留期限的隔離項目視為到期', () => {
    const now = Date.now()
    expect(quarantineExpired(makeEntry({ timestamp: now - 31 * DAY }), 30, now)).toBe(true)
    expect(quarantineExpired(makeEntry({ timestamp: now - 29 * DAY }), 30, now)).toBe(false)
  })

  it('移動紀錄不受隔離區保留期限影響', () => {
    const now = Date.now()
    const entry = makeEntry({ action: 'move', destination: '/Volumes/USB/a.txt', timestamp: now - 90 * DAY })
    expect(quarantineExpired(entry, 30, now)).toBe(false)
  })
})

describe('buildHistoryCsv', () => {
  it('輸出表頭與資料列，含逗號、引號與換行的欄位會正確轉義', () => {
    const csv = buildHistoryCsv([
      makeEntry({
        source: '/Users/test/a,b.txt',
        message: '含"引號"\n與換行',
        size: 1234,
        devicePath: '/'
      }),
      makeEntry({
        id: 'log-2',
        action: 'move',
        quarantinePath: undefined,
        destination: '/Volumes/USB/a.txt',
        status: 'restored',
        restoredTo: '/Users/test/restored/a.txt'
      })
    ])
    const lines = csv.trimEnd().split('\r\n')

    expect(lines[0]).toBe('時間,操作,來源路徑,目的路徑,大小(bytes),狀態,裝置,備註')
    expect(lines[1]).toContain('"/Users/test/a,b.txt"')
    expect(lines[1]).toContain('"含""引號""\n與換行"')
    expect(lines[1]).toContain('1234')
    expect(lines[2]).toContain('移動')
    expect(lines[2]).toContain('/Volumes/USB/a.txt')
    expect(lines[2]).toContain('已還原')
  })
})
