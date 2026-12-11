import { describe, expect, it } from 'vitest'
import { buildRestoreCandidates } from '../src/main/restore-center'
import type { OperationLogEntry } from '../src/shared/types'

const DAY = 24 * 60 * 60 * 1000
const QUARANTINE_ROOT = '/Users/test/App/quarantine'

function makeEntry(overrides: Partial<OperationLogEntry> = {}): OperationLogEntry {
  return {
    id: 'log-1',
    batchId: 'batch-1',
    timestamp: Date.now(),
    action: 'quarantine',
    source: '/Users/test/Documents/a.txt',
    quarantinePath: `${QUARANTINE_ROOT}/batch-1/000-a.txt`,
    devicePath: '/',
    size: 10,
    status: 'success',
    ...overrides
  }
}

function existsIn(paths: string[]): (target: string) => Promise<boolean> {
  return async (target) => paths.includes(target)
}

const reader = ['/', '/Users/test/Documents', `${QUARANTINE_ROOT}/batch-1/000-a.txt`]

describe('buildRestoreCandidates', () => {
  it('隔離項目與原資料夾、裝置都在時可還原', async () => {
    const candidates = await buildRestoreCandidates([makeEntry()], {
      quarantineRoot: QUARANTINE_ROOT,
      retentionDays: 30,
      exists: existsIn(reader)
    })

    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      action: 'quarantine',
      source: '/Users/test/Documents/a.txt',
      currentPath: `${QUARANTINE_ROOT}/batch-1/000-a.txt`,
      available: true,
      reasons: []
    })
  })

  it('隔離項目被清除後標記不可還原', async () => {
    const candidates = await buildRestoreCandidates([makeEntry()], {
      quarantineRoot: QUARANTINE_ROOT,
      retentionDays: 30,
      exists: existsIn(['/', '/Users/test/Documents'])
    })

    expect(candidates[0].available).toBe(false)
    expect(candidates[0].reasons).toContain('隔離區項目已不存在')
  })

  it('原資料夾不存在或裝置離線時說明原因', async () => {
    const candidates = await buildRestoreCandidates(
      [makeEntry({ source: '/Volumes/USB/Photos/a.txt', devicePath: '/Volumes/USB' })],
      {
        quarantineRoot: QUARANTINE_ROOT,
        retentionDays: 30,
        exists: existsIn([`${QUARANTINE_ROOT}/batch-1/000-a.txt`])
      }
    )

    expect(candidates[0].available).toBe(false)
    expect(candidates[0].reasons).toEqual(['原資料夾不存在', '裝置未連接'])
  })

  it('超過保留期限的隔離項目不可還原', async () => {
    const now = Date.now()
    const candidates = await buildRestoreCandidates([makeEntry({ timestamp: now - 31 * DAY })], {
      quarantineRoot: QUARANTINE_ROOT,
      retentionDays: 30,
      now,
      exists: existsIn(reader)
    })

    expect(candidates[0].available).toBe(false)
    expect(candidates[0].reasons).toContain('已超過隔離區保留期限')
  })

  it('移動紀錄可反向還原，且不受保留期限影響', async () => {
    const now = Date.now()
    const candidates = await buildRestoreCandidates(
      [
        makeEntry({
          action: 'move',
          quarantinePath: undefined,
          destination: '/Volumes/USB/a.txt',
          timestamp: now - 90 * DAY
        })
      ],
      {
        quarantineRoot: QUARANTINE_ROOT,
        retentionDays: 30,
        now,
        exists: existsIn(['/', '/Users/test/Documents', '/Volumes/USB/a.txt'])
      }
    )

    expect(candidates[0].action).toBe('move')
    expect(candidates[0].currentPath).toBe('/Volumes/USB/a.txt')
    expect(candidates[0].available).toBe(true)
  })

  it('隔離路徑不在隔離區內時視為無效', async () => {
    const candidates = await buildRestoreCandidates([makeEntry({ quarantinePath: '/tmp/evil/a.txt' })], {
      quarantineRoot: QUARANTINE_ROOT,
      retentionDays: 30,
      exists: existsIn(['/', '/Users/test/Documents', '/tmp/evil/a.txt'])
    })

    expect(candidates[0].available).toBe(false)
    expect(candidates[0].reasons).toContain('隔離區路徑無效')
  })

  it('垃圾桶與永久刪除紀錄不會出現在復原清單', async () => {
    const candidates = await buildRestoreCandidates(
      [
        makeEntry({ id: 'a', action: 'trash' }),
        makeEntry({ id: 'b', action: 'permanent-delete' }),
        makeEntry({ id: 'c', status: 'restored' })
      ],
      { quarantineRoot: QUARANTINE_ROOT, retentionDays: 30, exists: existsIn(reader) }
    )

    expect(candidates).toEqual([])
  })
})
