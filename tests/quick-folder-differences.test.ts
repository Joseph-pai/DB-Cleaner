import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  QuickFolderAnalysisRequest,
  QuickFolderAnalysisResult
} from '../src/shared/types'
import {
  analyzeQuickFolderDifferences,
  executeQuickFolderMovePlan,
  planQuickFolderMoves,
  quickFolderMoveRoots,
  snapshotQuickFolder,
  verifyQuickFolderAnalysis
} from '../src/main/quick-folder-differences'

let root = ''
let keep = ''
let source = ''
let destination = ''
let request: QuickFolderAnalysisRequest

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'db-cleaner-quick-folders-'))
  keep = join(root, 'keep', 'backup')
  source = join(root, 'source', 'backup')
  destination = join(root, 'destination')
  await Promise.all([
    mkdir(keep, { recursive: true }),
    mkdir(source, { recursive: true }),
    mkdir(destination, { recursive: true })
  ])
  request = { groups: [{ id: 'g', keepPath: keep, sourcePaths: [source] }] }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeBoth(relativePath: string, content: string): Promise<void> {
  await Promise.all([
    mkdir(dirname(join(keep, relativePath)), { recursive: true }),
    mkdir(dirname(join(source, relativePath)), { recursive: true })
  ])
  await Promise.all([
    writeFile(join(keep, relativePath), content),
    writeFile(join(source, relativePath), content)
  ])
}

