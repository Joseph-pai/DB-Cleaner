import { describe, expect, it } from 'vitest'
import type { CompareGroup, CompareItem, CompareHashKind } from '../src/shared/types'
import {
  classifyGroup,
  contentModeFor,
  contentModeForTier,
  DEFAULT_SAFETY_CONFIG,
  groupFacts,
  normalizeName,
  sanitizeSafetyConfig,
  subDepthFor,
  tierCounts,
  type SafetyConfig
} from '../src/shared/safety'

function item(
  path: string,
  options: { size?: number; mtime?: number; members?: number; relParents?: string[] } = {}
): CompareItem {
  const name = path.split('/').filter(Boolean).pop() ?? path
  const members = Array.from({ length: options.members ?? 0 }, (_, index) => ({
    relativePath: `file-${index}`,
    size: 1,
    hash: 'h',
    physicalId: `${path}#${index}`
  }))
  return {
    path,
    realPath: path,
    physicalId: path,
    name,
    size: options.size ?? 10,
    mtime: options.mtime ?? 1_000_000,
    isDirectory: members.length > 0,
    side: 'source',
    relParents: options.relParents ?? [],
    members
  }
}

function group(
  kind: 'file' | 'folder',
  hashKind: CompareHashKind,
  items: CompareItem[]
): CompareGroup {
  return {
    id: `${kind}:${hashKind}`,
    kind,
    hash: 'hash',
    hashKind,
    size: items[0].size,
    nameDiffers: new Set(items.map((entry) => entry.name)).size > 1,
    items
  }
}

describe('normalizeName 模糊名稱', () => {
  it('忽略大小寫、全半角與尾隨空白', () => {
    expect(normalizeName('ＦＩＬＥ.TXT')).toBe(normalizeName('file.txt'))
    expect(normalizeName('report .pdf')).toBe('report.pdf')
  })

  it('去掉 (1)、_副本、-copy 等副本後綴', () => {
    expect(normalizeName('photo (1).jpg')).toBe('photo.jpg')
    expect(normalizeName('photo (1) (2).jpg')).toBe('photo.jpg')
    expect(normalizeName('photo_副本.jpg')).toBe('photo.jpg')
    expect(normalizeName('photo-copy.jpg')).toBe('photo.jpg')
    expect(normalizeName('photo 拷貝.jpg')).toBe('photo.jpg')
  })

  it('沒有後綴時保持原樣', () => {
    expect(normalizeName('archive.tar.gz')).toBe('archive.tar.gz')
  })
})

describe('classifyGroup 三組判定', () => {
  const config = DEFAULT_SAFETY_CONFIG

  it('SHA-256 相同且名稱相同 → 第一組', () => {
    const target = group('file', 'sha', [item('/a/same.txt'), item('/b/same.txt')])
    expect(classifyGroup(target, config).tier).toBe(1)
  })

  it('只有 SHA 相同但名稱不同 → 不是第一組', () => {
    const target = group('file', 'sha', [item('/a/one.txt'), item('/b/two.txt')])
    expect(classifyGroup(target, config).tier).not.toBe(1)
  })

  it('指紋相同但名稱不同 → 第三組（第二組要求名稱完全相同）', () => {
    const target = group('file', 'quick', [
      item('/a/photos/pic (1).jpg'),
      item('/b/photos/pic.jpg')
    ])
    expect(classifyGroup(target, config).tier).toBe(3)
  })

  it('指紋相同＋名稱相同＋大小一致 → 第二組', () => {
    const target = group('file', 'quick', [
      item('/a/photos/pic.jpg'),
      item('/b/photos/pic.jpg')
    ])
    expect(classifyGroup(target, config).tier).toBe(2)
  })

  it('只比名稱（未讀內容）→ 第三組', () => {
    const target = group('file', 'name', [item('/a/same.txt'), item('/b/same.txt')])
    expect(classifyGroup(target, config).tier).toBe(3)
  })

  it('關閉第二組後，指紋吻合的群組落到第三組', () => {
    const disabled: SafetyConfig = {
      ...config,
      file: config.file.map((rule, index) => (index === 1 ? { ...rule, enabled: false } : rule))
    }
    const target = group('file', 'quick', [item('/a/same.txt'), item('/b/same.txt')])
    expect(classifyGroup(target, disabled).tier).toBe(3)
  })

  it('資料夾需同時滿足數量、大小與名稱才進第二組', () => {
    const folder = group('folder', 'quick', [
      item('/a/docs', { size: 100, members: 3 }),
      item('/b/docs', { size: 100, members: 3 })
    ])
    expect(classifyGroup(folder, config).tier).toBe(2)
    const differ = group('folder', 'quick', [
      item('/a/docs', { size: 100, members: 3 }),
      item('/b/docs', { size: 90, members: 2 })
    ])
    expect(classifyGroup(differ, config).tier).toBe(3)
  })

  it('第三組項目可透過 enabled 開啟後仍留在第三組', () => {
    const opened: SafetyConfig = {
      ...config,
      folder: config.folder.map((rule, index) => (index === 2 ? { ...rule, enabled: true } : rule))
    }
    const folder = group('folder', 'name', [item('/a/docs', { members: 1 }), item('/b/docs', { members: 1 })])
    expect(classifyGroup(folder, opened).tier).toBe(3)
  })

  it('上層資料夾不同但名稱與內容一致 → 第二組', () => {
    const folder = group('folder', 'quick', [
      item('/abc/def/123', { size: 100, members: 3 }),
      item('/abc/123', { size: 100, members: 3 })
    ])
    expect(classifyGroup(folder, config).tier).toBe(2)
  })

  it('上層資料夾不同但 SHA-256 相同 → 第一組', () => {
    const folder = group('folder', 'sha', [
      item('/abc/def/123', { size: 100, members: 3 }),
      item('/abc/123', { size: 100, members: 3 })
    ])
    expect(classifyGroup(folder, config).tier).toBe(1)
  })
})

