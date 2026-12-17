import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createWriteStream } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { link, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CompareCancelledError, ReadTimeoutError, compareRoots, hashFile, verifyCompareTargets } from '../src/main/compare-engine'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-compare-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('compareRoots 資料夾未納入內容', () => {
  it('回報資料夾內未納入比對的隱藏檔與 0 byte 檔', async () => {
    const one = join(root, 'one')
    const two = join(root, 'two')
    await mkdir(one)
    await mkdir(two)
    await writeFile(join(one, 'photo.jpg'), 'content')
    await writeFile(join(two, 'photo.jpg'), 'content')
    await writeFile(join(one, '.env'), 'SECRET1')
    await writeFile(join(two, '.env'), 'SECRET2')
    await writeFile(join(one, 'empty.txt'), '')
    await writeFile(join(two, 'empty.txt'), '')

    const result = await compareRoots([root], {
      includeFiles: false,
      includeFolders: true,
      sameFolderName: false
    })

    const group = result.groups.find((item) => item.kind === 'folder')
    expect(group).toBeTruthy()
    const first = group!.items.find((item) => item.path === one)!
    expect(first.ignoredFiles).toBe(2)
    expect(first.ignoredBytes).toBe(Buffer.byteLength('SECRET1'))
  })
})

describe('compareRoots 保護清單', () => {
  it('受保護項目不列入群組，但回報 protectedSkipped 與命中的保護路徑', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await writeFile(join(root, 'one', 'a.txt'), 'same-content')
    await writeFile(join(root, 'two', 'a.txt'), 'same-content')
    const date = new Date('2024-03-01T00:00:00Z')
    await utimes(join(root, 'one', 'a.txt'), date, date)
    await utimes(join(root, 'two', 'a.txt'), date, date)

    const result = await compareRoots([root], { protectedPaths: [root] })

    expect(result.groups).toEqual([])
    expect(result.protectedSkipped).toBeGreaterThan(0)
    expect(result.protectedPaths).toEqual([root])
  })
})

