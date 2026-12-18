import type { CompareContentMode, CompareGroup } from './types'
import type { TranslationKey } from './i18n'

/** 安全分組：1 = 絕對安全、2 = 基本安全、3 = 部分吻合需再確認 */
export type SafetyTier = 1 | 2 | 3

export const SAFETY_TIERS: SafetyTier[] = [1, 2, 3]

export type ConditionKey =
  | 'nameExact'
  | 'namePartial'
  | 'subExact'
  | 'subPartial'
  | 'countEqual'
  | 'countFewer'
  | 'countMore'
  | 'folderSizeEqual'
  | 'folderBigger'
  | 'folderSmaller'
  | 'fileSizeEqual'
  | 'fileBigger'
  | 'fileSmaller'
  | 'dateEqual'
  | 'dateNewer'
  | 'dateOlder'
  | 'quickEqual'
  | 'quickDiffer'
  | 'shaEqual'
  | 'shaDiffer'

/** gate = 判斷條件；decision = 只決定留哪一份；negative = 命中即永不建議刪除 */
export type ConditionRole = 'gate' | 'decision' | 'negative'

export interface ConditionDef {
  key: ConditionKey
  target: 'file' | 'folder'
  role: ConditionRole
  labelKey: TranslationKey
}

const FILE_CONDITIONS: ConditionDef[] = [
  { key: 'nameExact', target: 'file', role: 'gate', labelKey: 'condNameExact' },
  { key: 'namePartial', target: 'file', role: 'gate', labelKey: 'condNamePartial' },
  { key: 'subExact', target: 'file', role: 'gate', labelKey: 'condSubExact' },
  { key: 'subPartial', target: 'file', role: 'gate', labelKey: 'condSubPartial' },
  { key: 'fileSizeEqual', target: 'file', role: 'gate', labelKey: 'condFileSizeEqual' },
  { key: 'fileBigger', target: 'file', role: 'decision', labelKey: 'condFileBigger' },
  { key: 'fileSmaller', target: 'file', role: 'decision', labelKey: 'condFileSmaller' },
  { key: 'dateEqual', target: 'file', role: 'gate', labelKey: 'condDateEqual' },
  { key: 'dateNewer', target: 'file', role: 'decision', labelKey: 'condDateNewer' },
  { key: 'dateOlder', target: 'file', role: 'decision', labelKey: 'condDateOlder' },
  { key: 'quickEqual', target: 'file', role: 'gate', labelKey: 'condQuickEqual' },
  { key: 'quickDiffer', target: 'file', role: 'negative', labelKey: 'condQuickDiffer' },
  { key: 'shaEqual', target: 'file', role: 'gate', labelKey: 'condShaEqual' },
  { key: 'shaDiffer', target: 'file', role: 'negative', labelKey: 'condShaDiffer' }
]

const FOLDER_CONDITIONS: ConditionDef[] = [
  { key: 'nameExact', target: 'folder', role: 'gate', labelKey: 'condNameExact' },
  { key: 'namePartial', target: 'folder', role: 'gate', labelKey: 'condNamePartial' },
  { key: 'subExact', target: 'folder', role: 'gate', labelKey: 'condSubExact' },
  { key: 'subPartial', target: 'folder', role: 'gate', labelKey: 'condSubPartial' },
  { key: 'countEqual', target: 'folder', role: 'gate', labelKey: 'condCountEqual' },
  { key: 'countFewer', target: 'folder', role: 'decision', labelKey: 'condCountFewer' },
  { key: 'countMore', target: 'folder', role: 'decision', labelKey: 'condCountMore' },
  { key: 'folderSizeEqual', target: 'folder', role: 'gate', labelKey: 'condFolderSizeEqual' },
  { key: 'folderBigger', target: 'folder', role: 'decision', labelKey: 'condFolderBigger' },
  { key: 'folderSmaller', target: 'folder', role: 'decision', labelKey: 'condFolderSmaller' },
  { key: 'fileSizeEqual', target: 'folder', role: 'gate', labelKey: 'condFileSizeEqual' },
  { key: 'fileBigger', target: 'folder', role: 'decision', labelKey: 'condFileBigger' },
  { key: 'fileSmaller', target: 'folder', role: 'decision', labelKey: 'condFileSmaller' },
  { key: 'dateEqual', target: 'folder', role: 'gate', labelKey: 'condDateEqual' },
  { key: 'dateNewer', target: 'folder', role: 'decision', labelKey: 'condDateNewer' },
  { key: 'dateOlder', target: 'folder', role: 'decision', labelKey: 'condDateOlder' },
  { key: 'quickEqual', target: 'folder', role: 'gate', labelKey: 'condQuickEqual' },
  { key: 'quickDiffer', target: 'folder', role: 'negative', labelKey: 'condQuickDiffer' },
  { key: 'shaEqual', target: 'folder', role: 'gate', labelKey: 'condShaEqual' },
  { key: 'shaDiffer', target: 'folder', role: 'negative', labelKey: 'condShaDiffer' }
]

