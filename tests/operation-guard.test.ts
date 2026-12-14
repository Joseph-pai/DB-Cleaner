import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { lstat, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hashFile } from '../src/main/compare-engine'
import { verifyOperationGuard } from '../src/main/operation-guard'
import { snapshotQuickFolder } from '../src/main/quick-folder-differences'
import type { OperationGuardItem } from '../src/shared/types'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-guard-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function describeItem(path: string): Promise<OperationGuardItem> {
  const info = await stat(path)
  return {
    path,
    isDirectory: info.isDirectory(),
    size: info.isDirectory() ? null : info.size,
    mtime: info.mtimeMs,
    hash: info.isDirectory() ? undefined : await hashFile(path)
  }
}

describe('verifyOperationGuard', () => {
  it('未變更時通過', async () => {
    const keep = join(root, 'keep.txt')
    const duplicate = join(root, 'copy.txt')
    await writeFile(keep, 'same')
    await writeFile(duplicate, 'same')

    const guard = { items: [await describeItem(duplicate)], keeps: [await describeItem(keep)] }
    await expect(verifyOperationGuard(guard, [duplicate])).resolves.toBeUndefined()
  })

  it('未提供內容雜湊時仍允許清理', async () => {
    const duplicate = join(root, 'copy.txt')
    await writeFile(duplicate, 'same')
    const item = await describeItem(duplicate)
    item.hash = undefined

    await expect(verifyOperationGuard({ items: [item], keeps: [] }, [duplicate])).resolves.toBeUndefined()
  })

  it('名稱分組鍵不會被誤作 SHA-256', async () => {
    const duplicate = join(root, 'copy.txt')
    await writeFile(duplicate, 'same')
    const item = await describeItem(duplicate)
    item.hash = 'name:copy.txt'

    await expect(verifyOperationGuard({ items: [item], keeps: [] }, [duplicate])).resolves.toBeUndefined()
  })

  it('主要保留位於清理範圍內時阻擋', async () => {
    const folder = join(root, 'folder')
    await mkdir(folder)
    const keep = join(folder, 'keep.txt')
    await writeFile(keep, 'same')

    const guard = { items: [], keeps: [await describeItem(keep)] }
    await expect(verifyOperationGuard(guard, [folder])).rejects.toThrow('主要保留項目位於清理範圍內')
  })

  it('檔案內容變更時阻擋（即使大小與時間相同）', async () => {
    const keep = join(root, 'keep.txt')
    const duplicate = join(root, 'copy.txt')
    await writeFile(keep, 'same')
    await writeFile(duplicate, 'aaaa')
    const original = await describeItem(duplicate)

    await writeFile(duplicate, 'bbbb')
    const info = await stat(duplicate)
    await utimes(duplicate, info.atime, new Date(original.mtime))
    const guard = {
      items: [{ ...original, size: info.size, mtime: (await stat(duplicate)).mtimeMs }],
      keeps: [await describeItem(keep)]
    }

    await expect(verifyOperationGuard(guard, [duplicate])).rejects.toThrow('檔案內容已變更')
  })

  it('項目消失時阻擋', async () => {
    const keep = join(root, 'keep.txt')
    const duplicate = join(root, 'copy.txt')
    await writeFile(keep, 'same')
    await writeFile(duplicate, 'same')
    const guard = { items: [await describeItem(duplicate)], keeps: [await describeItem(keep)] }

    await rm(duplicate)
    await expect(verifyOperationGuard(guard, [duplicate])).rejects.toThrow('項目已不存在')
  })

  it('檔案大小變更時阻擋', async () => {
    const keep = join(root, 'keep.txt')
    const duplicate = join(root, 'copy.txt')
    await writeFile(keep, 'same')
    await writeFile(duplicate, 'same')
    const guard = { items: [await describeItem(duplicate)], keeps: [await describeItem(keep)] }

    await writeFile(duplicate, 'same but longer')
    await expect(verifyOperationGuard(guard, [duplicate])).rejects.toThrow('檔案大小已變更')
  })

  it('資料夾僅檢查存在與類型', async () => {
    const keep = join(root, 'keep.txt')
    const folder = join(root, 'folder')
    await mkdir(folder)
    await writeFile(join(folder, 'a.txt'), 'a')
    await writeFile(keep, 'same')
    const guard = { items: [await describeItem(folder)], keeps: [await describeItem(keep)] }

    await expect(verifyOperationGuard(guard, [folder])).resolves.toBeUndefined()
    expect((await lstat(folder)).isDirectory()).toBe(true)
  })

  it('快速清理提供資料夾快照時，內容變更會阻擋删除', async () => {
    const folder = join(root, 'folder')
    await mkdir(folder)
    await writeFile(join(folder, 'a.txt'), 'a')
    const item = await describeItem(folder)
    item.treeHash = (await snapshotQuickFolder(folder)).hash
    await expect(verifyOperationGuard({ items: [item], keeps: [] }, [folder])).resolves.toBeUndefined()

    await writeFile(join(folder, 'new.txt'), 'new')
    await expect(verifyOperationGuard({ items: [item], keeps: [] }, [folder])).rejects.toThrow('資料夾內容已變更')
  })

  it('沒有 guard 時不做事', async () => {
    await expect(verifyOperationGuard(undefined, [join(root, 'missing')])).resolves.toBeUndefined()
  })
})