describe('compareRoots 檔案比對', () => {
  it('同內容同檔名同時間列為重複，排除同大小不同內容與 0 byte', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await writeFile(join(root, 'one', 'a.txt'), 'same-content')
    await writeFile(join(root, 'two', 'a.txt'), 'same-content')
    await writeFile(join(root, 'one', 'different.txt'), 'DIFF-CONTENT')
    await writeFile(join(root, 'two', 'empty.txt'), '')
    const date = new Date('2024-03-01T00:00:00Z')
    await utimes(join(root, 'one', 'a.txt'), date, date)
    await utimes(join(root, 'two', 'a.txt'), date, date)

    const result = await compareRoots([root], { includeFolders: false })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items.map((item) => item.name)).toEqual(['a.txt', 'a.txt'])
    expect(result.groups[0].nameDiffers).toBe(false)
    expect(result.groups[0].items).toHaveLength(2)
  })

  it('不同檔名的同內容檔案不列入重複', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    const first = join(root, 'one', 'same.txt')
    const second = join(root, 'two', 'same.txt')
    await writeFile(first, 'same-content')
    await writeFile(second, 'same-content')
    const date = new Date('2024-03-01T00:00:00Z')
    await utimes(first, date, date)
    await utimes(second, date, date)
    await writeFile(join(root, 'one', 'other.txt'), 'same-content')
    await writeFile(join(root, 'two', 'renamed.txt'), 'same-content')

    const result = await compareRoots([root], { includeFolders: false })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items.map((item) => item.path).sort()).toEqual([first, second].sort())
  })

  it('前後 64KB 相同仍須以完整 SHA-256 排除中間內容不同的檔案', async () => {
    const first = Buffer.alloc(192 * 1024, 1)
    const differentMiddle = Buffer.from(first)
    differentMiddle[80 * 1024] = 9
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await mkdir(join(root, 'three'))
    await writeFile(join(root, 'one', 'data.bin'), first)
    await writeFile(join(root, 'two', 'data.bin'), first)
    await writeFile(join(root, 'three', 'data.bin'), differentMiddle)

    const result = await compareRoots([root], { includeFolders: false })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items).toHaveLength(2)
    expect(new Set(result.groups[0].items.map((item) => item.path))).toEqual(
      new Set([join(root, 'one', 'data.bin'), join(root, 'two', 'data.bin')])
    )
  })

  it('同 inode 只保留一份實體項目', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await mkdir(join(root, 'three'))
    const first = join(root, 'one', 'a.txt')
    const hardlink = join(root, 'two', 'a.txt')
    const copy = join(root, 'three', 'a.txt')
    await writeFile(first, 'same-content')
    await link(first, hardlink)
    await writeFile(copy, 'same-content')

    const result = await compareRoots([root], { includeFolders: false })

    expect(result.groups[0].items).toHaveLength(2)
    expect(new Set(result.groups[0].items.map((item) => item.physicalId)).size).toBe(2)
  })

  it('快取在第二次比對重用，取消會中止工作', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await writeFile(join(root, 'one', 'a.txt'), 'same-content')
    await writeFile(join(root, 'two', 'a.txt'), 'same-content')
    const cachePath = join(root, 'cache.json')
    await compareRoots([root], { includeFolders: false, cachePath })
    const cached = await compareRoots([root], { includeFolders: false, cachePath })

    expect(cached.cacheHits).toBeGreaterThan(0)
    await expect(compareRoots([root], { shouldCancel: () => true })).rejects.toBeInstanceOf(CompareCancelledError)
  })

  it('單一檔案作為來源時只比對同檔名、同大小的目標檔案', async () => {
    const source = join(root, 'report.pdf')
    const target = join(root, 'backup')
    await mkdir(target)
    await writeFile(source, 'same-content')
    await writeFile(join(target, 'report.pdf'), 'same-content')
    await writeFile(join(target, 'renamed.pdf'), 'same-content')

    const result = await compareRoots([source, target], { includeFolders: false })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items.map((item) => item.path).sort()).toEqual(
      [source, join(target, 'report.pdf')].sort()
    )
  })

  it('指定併發上限仍產生相同結果', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    await writeFile(join(root, 'one', 'a.txt'), 'same-content')
    await writeFile(join(root, 'two', 'a.txt'), 'same-content')

    const result = await compareRoots([root], { includeFolders: false, concurrency: 2 })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items).toHaveLength(2)
  })
})

describe('compareRoots 資料夾比對', () => {
  it('要求相對路徑結構與所有內容一致，預設資料夾同名', async () => {
    const first = join(root, 'one', 'photos')
    const second = join(root, 'two', 'photos')
    await mkdir(join(first, 'nested'), { recursive: true })
    await mkdir(join(second, 'nested'), { recursive: true })
    await writeFile(join(first, 'a.txt'), 'alpha')
    await writeFile(join(second, 'a.txt'), 'alpha')
    await writeFile(join(first, 'nested', 'b.txt'), 'beta')
    await writeFile(join(second, 'nested', 'b.txt'), 'beta')
    await writeFile(join(first, 'empty.txt'), '')
    await writeFile(join(second, 'empty.txt'), '')

    const result = await compareRoots([root], { includeFiles: false })
    const group = result.groups.find((item) => item.kind === 'folder' && item.items.some((entry) => entry.path === first))

    expect(group).toBeDefined()
    expect(group?.items.map((item) => item.path).sort()).toEqual([first, second].sort())
    expect(group?.items[0].members.map((member) => member.relativePath).sort()).toEqual(['a.txt', join('nested', 'b.txt')].sort())
  })

  it('部分重複、結構不同與空資料夾不會誤判', async () => {
    const first = join(root, 'one', 'photos')
    const second = join(root, 'two', 'photos')
    await mkdir(join(first, 'nested'), { recursive: true })
    await mkdir(join(second, 'different'), { recursive: true })
    await mkdir(join(root, 'empty-a'))
    await mkdir(join(root, 'empty-b'))
    await writeFile(join(first, 'nested', 'a.txt'), 'alpha')
    await writeFile(join(second, 'different', 'a.txt'), 'alpha')

    const result = await compareRoots([root], { includeFiles: false })

    expect(result.groups).toHaveLength(0)
  })

  it('結構相同但內容不同的資料夾不會誤判', async () => {
    const first = join(root, 'one', 'photos')
    const second = join(root, 'two', 'photos')
    await mkdir(first, { recursive: true })
    await mkdir(second, { recursive: true })
    await writeFile(join(first, 'a.txt'), 'alpha')
    await writeFile(join(second, 'a.txt'), 'bravo')

    const result = await compareRoots([root], { includeFiles: false })

    expect(result.groups).toHaveLength(0)
  })

  it('關閉同名限制可比對不同名資料夾，額外檔案會排除部分重複', async () => {
    const first = join(root, 'one', 'photos')
    const second = join(root, 'two', 'backup')
    await mkdir(first, { recursive: true })
    await mkdir(second, { recursive: true })
    await writeFile(join(first, 'a.txt'), 'alpha')
    await writeFile(join(second, 'a.txt'), 'alpha')

    const duplicates = await compareRoots([root], { includeFiles: false, sameFolderName: false })
    expect(duplicates.groups.some((group) => group.items.some((item) => item.path === first) && group.items.some((item) => item.path === second))).toBe(true)

    await writeFile(join(second, 'extra.txt'), 'extra')
    const partial = await compareRoots([root], { includeFiles: false, sameFolderName: false })
    expect(partial.groups.some((group) => group.items.some((item) => item.path === first) && group.items.some((item) => item.path === second))).toBe(false)
  })

  it('父子來源僅保留最外層並回報排除', async () => {
    const child = join(root, 'child')
    await mkdir(child)
    await writeFile(join(child, 'a.txt'), 'alpha')

    const result = await compareRoots([root, child, root], { includeFolders: false })

    expect(result.sources).toEqual([root])
    expect(result.excludedSources).toEqual([child, root])
  })
})

