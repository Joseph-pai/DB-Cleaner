import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SameNameNode } from '../src/shared/types'
import { compareSameName } from '../src/main/same-name-compare'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-same-name-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function findNode(nodes: SameNameNode[], name: string): SameNameNode | undefined {
  for (const node of nodes) {
    if (node.name === name) return node
    const nested = node.children ? findNode(node.children, name) : undefined
    if (nested) return nested
  }
  return undefined
}

async function run(sourceRoot: string, targetRoot: string, protectedPaths: string[] = []) {
  return compareSameName(
    { sourceRoot, targetRoot, includeHidden: false, exclusions: [] },
    { protectedPaths }
  )
}

describe('compareSameName 同名比對', () => {
  it('內容相同時標示 identical 並預設勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    await writeFile(join(source, 'photo.jpg'), 'same-bytes')
    await writeFile(join(target, 'photo.jpg'), 'same-bytes')

    const result = await run(source, target)
    const node = findNode(result.nodes, 'photo.jpg')
    expect(node?.status).toBe('identical')
    expect(node?.defaultChecked).toBe(true)
  })

  it('目標較舊且內容相同時預設勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    const sourceFile = join(source, 'note.txt')
    const targetFile = join(target, 'note.txt')
    await writeFile(sourceFile, 'same-bytes')
    await writeFile(targetFile, 'same-bytes')
    const newer = new Date('2026-01-02T00:00:00Z')
    const older = new Date('2025-01-02T00:00:00Z')
    await utimes(sourceFile, newer, newer)
    await utimes(targetFile, older, older)

    const result = await run(source, target)
    const node = findNode(result.nodes, 'note.txt')
    expect(node?.status).toBe('older')
    expect(node?.defaultChecked).toBe(true)
  })

  it('目標較新時不勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    const sourceFile = join(source, 'note.txt')
    const targetFile = join(target, 'note.txt')
    await writeFile(sourceFile, 'same-bytes')
    await writeFile(targetFile, 'same-bytes')
    const older = new Date('2025-01-02T00:00:00Z')
    const newer = new Date('2026-01-02T00:00:00Z')
    await utimes(sourceFile, older, older)
    await utimes(targetFile, newer, newer)

    const result = await run(source, target)
    const node = findNode(result.nodes, 'note.txt')
    expect(node?.status).toBe('newer')
    expect(node?.defaultChecked).toBe(false)
  })

  it('內容不同時不勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    const sourceFile = join(source, 'note.txt')
    const targetFile = join(target, 'note.txt')
    await writeFile(sourceFile, 'aaaa')
    await writeFile(targetFile, 'bbbb')
    const date = new Date('2026-01-02T00:00:00Z')
    await utimes(sourceFile, date, date)
    await utimes(targetFile, date, date)

    const result = await run(source, target)
    const node = findNode(result.nodes, 'note.txt')
    expect(node?.status).toBe('different')
    expect(node?.defaultChecked).toBe(false)
  })

  it('目標檔案較少時資料夾標示 older 並保留來源檔數', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    const sourceFolder = join(source, '剪映作品')
    const targetFolder = join(target, '剪映作品')
    await mkdir(sourceFolder, { recursive: true })
    await mkdir(targetFolder, { recursive: true })
    await writeFile(join(sourceFolder, 'a.mp4'), 'aaaa')
    await writeFile(join(sourceFolder, 'b.mp4'), 'bbbb')
    await writeFile(join(targetFolder, 'a.mp4'), 'aaaa')

    const result = await run(source, target)
    const folder = findNode(result.nodes, '剪映作品')
    expect(folder?.kind).toBe('folder')
    expect(folder?.status).toBe('older')
    expect(folder?.defaultChecked).toBe(true)
    expect(folder?.sourceFiles).toBe(2)
    expect(folder?.targetFiles).toBe(1)
    expect(folder?.children?.map((child) => child.name)).toEqual(['a.mp4'])
  })

  it('只有目標有與只有來源有的處理方式不同', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    await writeFile(join(source, 'source-only.txt'), 'source')
    await writeFile(join(target, 'target-only.txt'), 'target')

    const result = await run(source, target)
    expect(result.nodes.map((node) => node.name)).toEqual(['target-only.txt'])
    const node = findNode(result.nodes, 'target-only.txt')
    expect(node?.status).toBe('onlyTarget')
    expect(node?.defaultChecked).toBe(false)
  })

  it('只有目標有的額外檔案會讓資料夾不預設勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    const sourceFolder = join(source, 'project')
    const targetFolder = join(target, 'project')
    await mkdir(sourceFolder, { recursive: true })
    await mkdir(targetFolder, { recursive: true })
    await writeFile(join(sourceFolder, 'a.txt'), 'aaaa')
    await writeFile(join(targetFolder, 'a.txt'), 'aaaa')
    await writeFile(join(targetFolder, 'extra.txt'), 'extra')

    const result = await run(source, target)
    const folder = findNode(result.nodes, 'project')
    expect(folder?.status).toBe('different')
    expect(folder?.defaultChecked).toBe(false)
    const extra = findNode(result.nodes, 'extra.txt')
    expect(extra?.status).toBe('onlyTarget')
    expect(extra?.defaultChecked).toBe(false)
  })

  it('保護清單內的目標項目標示 protected 且不可勾選', async () => {
    const source = join(root, 'source')
    const target = join(root, 'target')
    await mkdir(source)
    await mkdir(target)
    await writeFile(join(source, 'keep.txt'), 'same')
    await writeFile(join(target, 'keep.txt'), 'same')

    const result = await run(source, target, [join(target, 'keep.txt')])
    const node = findNode(result.nodes, 'keep.txt')
    expect(node?.status).toBe('protected')
    expect(node?.defaultChecked).toBe(false)
    expect(result.protectedSkipped).toBe(1)
  })

  it('來源根資料夾不存在時回報略過路徑而不是拋錯', async () => {
    const target = join(root, 'target')
    await mkdir(target)
    await writeFile(join(target, 'a.txt'), 'a')

    const result = await run(join(root, 'missing'), target)
    expect(result.nodes).toEqual([])
    expect(result.skipped.length).toBeGreaterThan(0)
  })
})
