import type {
  CompareGroup,
  CompareItem,
  FileEntry,
  OperationGuard,
  OperationGuardItem
} from './types'
import { fileExtension } from './format'

export type QuickCleanKindFilter = 'all' | 'file' | 'folder'

export function filterQuickCleanGroups(
  groups: CompareGroup[],
  filter: QuickCleanKindFilter
): CompareGroup[] {
  return filter === 'all' ? groups : groups.filter((group) => group.kind === filter)
}

/** 全選／清除只作用於目前可見群組，隱藏群組的既有選擇保持不變。 */
export function setQuickCleanVisibleSelection(
  visibleGroups: CompareGroup[],
  selectedGroups: string[],
  select: boolean
): string[] {
  const visible = new Set(visibleGroups.map((group) => group.id))
  if (!select) return selectedGroups.filter((id) => !visible.has(id))
  return [...new Set([...selectedGroups, ...visible])]
}

/** 只移除實際成功的副本；同組失敗或略過的項目與保留份繼續留在結果中。 */
export function updateQuickCleanGroupsAfterOperation(
  groups: CompareGroup[],
  attemptedGroups: string[],
  keeps: Record<string, string>,
  successfulPaths: string[]
): { groups: CompareGroup[]; completedGroupIds: string[] } {
  const attempted = new Set(attemptedGroups)
  const successful = new Set(successfulPaths)
  const completedGroupIds: string[] = []
  const nextGroups = groups.flatMap((group) => {
    if (!attempted.has(group.id)) return [group]
    const items = group.items.filter((item) => item.path === keeps[group.id] || !successful.has(item.path))
    if (items.length <= 1) {
      completedGroupIds.push(group.id)
      return []
    }
    return [{ ...group, items }]
  })
  return { groups: nextGroups, completedGroupIds }
}

/** 将已选群组中保留份以外的路径转换为待清理清单。 */
export function quickCleanSelectedPaths(
  groups: CompareGroup[],
  selectedGroups: string[],
  keeps: Record<string, string>
): string[] {
  const selected = new Set(selectedGroups)
  return groups
    .filter((group) => selected.has(group.id))
    .flatMap((group) => group.items.filter((item) => item.path !== keeps[group.id]).map((item) => item.path))
}

export function quickCleanFileEntry(item: CompareItem): FileEntry {
  return {
    name: item.name,
    path: item.path,
    isDirectory: item.isDirectory,
    size: item.isDirectory ? null : item.size,
    mtime: item.mtime,
    ext: item.isDirectory ? '' : fileExtension(item.name)
  }
}

function guardItem(
  group: CompareGroup,
  item: CompareItem,
  folderHashes: Record<string, string>
): OperationGuardItem {
  return {
    path: item.path,
    isDirectory: item.isDirectory,
    size: item.isDirectory ? null : item.size,
    mtime: item.mtime,
    hash: group.kind === 'file' && /^[0-9a-f]{64}$/.test(group.hash) ? group.hash : undefined,
    treeHash: item.isDirectory ? folderHashes[item.path] : undefined
  }
}

/** 删除前复核待清理项与保留项，避免扫描后的变动被误删。 */
export function buildQuickCleanGuard(
  groups: CompareGroup[],
  keeps: Record<string, string>,
  selectedPaths: string[],
  folderHashes: Record<string, string> = {}
): OperationGuard {
  const selected = new Set(selectedPaths)
  const items: OperationGuardItem[] = []
  const keepItems: OperationGuardItem[] = []
  for (const group of groups) {
    const groupSelected = group.items.some((item) => selected.has(item.path))
    if (!groupSelected) continue
    for (const item of group.items) {
      if (selected.has(item.path)) items.push(guardItem(group, item, folderHashes))
    }
    const keep = group.items.find((item) => item.path === keeps[group.id])
    if (keep) keepItems.push(guardItem(group, keep, folderHashes))
  }
  return { items, keeps: keepItems }
}