export function conditionsFor(target: 'file' | 'folder'): ConditionDef[] {
  return target === 'file' ? FILE_CONDITIONS : FOLDER_CONDITIONS
}

export function conditionDef(target: 'file' | 'folder', key: ConditionKey): ConditionDef | undefined {
  return conditionsFor(target).find((item) => item.key === key)
}

/** 每一組的可勾選條件；enabled 表示該組是否參與判定（第三組預設關閉） */
export interface TierRule {
  enabled: boolean
  conditions: ConditionKey[]
}

export interface SafetyConfig {
  file: TierRule[]
  folder: TierRule[]
  /** 檔案模式的下層資料夾層數；0 表示不分層全部比對（預設） */
  subDepthFile?: number
  /** 資料夾模式的下層資料夾層數；1 表示只比對目標根目錄下第一層 */
  subDepthFolder?: number
  /** 條件一：目前要比對的對象（檔案／資料夾擇一） */
  lastTarget?: 'file' | 'folder'
  /** 條件二：目前選用的安全組 */
  lastTier?: SafetyTier
}

/** 下層資料夾最多可比對的層數 */
export const MAX_SUB_DEPTH = 10

/** 0 表示不限層數；其餘夾在 1～10 */
export function clampSubDepth(value: unknown, fallback = 1): number {
  const depth = Number(value)
  if (!Number.isFinite(depth)) return fallback
  return Math.min(MAX_SUB_DEPTH, Math.max(0, Math.round(depth)))
}

/** 目前對象要套用的下層層數；0 表示不限 */
export function subDepthFor(config: SafetyConfig, target: 'file' | 'folder'): number {
  return target === 'file'
    ? clampSubDepth(config.subDepthFile, 0)
    : clampSubDepth(config.subDepthFolder, 1)
}

export const DEFAULT_SAFETY_CONFIG: SafetyConfig = {
  // 第一組：安全比對（名稱完全相同＋內容相同/較小較舊或檔案數較少，且排除不同專案／版本目錄）
  // 第二組：日期較舊但其他相同（指紋＋名稱＋大小＋數量一致；下層名稱不設限）
  // 第三組：模糊比對（名稱相同＋下層名稱部分相同＋資料夾檔案數量較少）
  file: [
    { enabled: true, conditions: ['shaEqual', 'nameExact', 'fileSmaller', 'dateOlder'] },
    { enabled: true, conditions: ['quickEqual', 'nameExact', 'fileSizeEqual', 'dateOlder'] },
    { enabled: false, conditions: ['nameExact', 'subPartial'] }
  ],
  folder: [
    { enabled: true, conditions: ['shaEqual', 'nameExact', 'countFewer', 'dateOlder'] },
    { enabled: true, conditions: ['quickEqual', 'nameExact', 'countEqual', 'folderSizeEqual', 'dateOlder'] },
    { enabled: false, conditions: ['nameExact', 'subPartial', 'countFewer'] }
  ],
  subDepthFile: 0,
  subDepthFolder: 1,
  lastTarget: 'file',
  lastTier: 1
}

const ALL_CONDITION_KEYS = new Set<ConditionKey>([
  ...FILE_CONDITIONS.map((item) => item.key),
  ...FOLDER_CONDITIONS.map((item) => item.key)
])

/** 副本後綴：`(1)`、`_副本`、`-copy`、`拷貝`、尾隨空白等 */
const COPY_SUFFIX = /([\s_-]*(?:副本|拷貝|拷贝|複製|复制|copy)(?:[\s_-]*\d+)?|[\s_-]*[(（[【]\s*\d+\s*[)）\]】])\s*$/u

function splitExtension(name: string): [string, string] {
  const index = name.lastIndexOf('.')
  if (index <= 0 || index === name.length - 1) return [name, '']
  return [name.slice(0, index), name.slice(index)]
}