describe('compareRoots 來源與目標', () => {
  it('只輸出同時含來源與目標的群組，目標內部重複不列入', async () => {
    const source = join(root, 'src')
    const target = join(root, 'dst')
    await mkdir(source)
    await mkdir(target)
    await mkdir(join(target, 'sub'))
    await writeFile(join(source, 'a.txt'), 'same-content')
    await writeFile(join(target, 'a.txt'), 'same-content')
    await writeFile(join(target, 'sub', 'a.txt'), 'same-content')
    // 只存在於目標的兩個同內容檔案（同名），不應成為比對結果
    await writeFile(join(target, 'd.txt'), 'target-only')
    await writeFile(join(target, 'sub', 'd.txt'), 'target-only')

    const result = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFolders: false
    })

    expect(result.groups).toHaveLength(1)
    const [group] = result.groups
    // 結果只列目標項目，來源僅作為保留基準
    expect(group.items).toHaveLength(2)
    expect(group.items.every((item) => item.side === 'target')).toBe(true)
    expect(result.sourceRoots).toEqual([source])
    expect(result.targetRoots).toEqual([target])
  })

  it('來源位於目標內時仍以來源身分參與比對', async () => {
    const parent = join(root, 'Downloads')
    const nested = join(parent, 'Audio play拷貝2')
    const other = join(parent, 'Audio play')
    await mkdir(nested, { recursive: true })
    await mkdir(other, { recursive: true })
    await writeFile(join(nested, 'track.mp3'), 'audio-bytes')
    await writeFile(join(other, 'track.mp3'), 'audio-bytes')

    const result = await compareRoots([nested, parent], {
      sourceRoots: [nested],
      targetRoots: [parent],
      includeFiles: false,
      sameFolderName: false
    })

    expect(result.excludedSources).toEqual([])
    // 巢狀來源本身不重複掃描（避免同一份檔案被當成自己重複），只顯示目標側的其他副本
    const group = result.groups.find((item) => item.items.some((entry) => entry.path === other))
    expect(group).toBeTruthy()
    expect(group!.items.map((entry) => entry.path)).toEqual([other])
  })

  it('來源與目標是同一個資料夾時仍能找出重複', async () => {
    const folder = join(root, 'self')
    await mkdir(join(folder, 'a'), { recursive: true })
    await mkdir(join(folder, 'b'), { recursive: true })
    await writeFile(join(folder, 'a', 'same.txt'), 'same-content')
    await writeFile(join(folder, 'b', 'same.txt'), 'same-content')

    const result = await compareRoots([folder], {
      sourceRoots: [folder],
      targetRoots: [folder],
      includeFolders: false,
      hashContent: false
    })

    // 同路徑同時是 source 也是 target，會被兩側獨立掃描
    const group = result.groups.find((item) => item.items.length >= 2)
    expect(group).toBeTruthy()
    expect(group!.items.every((item) => item.side === 'target')).toBe(true)
  })

  it('來源位於目標內時不會把同一份檔案當成自己的重複', async () => {
    const parent = join(root, 'parent')
    const nested = join(parent, 'nested')
    await mkdir(nested, { recursive: true })
    await writeFile(join(nested, 'only.txt'), 'only-here')

    const result = await compareRoots([nested, parent], {
      sourceRoots: [nested],
      targetRoots: [parent],
      includeFolders: false,
      hashContent: false
    })

    const paths = result.groups.flatMap((group) => group.items.map((item) => item.path))
    expect(paths).not.toContain(join(nested, 'only.txt'))
  })
})

