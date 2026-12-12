import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ScanCancelledError, scanRoots } from '../src/main/scan-engine'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-scan-'))
  await writeFile(join(root, 'a.txt'), 'hello')
  await mkdir(join(root, 'sub'))
  await writeFile(join(root, 'sub', 'b.txt'), 'world!!')
  await mkdir(join(root, 'node_modules'))
  await writeFile(join(root, 'node_modules', 'ignored.js'), 'ignored')
  await writeFile(join(root, '.hidden.txt'), 'hidden')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('scanRoots', () => {
  it('統計檔案、資料夾與位元組，並排除清單與隱藏檔', async () => {
    const result = await scanRoots([root])

    expect(result.files).toBe(2)
    expect(result.bytes).toBe(12)
    expect(result.folders).toBe(1)
    expect(result.skipped).toHaveLength(0)
    expect(result.folderSizes[root]).toBe(12)
    expect(result.folderSizes[join(root, 'sub')]).toBe(7)
    expect(result.folderSizes[join(root, 'node_modules')]).toBeUndefined()
  })

  it('可選擇納入隱藏檔', async () => {
    const result = await scanRoots([root], { includeHidden: true })
    expect(result.files).toBe(3)
    expect(result.bytes).toBe(18)
  })

  it('支援自訂排除清單', async () => {
    const result = await scanRoots([root], { exclusions: ['sub'] })
    expect(result.files).toBe(2)
    expect(result.bytes).toBe(12)
    expect(result.folderSizes[join(root, 'sub')]).toBeUndefined()
    expect(result.folderSizes[join(root, 'node_modules')]).toBe(7)
  })

  it('可透過 shouldCancel 中止掃描', async () => {
    await expect(scanRoots([root], { shouldCancel: () => true })).rejects.toBeInstanceOf(ScanCancelledError)
  })

  it('大型資料夾逐檔處理時也能取消', async () => {
    const big = join(root, 'big')
    await mkdir(big)
    for (let index = 0; index < 20; index += 1) {
      await writeFile(join(big, `f${index}.txt`), 'x')
    }
    let calls = 0
    await expect(
      scanRoots([big], {
        shouldCancel: () => {
          calls += 1
          return calls > 5
        }
      })
    ).rejects.toBeInstanceOf(ScanCancelledError)
    expect(calls).toBeLessThan(20)
  })

  it('播放音訊時可在目錄之間讓出掃描資源', async () => {
    let checks = 0
    const result = await scanRoots([root], {
      shouldYieldToMedia: () => {
        checks += 1
        return checks <= 2
      },
      mediaDelayMs: 1
    })
    expect(result.files).toBe(2)
    expect(checks).toBeGreaterThanOrEqual(2)
  })

  it('回報不存在的根目錄為略過項目', async () => {
    const missing = join(root, 'does-not-exist')
    const result = await scanRoots([missing])
    expect(result.skipped).toHaveLength(1)
    expect(result.skipped[0].reason).toBe('missing')
  })
})