/** 模糊名稱：忽略大小寫與全半角差異，並去掉副本編號與尾隨空白 */
export function normalizeName(name: string): string {
  const [rawBase, ext] = splitExtension(name.normalize('NFKC').toLowerCase())
  let base = rawBase
  while (COPY_SUFFIX.test(base)) base = base.replace(COPY_SUFFIX, '')
  base = base.replace(/\s+/g, ' ').trim()
  return `${base || rawBase.trim()}${ext}`
}

type Facts = Record<ConditionKey, boolean | null>

function emptyFacts(): Facts {
  const facts = {} as Facts
  for (const key of ALL_CONDITION_KEYS) facts[key] = null
  return facts
}

function sameValue<T>(values: T[]): boolean {
  return values.length > 1 && values.every((value) => value === values[0])
}

/**
 * 把一個重複群組轉成條件比對結果；null 代表該條件不適用。
 * 下層名稱條件比較的是「從比對根目錄往下、不包含自己名稱」的資料夾名稱序列。
 */
export function groupFacts(group: CompareGroup): Facts {
  const facts = emptyFacts()
  const names = group.items.map((item) => item.name)
  const isSingleRef = group.items.length === 1
  facts.nameExact = !group.nameDiffers
  facts.namePartial = isSingleRef ? !group.nameDiffers : sameValue(names.map(normalizeName))
  const subPaths = group.items.map((item) => item.relParents ?? [])
  facts.subExact = isSingleRef ? true : sameValue(subPaths.map((items) => items.join('\u0000')))
  facts.subPartial = isSingleRef ? true : sameValue(subPaths.map((items) => items.map(normalizeName).join('\u0000')))
  facts.dateEqual = isSingleRef ? true : sameValue(group.items.map((item) => Math.floor(item.mtime / 1000)))
  facts.fileSizeEqual = isSingleRef ? true : sameValue(group.items.map((item) => item.size))
  const kind = group.hashKind ?? 'name'
  facts.quickEqual = kind !== 'name'
  facts.shaEqual = kind === 'sha'
  facts.quickDiffer = false
  facts.shaDiffer = false
  if (group.kind === 'folder') {
    facts.countEqual = sameValue(group.items.map((item) => item.members.length))
    facts.folderSizeEqual = sameValue(group.items.map((item) => item.size))
  }
  return facts
}

export interface TierVerdict {
  tier: SafetyTier
  /** 命中否定條件：永不建議刪除 */
  unsafe: boolean
  /** 實際命中的判斷條件 */
  matched: ConditionKey[]
}

function gatesFor(target: 'file' | 'folder', rule: TierRule): ConditionKey[] {
  return rule.conditions.filter((key) => conditionDef(target, key)?.role === 'gate')
}

const PROJECT_SUBDIR_MARKERS = new Set(['src', 'main', 'renderer', 'preload', 'shared', 'lib', 'app', 'tests', 'test', 'dist', 'build', 'out'])
const VERSION_SUFFIX_RE = /(?:^|[\s_-])v?\d+(?:\.\d+)*$/i

/**
 * 檢查群組內項目是否位於不同的專案或版本目錄下（例如 stock-pro-main副本2/_backups 與 tsbs-v2拷貝2/_backups，
 * 或 DB-Cleaner/src/main 與 DB-Cleaner v2/src/main）。
 * 若屬於不同專案／版本脈絡，則不應自動建議刪除。
 */
export function hasConflictingProjectContext(group: CompareGroup): boolean {
  if (group.items.length < 2) return false
  const projectRoots = new Set<string>()
  const parentBases = new Set<string>()
  for (const item of group.items) {
    const parts = item.path.split(/[\\/]/).filter(Boolean)
    if (parts.length < 2) continue
    const parent = parts[parts.length - 2]
    const looksLikeAppOrVersion = /[-_]|v?\d+(?:\.\d+)*$|副本|拷貝|拷贝|copy/i.test(parent)
    if (looksLikeAppOrVersion) {
      parentBases.add(normalizeName(parent).replace(VERSION_SUFFIX_RE, '').trim())
    }

    if (parts.length >= 3) {
      const markerIndex = parts.findIndex((seg, idx) => idx > 0 && idx < parts.length - 1 && PROJECT_SUBDIR_MARKERS.has(seg.toLowerCase()))
      if (markerIndex > 0) {
        projectRoots.add(parts[markerIndex - 1].toLowerCase())
        continue
      }
      if (VERSION_SUFFIX_RE.test(parent)) {
        projectRoots.add(parent.toLowerCase())
      }
    }
  }
  return projectRoots.size > 1 || parentBases.size > 1
}