describe('compareRoots 下層層數', () => {
  it('資料夾模式層數 1 時只顯示目標根目錄第一層的資料夾', async () => {
    const source = join(root, 'src')
    const target = join(root, 'dst')
    await mkdir(join(source, '網站'), { recursive: true })
    await mkdir(join(source, 'deep'), { recursive: true })
    await mkdir(join(target, '網站'), { recursive: true })
    await mkdir(join(target, '包裝', 'deep'), { recursive: true })
    await writeFile(join(source, '網站', 'a.txt'), 'x')
    await writeFile(join(target, '網站', 'a.txt'), 'x')
    await writeFile(join(source, 'deep', 'b.txt'), 'y')
    await writeFile(join(target, '包裝', 'deep', 'b.txt'), 'y')

    const shallow = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFiles: false,
      includeFolders: true,
      contentMode: 'none',
      subDepth: 1
    })
    expect(shallow.groups.flatMap((group) => group.items.map((item) => item.path)).sort()).toEqual([
      join(target, '網站')
    ])

    const all = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFiles: false,
      includeFolders: true,
      contentMode: 'none'
    })
    expect(all.groups.flatMap((group) => group.items.map((item) => item.path)).sort()).toEqual(
      [join(target, '包裝', 'deep'), join(target, '網站')].sort()
    )
  })

  it('檔案模式未指定層數時全部比對，指定 1 層時只留根目錄檔案', async () => {
    const source = join(root, 'fsrc')
    const target = join(root, 'fdst')
    await mkdir(join(source, 'sub'), { recursive: true })
    await mkdir(join(target, 'sub'), { recursive: true })
    await writeFile(join(source, 'root.txt'), 'same')
    await writeFile(join(target, 'root.txt'), 'same')
    await writeFile(join(source, 'sub', 'nested.txt'), 'same')
    await writeFile(join(target, 'sub', 'nested.txt'), 'same')

    const all = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFiles: true,
      includeFolders: false,
      contentMode: 'full'
    })
    expect(all.groups.flatMap((group) => group.items.map((item) => item.path)).sort()).toEqual(
      [join(target, 'root.txt'), join(target, 'sub', 'nested.txt')].sort()
    )

    const shallow = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFiles: true,
      includeFolders: false,
      contentMode: 'full',
      subDepth: 1
    })
    expect(shallow.groups.flatMap((group) => group.items.map((item) => item.path))).toEqual([
      join(target, 'root.txt')
    ])
  })

  it('單側模式：層數 1 時深層副本不參與分組，不會產生只剩一份的假群組', async () => {
    const base = join(root, 'qc')
    await mkdir(join(base, '參考資料'), { recursive: true })
    await mkdir(join(base, '巢狀', '參考資料'), { recursive: true })
    await writeFile(join(base, '參考資料', 'a.txt'), 'same')
    await writeFile(join(base, '巢狀', '參考資料', 'a.txt'), 'same')

    const shallow = await compareRoots([base], {
      includeFiles: false,
      includeFolders: true,
      contentMode: 'none',
      subDepth: 1
    })
    // 第一層只有一份「參考資料」，不應出現任何群組
    expect(shallow.groups).toHaveLength(0)

    const all = await compareRoots([base], {
      includeFiles: false,
      includeFolders: true,
      contentMode: 'none'
    })
    expect(all.groups).toHaveLength(1)
    expect(all.groups[0].items).toHaveLength(2)
  })
})

