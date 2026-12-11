import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createFolder,
  moveItems,
  quarantineItem,
  restoreQuarantined,
  uniqueDestination
} from '../src/main/file-operations'

let root = ''
let source = ''
let destination = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-ops-'))
  source = join(root, 'source')
  destination = join(root, 'destination')
  await mkdir(source)
  await mkdir(destination)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createFolder', () => {
  it('建立資料夾並驗證名稱', async () => {
    const created = await createFolder(destination, '  新資料夾  ')
    expect(created).toBe(join(destination, '新資料夾'))
    await expect(createFolder(destination, '新資料夾')).rejects.toThrow()
    await expect(createFolder(destination, '../escape')).rejects.toThrow('路徑分隔符')
  })
})

describe('moveItems', () => {
  it('移動檔案並保留內容', async () => {
    const file = join(source, 'report.txt')
    await writeFile(file, '重要內容')
    const results = await moveItems([file], destination, 'rename')

    expect(results[0].status).toBe('success')
    await expect(readFile(join(destination, 'report.txt'), 'utf8')).resolves.toBe('重要內容')
    await expect(readFile(file, 'utf8')).rejects.toThrow()
  })

  it('同名衝突可略過或自動改名', async () => {
    const file = join(source, 'a.txt')
    await writeFile(file, 'new')
    await writeFile(join(destination, 'a.txt'), 'old')

    const skipped = await moveItems([file], destination, 'skip')
    expect(skipped[0].status).toBe('skipped')
    await expect(readFile(file, 'utf8')).resolves.toBe('new')

    const renamed = await moveItems([file], destination, 'rename')
    expect(renamed[0].status).toBe('success')
    expect(renamed[0].destination).toBe(join(destination, 'a (1).txt'))
    await expect(readFile(join(destination, 'a.txt'), 'utf8')).resolves.toBe('old')
    await expect(readFile(join(destination, 'a (1).txt'), 'utf8')).resolves.toBe('new')
  })

  it('覆蓋會先備份目的地，成功後才替換', async () => {
    const file = join(source, 'a.txt')
    await writeFile(file, 'new')
    await writeFile(join(destination, 'a.txt'), 'old')
    const backupDir = join(root, 'backup')
    await mkdir(backupDir)

    const results = await moveItems([file], destination, 'overwrite', {
      backupOverwrite: async (target) => {
        const backup = join(backupDir, 'a.txt')
        await rename(target, backup)
        return backup
      }
    })

    expect(results[0].status).toBe('success')
    await expect(readFile(join(destination, 'a.txt'), 'utf8')).resolves.toBe('new')
    await expect(readFile(join(backupDir, 'a.txt'), 'utf8')).resolves.toBe('old')
  })

  it('沒有備份機制時拒絕覆蓋並保留目的地原檔', async () => {
    const file = join(source, 'a.txt')
    await writeFile(file, 'new')
    await writeFile(join(destination, 'a.txt'), 'old')

    const results = await moveItems([file], destination, 'overwrite')

    expect(results[0].status).toBe('failed')
    await expect(readFile(join(destination, 'a.txt'), 'utf8')).resolves.toBe('old')
    await expect(readFile(file, 'utf8')).resolves.toBe('new')
  })

  it('阻擋移動到自己的子目錄並回報失敗', async () => {
    const folder = join(source, 'folder')
    await mkdir(folder)
    const inside = join(folder, 'inside')
    await mkdir(inside)
    const results = await moveItems([folder], inside, 'rename')
    expect(results[0].status).toBe('failed')
    expect(results[0].message).toContain('目的地不可位於來源項目內')
  })

  it('巢狀來源只處理最外層項目', async () => {
    const folder = join(source, 'folder')
    await mkdir(folder)
    await writeFile(join(folder, 'child.txt'), 'child')
    const results = await moveItems([folder, join(folder, 'child.txt')], destination, 'rename')
    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('success')
  })
})

describe('隔離區與還原', () => {
  it('隔離後可還原，若原位置已有項目則自動改名', async () => {
    const file = join(source, 'photo.jpg')
    await writeFile(file, 'photo')
    const quarantinePath = await quarantineItem(file, join(root, 'quarantine'), 'batch-1', 0)
    await expect(readFile(file, 'utf8')).rejects.toThrow()
    await expect(readFile(quarantinePath, 'utf8')).resolves.toBe('photo')

    await writeFile(file, 'other')
    const restored = await restoreQuarantined(quarantinePath, file)
    expect(restored).toBe(join(source, 'photo (1).jpg'))
    await expect(readFile(restored, 'utf8')).resolves.toBe('photo')
  })

  it('uniqueDestination 不覆蓋現有項目', async () => {
    const target = join(destination, 'same.txt')
    await writeFile(target, 'old')
    expect(await uniqueDestination(target, false)).toBe(join(destination, 'same (1).txt'))
  })
})
