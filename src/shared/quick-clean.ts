import type {
  CompareGroup,
  CompareItem,
  FileEntry,
  OperationGuard,
  OperationGuardItem
} from './types'
import { fileExtension } from './format'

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

function guardItem(group: CompareGroup, item: CompareItem): OperationGuardItem {
  return {
    path: item.path,
    isDirectory: item.isDirectory,
    size: item.isDirectory ? null : item.size,
    mtime: item.mtime,
    hash: group.kind === 'file' && /^[0-9a-f]{64}$/.test(group.hash) ? group.hash : undefined
  }
}

/** 删除前复核待清理项与保留项，避免扫描后的变动被误删。 */
export function buildQuickCleanGuard(
  groups: CompareGroup[],
  keeps: Record<string, string>,
  selectedPaths: string[]
): OperationGuard {
  const selected = new Set(selectedPaths)
  const items: OperationGuardItem[] = []
  const keepItems: OperationGuardItem[] = []
  for (const group of groups) {
    const groupSelected = group.items.some((item) => selected.has(item.path))
    if (!groupSelected) continue
    for (const item of group.items) {
      if (selected.has(item.path)) items.push(guardItem(group, item))
    }
    const keep = group.items.find((item) => item.path === keeps[group.id])
    if (keep) keepItems.push(guardItem(group, keep))
  }
  return { items, keeps: keepItems }
}