describe('compareRoots 保護清單', () => {
  it('保護路徑整個子樹都不參與比對', async () => {
    const first = join(root, 'one')
    const second = join(root, 'two')
    const keep = join(root, 'keep')
    await mkdir(first)
    await mkdir(second)
    await mkdir(keep)
    await writeFile(join(first, 'a.txt'), 'same-content')
    await writeFile(join(second, 'a.txt'), 'same-content')
    await writeFile(join(keep, 'a.txt'), 'same-content')

    const result = await compareRoots([root], { includeFolders: false, protectedPaths: [keep] })

    const paths = result.groups.flatMap((group) => group.items.map((item) => item.path))
    expect(paths.sort()).toEqual([join(first, 'a.txt'), join(second, 'a.txt')].sort())
  })
})

describe('compareRoots 取消', () => {
  it('資料夾階段統計未納入內容時仍可取消', async () => {
    const first = join(root, 'ea', 'dup')
    const second = join(root, 'eb', 'dup')
    await mkdir(first, { recursive: true })
    await mkdir(second, { recursive: true })
    await writeFile(join(first, 'photo.jpg'), 'content')
    await writeFile(join(second, 'photo.jpg'), 'content')
    // 隱藏檔不納入比對，但資料夾階段會逐一統計，舊版在此期間沒有取消檢查點
    for (let index = 0; index < 300; index += 1) {
      await writeFile(join(first, `.hidden-${index}`), 'hidden')
      await writeFile(join(second, `.hidden-${index}`), 'hidden')
    }

    let foldersPhase = false
    let checks = 0
    await expect(
      compareRoots([root], {
        includeFiles: false,
        includeFolders: true,
        onProgress: (progress) => {
          if (progress.phase === 'folders') foldersPhase = true
        },
        shouldCancel: () => foldersPhase && (checks += 1) > 40
      })
    ).rejects.toBeInstanceOf(CompareCancelledError)
  })
})

describe('compareRoots 資料夾指紋進度', () => {
  it('巢狀資料夾仍正確比對，且進度可以到達 100%', async () => {
    const first = join(root, 'a', 'dup')
    const second = join(root, 'b', 'dup')
    await mkdir(join(first, 'sub'), { recursive: true })
    await mkdir(join(second, 'sub'), { recursive: true })
    const photoA = join(first, 'photo.jpg')
    const photoB = join(second, 'photo.jpg')
    await writeFile(photoA, 'content')
    await writeFile(photoB, 'content')
    await writeFile(join(first, 'sub', 'nested.txt'), 'nested')
    await writeFile(join(second, 'sub', 'nested.txt'), 'nested')
    const date = new Date('2024-03-01T00:00:00Z')
    for (const path of [photoA, photoB]) await utimes(path, date, date)

    const reports: { processed: number; total: number }[] = []
    const result = await compareRoots([root], {
      includeFiles: false,
      includeFolders: true,
      onProgress: (progress) => {
        if (progress.phase === 'folders') {
          reports.push({ processed: progress.processed, total: progress.total })
        }
      }
    })

    const last = reports[reports.length - 1]
    expect(last.total).toBeGreaterThan(0)
    expect(last.processed).toBe(last.total)
    const folderGroup = result.groups.find((group) => group.kind === 'folder')
    expect(folderGroup?.items.map((item) => item.path).sort()).toEqual([first, second].sort())
  })
})

describe('hashFile 讀取逾時', () => {
  it.skipIf(process.platform === 'win32')('沒有資料進來時以閒置逾時中止', async () => {
    const pipe = join(root, 'pipe')
    execFileSync('mkfifo', [pipe])
    const writer = createWriteStream(pipe)
    try {
      await expect(hashFile(pipe, undefined, 80)).rejects.toBeInstanceOf(ReadTimeoutError)
    } finally {
      writer.destroy()
    }
  })
})

