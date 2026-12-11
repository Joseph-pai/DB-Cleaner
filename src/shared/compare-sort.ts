import type { CompareGroup } from './types'

export type CompareSort = 'size' | 'date-desc' | 'date-asc' | 'name'

/** 群組日期以群組內最新的修改時間為基準 */
export function groupSortTime(group: CompareGroup): number {
  return group.items.reduce((latest, item) => Math.max(latest, item.mtime), 0)
}

export function sortCompareGroups<T extends { group: CompareGroup }>(entries: T[], sort: CompareSort): T[] {
  const sorted = [...entries]
  sorted.sort((left, right) => {
    if (sort === 'name') {
      return left.group.items[0].name.localeCompare(right.group.items[0].name)
    }
    if (sort === 'date-desc' || sort === 'date-asc') {
      const delta = groupSortTime(left.group) - groupSortTime(right.group)
      if (delta !== 0) return sort === 'date-desc' ? -delta : delta
      return right.group.size - left.group.size
    }
    return right.group.size - left.group.size
  })
  return sorted
}