describe('quick folder difference analysis', () => {
  it('相同內容且 mtime 完全相同時無差異，hidden、0-byte 與空資料夾均納入快照', async () => {
    await writeBoth('nested/file.txt', 'same')
    await writeBoth('.hidden', 'hidden')
    await writeBoth('zero', '')
    await Promise.all([
      mkdir(join(keep, 'empty')),
      mkdir(join(source, 'empty'))
    ])
    // mtime 也完全一致 → 真正無差異
    const sameDate = new Date('2024-01-01')
    await utimes(join(keep, 'nested/file.txt'), sameDate, sameDate)
    await utimes(join(source, 'nested/file.txt'), sameDate, sameDate)
    await utimes(join(keep, '.hidden'), sameDate, sameDate)
    await utimes(join(source, '.hidden'), sameDate, sameDate)
    await utimes(join(keep, 'zero'), sameDate, sameDate)
    await utimes(join(source, 'zero'), sameDate, sameDate)

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].sources).toHaveLength(1)
    expect(result.groups[0].sources[0].differences).toEqual([])
    expect(result.groups[0].sources[0].keepOnly).toEqual([])
    expect(result.folderHashes[keep]).toMatch(/^[0-9a-f]{64}$/)
    expect(result.folderHashes[source]).toMatch(/^[0-9a-f]{64}$/)
    const snapshot = await snapshotQuickFolder(source)
    expect([...snapshot.records.keys()]).toEqual(expect.arrayContaining(['.hidden', 'zero', 'empty']))
  })

  it('相同內容但 mtime 不同時標示 newer/older', async () => {
    await writeBoth('a.txt', 'content')
    await writeBoth('b.txt', 'content')
    await utimes(join(keep, 'a.txt'), new Date('2020-01-01'), new Date('2020-01-01'))
    await utimes(join(source, 'a.txt'), new Date('2024-01-01'), new Date('2024-01-01'))
    await utimes(join(keep, 'b.txt'), new Date('2024-01-01'), new Date('2024-01-01'))
    await utimes(join(source, 'b.txt'), new Date('2020-01-01'), new Date('2020-01-01'))

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups).toHaveLength(1)
    const diffs = result.groups[0].sources[0].differences
    expect(diffs).toEqual(expect.arrayContaining([
      expect.objectContaining({ relativePath: 'a.txt', reason: 'newer' }),
      expect.objectContaining({ relativePath: 'b.txt', reason: 'older' })
    ]))
  })

  it('僅保留份獨有的項目不觸發差異視窗', async () => {
    await writeBoth('same.txt', 'same')
    await writeFile(join(keep, 'keep-only.txt'), 'safe')

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].sources).toHaveLength(1)
    // 保留份獨有只進 keepOnly，不在 differences 裡，不會觸發搬移/刪除決策
    expect(result.groups[0].sources[0].differences).toEqual([])
    expect(result.groups[0].sources[0].keepOnly.length).toBeGreaterThan(0)
  })

  it('來源獨有項目需要決策，保留份獨有項目只列明細、不需搬移', async () => {
    await writeFile(join(source, 'source-only.txt'), 'move me')
    await writeFile(join(keep, 'keep-only.txt'), 'stay')

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].sources[0].differences).toEqual([
      expect.objectContaining({ relativePath: 'source-only.txt', reason: 'unique' })
    ])
    expect(result.groups[0].sources[0].keepOnly).toEqual([
      expect.objectContaining({ relativePath: 'keep-only.txt' })
    ])
  })

  it('相同大小與 mtime、內容不同仍列為內容差異', async () => {
    await writeBoth('file.txt', 'aaaa')
    await writeFile(join(source, 'file.txt'), 'bbbb')
    const date = new Date('2022-01-01')
    await Promise.all([
      utimes(join(keep, 'file.txt'), date, date),
      utimes(join(source, 'file.txt'), date, date)
    ])

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups[0].sources[0].differences).toEqual([
      expect.objectContaining({ relativePath: 'file.txt', reason: 'content' })
    ])
  })

  it('檔案與資料夾類型不同會提示', async () => {
    await writeFile(join(keep, 'node'), 'file')
    await mkdir(join(source, 'node'))
    await writeFile(join(source, 'node', 'child.txt'), 'child')

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups[0].sources[0].differences).toEqual([
      expect.objectContaining({ relativePath: 'node', reason: 'type', kind: 'folder' }),
      expect.objectContaining({ relativePath: 'node/child.txt', reason: 'unique', kind: 'file' })
    ])
    expect(result.groups[0].sources[0].keepOnly).toEqual([])
  })

  it('symlink 不跟隨且列為無法確認', async () => {
    const outside = join(root, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'secret.txt'), 'secret')
    await symlink(outside, join(source, 'linked'))

    const result = await analyzeQuickFolderDifferences(request)
    expect(result.groups[0].sources[0].differences).toEqual([
      expect.objectContaining({ relativePath: 'linked', reason: 'unknown', kind: 'symlink' })
    ])
    const snapshot = await snapshotQuickFolder(source)
    expect([...snapshot.records.keys()]).not.toContain('linked/secret.txt')
    expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('分析後任何樹狀快照變動都必須重新分析', async () => {
    await writeBoth('same.txt', 'same')
    const analysis = await analyzeQuickFolderDifferences(request)
    await writeFile(join(source, 'new.txt'), 'new')

    await expect(verifyQuickFolderAnalysis(analysis.analysisId)).rejects.toThrow('已有變動')
  })

  it('搬移差異時各來源使用獨立子資料夾並保留相對路徑', async () => {
    await writeBoth('common.txt', 'same')
    await writeBoth('different.txt', 'keep')
    await writeFile(join(source, 'different.txt'), 'source')
    await mkdir(join(source, 'nested'))
    await writeFile(join(source, 'nested', 'unique.txt'), 'unique')
    const analysis = await analyzeQuickFolderDifferences(request)
    const verified = await verifyQuickFolderAnalysis(analysis.analysisId)
    const plan = await planQuickFolderMoves(verified.request, verified.result, { [source]: 'move' }, destination)

    expect(plan.deletePaths).toEqual([source])
    expect(plan.movedSourcePaths).toEqual([])
    expect(plan.moves.map((item) => item.source)).toEqual([
      join(source, 'different.txt'),
      join(source, 'nested')
    ])
    expect(new Set(plan.moves.map((item) => dirname(item.target).split(destination)[1].split('/')[1])).size).toBe(1)

    const execution = await executeQuickFolderMovePlan(plan)
    expect(execution.failures).toEqual([])
    expect(execution.moved).toHaveLength(2)
    for (const item of plan.moves) {
      await expect(lstat(item.source)).rejects.toThrow()
    }
    const nestedTarget = plan.moves.find((item) => item.source === join(source, 'nested'))?.target
    expect(nestedTarget).toBeDefined()
    expect(await readFile(join(nestedTarget ?? '', 'unique.txt'), 'utf8')).toBe('unique')
  })

  it('多個同名來源會各自使用不同的目的地子資料夾', async () => {
    const secondSource = join(root, 'second-source', 'backup')
    await mkdir(secondSource, { recursive: true })
    await writeFile(join(source, 'one.txt'), 'one')
    await writeFile(join(secondSource, 'two.txt'), 'two')
    const multiRequest: QuickFolderAnalysisRequest = {
      groups: [{ id: 'g', keepPath: keep, sourcePaths: [source, secondSource] }]
    }
    const analysis = await analyzeQuickFolderDifferences(multiRequest)
    const plan = await planQuickFolderMoves(
      multiRequest,
      analysis,
      { [source]: 'move', [secondSource]: 'move' },
      destination
    )

    expect(new Set(plan.moves.map((item) => dirname(item.target))).size).toBe(2)
  })

  it('目的地出現同名項目時不覆蓋、回報失敗且保留來源', async () => {
    await writeFile(join(source, 'unique.txt'), 'source')
    const analysis = await analyzeQuickFolderDifferences(request)
    const plan = await planQuickFolderMoves(request, analysis, { [source]: 'move' }, destination)
    const move = plan.moves[0]
    await mkdir(dirname(move.target), { recursive: true })
    await writeFile(move.target, 'existing')

    const execution = await executeQuickFolderMovePlan(plan)
    expect(execution.moved).toEqual([])
    expect(execution.failures[0]).toMatchObject({ status: 'failed' })
    expect(await readFile(move.target, 'utf8')).toBe('existing')
    expect(await readFile(move.source, 'utf8')).toBe('source')
  })

  it('無法確認根資料夾時可搬移整個來源，且不再列入刪除', async () => {
    await writeFile(join(source, 'file.txt'), 'safe')
    const analysis: QuickFolderAnalysisResult = {
      analysisId: 'manual',
      folderHashes: {},
      groups: [{
        id: 'g',
        keepPath: keep,
        sources: [{
          sourcePath: source,
          differences: [{ relativePath: '', kind: 'other', reason: 'unknown', size: null }],
          keepOnly: []
        }]
      }]
    }
    const plan = await planQuickFolderMoves(request, analysis, { [source]: 'move' }, destination)
    expect(plan.movedSourcePaths).toEqual([source])
    expect(plan.deletePaths).toEqual([])

    const execution = await executeQuickFolderMovePlan(plan)
    expect(execution.failures).toEqual([])
    await expect(lstat(source)).rejects.toThrow()
    expect(await readFile(join(plan.moves[0].target, 'file.txt'), 'utf8')).toBe('safe')
  })

  it('移動根路徑清單會去除被父資料夾包含的子項目', () => {
    expect(quickFolderMoveRoots([
      { relativePath: 'a/b.txt', kind: 'file', reason: 'unique', size: 1 },
      { relativePath: 'a', kind: 'folder', reason: 'unique', size: null },
      { relativePath: 'c.txt', kind: 'file', reason: 'content', size: 1 }
    ])).toEqual(['a', 'c.txt'])
  })
})