describe('compareRoots 名稱＋時間分組', () => {
  it('毫秒精度不同（跨檔案系統）仍視為同一時間', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    const first = join(root, 'one', 'backup.json')
    const second = join(root, 'two', 'backup.json')
    await writeFile(first, 'same-content')
    await writeFile(second, 'same-content')
    const base = 1797224446
    await utimes(first, base + 0.704, base + 0.704)
    await utimes(second, base + 0, base + 0)

    const result = await compareRoots([root], { includeFiles: true, includeFolders: false, hashContent: false })

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items).toHaveLength(2)
  })

  it('同名同時間但大小不同：默認模式列出，詳細模式排除', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    const first = join(root, 'one', 'note.txt')
    const second = join(root, 'two', 'note.txt')
    await writeFile(first, 'short')
    await writeFile(second, 'a-much-longer-content')
    const date = new Date('2024-03-01T00:00:00Z')
    await utimes(first, date, date)
    await utimes(second, date, date)

    const quick = await compareRoots([root], { includeFiles: true, includeFolders: false, hashContent: false })
    expect(quick.groups).toHaveLength(1)

    const full = await compareRoots([root], { includeFiles: true, includeFolders: false, hashContent: true })
    expect(full.groups).toHaveLength(0)
  })
})

describe('verifyCompareTargets 深度驗證', () => {
  it('跨來源／目標各一份時保留來源對照路徑供驗證', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    const sourceFile = join(source, 'backup.json')
    const targetFile = join(target, 'backup.json')
    await writeFile(sourceFile, '{"same":true}')
    await writeFile(targetFile, '{"same":true}')

    const result = await compareRoots([source, target], {
      sourceRoots: [source],
      targetRoots: [target],
      includeFolders: false,
      hashContent: false
    })

    expect(result.groups).toHaveLength(1)
    const group = result.groups[0]
    expect(group.items.map((item) => item.path)).toEqual([targetFile])
    expect(group.referenceItems?.map((item) => item.path)).toEqual([sourceFile])
    const paths = [...(group.referenceItems ?? []), ...group.items].map((item) => item.path)
    const verified = await verifyCompareTargets([{ id: group.id, kind: group.kind, paths }])
    expect(verified[0].identical).toBe(true)

    await writeFile(targetFile, '{"same":false}')
    const changed = await verifyCompareTargets([{ id: group.id, kind: group.kind, paths }])
    expect(changed[0].identical).toBe(false)
  })

  it('內容相同回報一致，內容不同回報不一致', async () => {
    await mkdir(join(root, 'one'))
    await mkdir(join(root, 'two'))
    const sameA = join(root, 'one', 'same.txt')
    const sameB = join(root, 'two', 'same.txt')
    await writeFile(sameA, 'identical')
    await writeFile(sameB, 'identical')
    const diff = join(root, 'two', 'diff.txt')
    await writeFile(diff, 'different-content')

    const results = await verifyCompareTargets([
      { id: 'g1', kind: 'file', paths: [sameA, sameB] },
      { id: 'g2', kind: 'file', paths: [sameA, diff] }
    ])

    expect(results.find((item) => item.id === 'g1')?.identical).toBe(true)
    expect(results.find((item) => item.id === 'g2')?.identical).toBe(false)
  })

  it('資料夾以整棵內容判定是否相同', async () => {
    await mkdir(join(root, 'a'))
    await mkdir(join(root, 'b'))
    await writeFile(join(root, 'a', 'x.txt'), 'same')
    await writeFile(join(root, 'b', 'x.txt'), 'same')
    const results = await verifyCompareTargets([{ id: 'f1', kind: 'folder', paths: [join(root, 'a'), join(root, 'b')] }])
    expect(results[0].identical).toBe(true)

    await writeFile(join(root, 'b', 'extra.txt'), 'extra')
    const changed = await verifyCompareTargets([{ id: 'f2', kind: 'folder', paths: [join(root, 'a'), join(root, 'b')] }])
    expect(changed[0].identical).toBe(false)
  })
})