/** 依使用者配置判定群組落在哪一組；第三組為保底 */
export function classifyGroup(group: CompareGroup, config: SafetyConfig = DEFAULT_SAFETY_CONFIG): TierVerdict {
  if (hasConflictingProjectContext(group)) {
    return { tier: 3, unsafe: true, matched: [] }
  }
  const target = group.kind
  const rules = config[target] ?? []
  const facts = groupFacts(group)
  for (let index = 0; index < rules.length; index += 1) {
    const rule = rules[index]
    if (!rule?.enabled) continue
    const gates = gatesFor(target, rule)
    if (gates.length === 0) continue
    if (gates.every((key) => facts[key] === true)) {
      return { tier: (index + 1) as SafetyTier, unsafe: false, matched: gates }
    }
  }
  const unsafe = rules.some(
    (rule) =>
      rule.enabled &&
      rule.conditions.some((key) => conditionDef(target, key)?.role === 'negative' && facts[key] === true)
  )
  return { tier: 3, unsafe, matched: [] }
}

/** 需要讀到哪一層內容：none 只比名稱、quick 加指紋、full 才算 SHA-256 */
export function contentModeFor(
  config: SafetyConfig,
  targets: { file: boolean; folder: boolean },
  /** 使用者勾選「完整 SHA-256」時直接算到最深的雜湊 */
  full = false
): CompareContentMode {
  if (full) return 'full'
  const rules: TierRule[] = []
  if (targets.file) rules.push(...(config.file ?? []))
  if (targets.folder) rules.push(...(config.folder ?? []))
  const enabled = rules.filter((rule) => rule.enabled)
  if (enabled.some((rule) => rule.conditions.includes('quickEqual'))) return 'quick'
  return 'none'
}

/** 條件二選中的組：深度由該組已勾條件推導（SHA→完整、指紋→64KB、都没有→只比名稱） */
export function contentModeForTier(
  config: SafetyConfig,
  target: 'file' | 'folder',
  tier: SafetyTier
): CompareContentMode {
  const rule = config[target]?.[tier - 1]
  if (!rule) return 'none'
  if (rule.conditions.includes('shaEqual')) return 'full'
  if (rule.conditions.includes('quickEqual')) return 'quick'
  return 'none'
}

export function tierCounts(groups: CompareGroup[], config: SafetyConfig): Record<SafetyTier, number> {
  const counts: Record<SafetyTier, number> = { 1: 0, 2: 0, 3: 0 }
  for (const group of groups) counts[classifyGroup(group, config).tier] += 1
  return counts
}

const KEY_SET = ALL_CONDITION_KEYS

/** 讀取設定檔時修復任意損壞的三組條件設定 */
export function sanitizeSafetyConfig(input: unknown): SafetyConfig {
  const source = (input ?? {}) as {
    file?: unknown
    folder?: unknown
    parentDepth?: unknown
    subDepthFile?: unknown
    subDepthFolder?: unknown
    lastTarget?: unknown
    lastTier?: unknown
  }
  const sanitizeRules = (value: unknown, target: 'file' | 'folder'): TierRule[] => {
    const available = new Set(conditionsFor(target).map((item) => item.key))
    const list = Array.isArray(value) ? value : []
    return SAFETY_TIERS.map((tier, index) => {
      const fallback = DEFAULT_SAFETY_CONFIG[target][index]
      const raw = list[index] as Partial<TierRule> | undefined
      if (!raw || typeof raw !== 'object') return { ...fallback, conditions: [...fallback.conditions] }
      const conditions = Array.isArray(raw.conditions)
        ? raw.conditions.filter(
            (key): key is ConditionKey => typeof key === 'string' && KEY_SET.has(key as ConditionKey) && available.has(key as ConditionKey)
          )
        : [...fallback.conditions]
      return {
        // 第一、二組永遠可用；第三組依使用者設定
        enabled: tier === 3 ? raw.enabled === true : raw.enabled !== false,
        conditions: [...new Set(conditions)]
      }
    })
  }
  return {
    file: sanitizeRules(source.file, 'file'),
    folder: sanitizeRules(source.folder, 'folder'),
    subDepthFile: clampSubDepth(source.subDepthFile, 0),
    // 舊版只有 parentDepth，沿用其值作為資料夾模式的起始層數
    subDepthFolder: clampSubDepth(source.subDepthFolder ?? source.parentDepth, 1),
    lastTarget: source.lastTarget === 'folder' ? 'folder' : 'file',
    lastTier: source.lastTier === 2 || source.lastTier === 3 ? source.lastTier : 1
  }
}
