import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { access, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pruneThumbnailCache } from '../src/main/media-cache'

let directory = ''

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'db-cleaner-thumbnails-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

async function createCacheFile(name: string, contents: string, mtimeSeconds: number): Promise<void> {
  const path = join(directory, name)
  await writeFile(path, contents)
  await utimes(path, mtimeSeconds, mtimeSeconds)
}

describe('pruneThumbnailCache', () => {
  it('超過檔案數時刪除最久未使用的 PNG，保留其他檔案', async () => {
    await createCacheFile('old.png', 'old', 1000)
    await createCacheFile('new.png', 'new', 2000)
    await createCacheFile('keep.json', '{}', 500)

    await pruneThumbnailCache(directory, 1024, 1)

    await expect(access(join(directory, 'old.png'))).rejects.toThrow()
    await expect(access(join(directory, 'new.png'))).resolves.toBeUndefined()
    await expect(access(join(directory, 'keep.json'))).resolves.toBeUndefined()
  })

  it('超過容量時由最舊快取開始清理', async () => {
    await createCacheFile('old.png', '12345', 1000)
    await createCacheFile('new.png', '1234567', 2000)

    await pruneThumbnailCache(directory, 8, 10)

    expect(await readdir(directory)).toEqual(['new.png'])
  })

  it('未超過限制時不刪除，不存在目錄可直接略過', async () => {
    await createCacheFile('one.png', '123', 1000)
    await pruneThumbnailCache(directory, 3, 1)
    expect(await readdir(directory)).toEqual(['one.png'])
    await expect(pruneThumbnailCache(join(directory, 'missing'))).resolves.toBeUndefined()
  })
})