describe('groupFacts', () => {
  it('檔案大小一致會記錄在 facts', () => {
    const same = groupFacts(group('file', 'quick', [item('/a/x.txt'), item('/b/x.txt')]))
    expect(same.fileSizeEqual).toBe(true)
    const differ = groupFacts(group('file', 'quick', [item('/a/x.txt'), item('/b/x.txt', { size: 99 })]))
    expect(differ.fileSizeEqual).toBe(false)
  })

  it('下層資料夾名稱相同才算吻合', () => {
    const same = group('file', 'quick', [
      item('/x/docs/a.txt', { relParents: ['docs'] }),
      item('/y/docs/a.txt', { relParents: ['docs'] })
    ])
    expect(groupFacts(same).subExact).toBe(true)
    expect(groupFacts(same).subPartial).toBe(true)

    const differ = group('file', 'quick', [
      item('/x/docs/a.txt', { relParents: ['docs'] }),
      item('/y/other/a.txt', { relParents: ['other'] })
    ])
    expect(groupFacts(differ).subExact).toBe(false)
    expect(groupFacts(differ).subPartial).toBe(false)
  })

  it('下層名稱部分相同允許副本後綴差異', () => {
    const near = group('file', 'quick', [
      item('/x/docs 拷貝/a.txt', { relParents: ['docs 拷貝'] }),
      item('/y/docs/a.txt', { relParents: ['docs'] })
    ])
    expect(groupFacts(near).subExact).toBe(false)
    expect(groupFacts(near).subPartial).toBe(true)
  })

  it('根目錄下的項目下層名稱為空且視為相同', () => {
    const root = group('file', 'quick', [item('/x/a.txt'), item('/y/a.txt')])
    expect(groupFacts(root).subExact).toBe(true)
  })

  it('檔案不套用資料夾專屬條件', () => {
    const facts = groupFacts(group('file', 'sha', [item('/a/x.txt'), item('/b/x.txt')]))
    expect(facts.shaEqual).toBe(true)
    expect(facts.countEqual).toBeNull()
    expect(facts.folderSizeEqual).toBeNull()
  })

  it('資料夾計入成員數量與大小', () => {
    const facts = groupFacts(
      group('folder', 'quick', [item('/a/x', { size: 5, members: 2 }), item('/b/x', { size: 5, members: 2 })])
    )
    expect(facts.countEqual).toBe(true)
    expect(facts.folderSizeEqual).toBe(true)
  })
})

