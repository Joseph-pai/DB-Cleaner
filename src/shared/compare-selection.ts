import type { CompareGroup, CompareItem } from './types'

export interface CompareSelectionValidation {
  valid: boolean
  errors: string[]
  invalidGroups: string[]
  selectedItems: CompareItem[]
  selectedBytes: number
}

export function isSameOrWithin(root: string, target: string): boolean {
  const normalize = (path: string) => {
    const value = path.replace(/[\\/]+$/, '')
    return /^[a-zA-Z]:[\\/]/.test(value) ? value.toLowerCase() : value
  }
  const parent = normalize(root)
  const child = normalize(target)
  return child === parent || child.startsWith(`${parent}/`) || child.startsWith(`${parent}\\`)
}

/** 驗證每組主要保留、群組剩餘份數與跨群組實體檔案保留。 */
export function validateCompareSelection(
  groups: CompareGroup[],
  keeps: Record<string, string>,
  selectedPaths: string[]
): CompareSelectionValidation {
  const selected = new Set(selectedPaths)
  const allItems = groups.flatMap((group) => group.items)
  const selectedItems = allItems.filter((item) => selected.has(item.path))
  const selectedFolders = selectedItems.filter((item) => item.isDirectory)
  const effectivelySelected = (item: CompareItem) =>
    selected.has(item.path) || selectedFolders.some((folder) => isSameOrWithin(folder.path, item.path))

  const errors: string[] = []
  const invalidGroups = new Set<string>()
  for (const group of groups) {
    const keep = keeps[group.id]
    const groupSelected = group.items.filter((item) => effectivelySelected(item))
    // 只有被勾選清理的群組才需要檢查保留；未勾選的群組可先略過
    if (groupSelected.length === 0) continue
    // 結果清單只顯示目標項目時，來源／受保護副本不在清單中，屬於必然保留，全部目標項目皆可清理
    if (!group.items.some((item) => item.side === 'source')) continue
    if (!keep || !group.items.some((item) => item.path === keep)) {
      invalidGroups.add(group.id)
      errors.push(`群組 ${group.id} 尚未手動指定主要保留`)
      continue
    }
    if (effectivelySelected(group.items.find((item) => item.path === keep)!)) {
      invalidGroups.add(group.id)
      errors.push(`群組 ${group.id} 的主要保留不可清理`)
    }
    if (group.items.every(effectivelySelected)) {
      invalidGroups.add(group.id)
      errors.push(`群組 ${group.id} 必須至少保留一份`)
    }
  }

  const physicalOccurrences = new Map<string, { selected: boolean; groupId: string }[]>()
  for (const group of groups) {
    for (const item of group.items) {
      for (const member of item.members) {
        const occurrences = physicalOccurrences.get(member.physicalId) ?? []
        occurrences.push({ selected: effectivelySelected(item), groupId: group.id })
        physicalOccurrences.set(member.physicalId, occurrences)
      }
    }
  }
  const sourceGroups = new Set(
    groups.filter((group) => group.items.some((item) => item.side === 'source')).map((group) => group.id)
  )
  for (const [id, occurrences] of physicalOccurrences) {
    // 全部出現在目標側群組時，來源／保護副本不在清單中，仍保有原始檔
    if (occurrences.every((occurrence) => !sourceGroups.has(occurrence.groupId))) continue
    if (occurrences.length > 1 && occurrences.every((occurrence) => occurrence.selected)) {
      errors.push(`實體檔案 ${id} 的所有參照都被選取，必須保留一份`)
      for (const occurrence of occurrences) invalidGroups.add(occurrence.groupId)
    }
  }

  const uniqueMembers = new Map<string, number>()
  for (const item of selectedItems) {
    for (const member of item.members) uniqueMembers.set(member.physicalId, member.size)
  }
  return {
    valid: selectedItems.length > 0 && errors.length === 0,
    errors: selectedItems.length === 0 ? ['尚未勾選清理項目', ...errors] : errors,
    invalidGroups: [...invalidGroups],
    selectedItems,
    selectedBytes: [...uniqueMembers.values()].reduce((sum, size) => sum + size, 0)
  }
}
