import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchByName } from '../src/main/search-engine'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-search-'))
  await mkdir(join(root, 'photos'), { recursive: true })
  await mkdir(join(root, 'photos', 'trip'), { recursive: true })
  await mkdir(join(root, 'node_modules'), { recursive: true })
  await writeFile(join(root, 'holiday.jpg'), 'a')
  await writeFile(join(root, 'photos', 'holiday.jpg'), 'bb')
  await writeFile(join(root, 'photos', 'trip', 'Holiday.mp4'), 'ccc')
  await writeFile(join(root, 'photos', '.hidden-holiday.jpg'), 'd')
  await writeFile(join(root, 'node_modules', 'holiday.js'), 'e')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('searchByName', () => {
  it('遞迴找出所有名稱符合的資料夾與檔案（不分大小寫）', async () => {
    const result = await searchByName(root, 'holiday')

    expect(result.cancelled).toBe(false)
    expect(result.items.map((item) => item.path).sort()).toEqual(
      [join(root, 'holiday.jpg'), join(root, 'photos', 'holiday.jpg'), join(root, 'photos', 'trip', 'Holiday.mp4')].sort()
    )
  })

  it('預設略過隱藏項目與排除清單資料夾', async () => {
    const hidden = await searchByName(root, 'hidden')
    expect(hidden.items).toHaveLength(0)

    const excluded = await searchByName(root, 'holiday.js')
    expect(excluded.items).toHaveLength(0)
  })

  it('可包含隱藏項目與直接指定不排除 node_modules', async () => {
    const result = await searchByName(root, 'holiday', { includeHidden: true, excludeNames: [] })
    expect(result.items.map((item) => item.name).sort()).toEqual(
      ['Holiday.mp4', 'holiday.jpg', 'holiday.jpg', 'holiday.js', '.hidden-holiday.jpg'].sort()
    )
  })

  it('空關鍵字不執行搜尋', async () => {
    const result = await searchByName(root, '   ')
    expect(result.items).toHaveLength(0)
  })

  it('達到上限時回報 truncated', async () => {
    const result = await searchByName(root, 'holiday', { maxResults: 1 })
    expect(result.items).toHaveLength(1)
    expect(result.truncated).toBe(true)
  })

  it('可中途取消', async () => {
    const result = await searchByName(root, 'holiday', { shouldCancel: () => true })
    expect(result.cancelled).toBe(true)
    expect(result.items).toHaveLength(0)
  })
})