describe('contentModeFor 依條件決定讀取深度', () => {
  it('預設只讀首尾 64KB 指紋', () => {
    expect(contentModeFor(DEFAULT_SAFETY_CONFIG, { file: true, folder: true })).toBe('quick')
  })

  it('勾選完整模式才算 SHA-256', () => {
    expect(contentModeFor(DEFAULT_SAFETY_CONFIG, { file: true, folder: true }, true)).toBe('full')
  })

  it('只有指紋條件時只讀首尾 64KB', () => {
    const config: SafetyConfig = {
      file: [
        { enabled: true, conditions: ['quickEqual', 'nameExact'] },
        { enabled: false, conditions: [] },
        { enabled: false, conditions: [] }
      ],
      folder: [{ enabled: false, conditions: [] }]
    }
    expect(contentModeFor(config, { file: true, folder: false })).toBe('quick')
  })

  it('沒有任何內容條件時只比名稱', () => {
    const config: SafetyConfig = {
      file: [{ enabled: true, conditions: ['nameExact'] }],
      folder: [{ enabled: true, conditions: ['nameExact'] }]
    }
    expect(contentModeFor(config, { file: true, folder: true })).toBe('none')
  })
})

describe('contentModeForTier 由選中組推導深度', () => {
  it('第一組 → 完整 SHA-256', () => {
    expect(contentModeForTier(DEFAULT_SAFETY_CONFIG, 'file', 1)).toBe('full')
  })

  it('第二組 → 指紋 64KB', () => {
    expect(contentModeForTier(DEFAULT_SAFETY_CONFIG, 'folder', 2)).toBe('quick')
  })

  it('第三組 → 只比名稱', () => {
    expect(contentModeForTier(DEFAULT_SAFETY_CONFIG, 'file', 3)).toBe('none')
  })
})

describe('sanitizeSafetyConfig', () => {
  it('損壞的設定回到預設值', () => {
    const repaired = sanitizeSafetyConfig({ file: 'bad', folder: null })
    expect(repaired.file.map((rule) => rule.enabled)).toEqual([true, true, false])
    expect(repaired.folder[0].conditions).toEqual(DEFAULT_SAFETY_CONFIG.folder[0].conditions)
  })

  it('過濾不屬於該目標的條件並去重', () => {
    const repaired = sanitizeSafetyConfig({
      file: [{ enabled: true, conditions: ['nameExact', 'countEqual', 'bogus', 'nameExact'] }]
    })
    expect(repaired.file[0].conditions).toEqual(['nameExact'])
  })

  it('第三組預設關閉，但可被使用者開啟', () => {
    const repaired = sanitizeSafetyConfig({ folder: [{}, {}, { enabled: true, conditions: ['namePartial'] }] })
    expect(repaired.folder[2].enabled).toBe(true)
    expect(repaired.folder[2].conditions).toEqual(['namePartial'])
  })

  it('下層層數被限制在 0～10，檔案預設不限、資料夾預設 1', () => {
    expect(sanitizeSafetyConfig({ subDepthFolder: 99 }).subDepthFolder).toBe(10)
    expect(sanitizeSafetyConfig({ subDepthFolder: -3 }).subDepthFolder).toBe(0)
    expect(sanitizeSafetyConfig({}).subDepthFolder).toBe(1)
    expect(sanitizeSafetyConfig({}).subDepthFile).toBe(0)
    expect(subDepthFor(sanitizeSafetyConfig({}), 'file')).toBe(0)
    expect(subDepthFor(sanitizeSafetyConfig({}), 'folder')).toBe(1)
  })

  it('條件一／條件二的選擇被夾在合法值', () => {
    const repaired = sanitizeSafetyConfig({ lastTarget: 'folder', lastTier: 3 })
    expect(repaired.lastTarget).toBe('folder')
    expect(repaired.lastTier).toBe(3)
    const fallback = sanitizeSafetyConfig({ lastTarget: 'bad', lastTier: 99 })
    expect(fallback.lastTarget).toBe('file')
    expect(fallback.lastTier).toBe(1)
  })
})

describe('tierCounts', () => {
  it('統計各組數量', () => {
    const counts = tierCounts(
      [
        group('file', 'sha', [item('/a/x.txt'), item('/b/x.txt')]),
        group('file', 'quick', [item('/a/sub/y.jpg'), item('/b/sub/y.jpg')]),
        group('file', 'name', [item('/a/z.txt'), item('/b/z.txt')])
      ],
      DEFAULT_SAFETY_CONFIG
    )
    expect(counts).toEqual({ 1: 1, 2: 1, 3: 1 })
  })
})
