import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { access, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { purgeExpiredQuarantine } from '../src/main/quarantine'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-quarantine-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('purgeExpiredQuarantine', () => {
  it('只移除超過保留期限的批次', async () => {
    const now = Date.now()
    const oldBatch = join(root, 'old-batch')
    const newBatch = join(root, 'new-batch')
    await mkdir(oldBatch)
    await mkdir(newBatch)
    await writeFile(join(oldBatch, 'file.txt'), 'old')
    await writeFile(join(newBatch, 'file.txt'), 'new')
    const old = new Date(now - 40 * 24 * 60 * 60 * 1000)
    await utimes(oldBatch, old, old)

    const removed = await purgeExpiredQuarantine(root, 30, now)

    expect(removed).toEqual(['old-batch'])
    await expect(access(oldBatch)).rejects.toThrow()
    await expect(access(join(newBatch, 'file.txt'))).resolves.toBeUndefined()
  })

  it('隔離區不存在時回傳空陣列', async () => {
    expect(await purgeExpiredQuarantine(join(root, 'missing'), 30)).toEqual([])
  })
})
