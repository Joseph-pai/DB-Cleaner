export interface ResultTreeEntry<T> {
  /** 葉節點唯一鍵（同一實體路徑可能出現在多個群組） */
  key: string
  path: string
  name: string
  isDirectory: boolean
  item: T
}

export interface ResultTreeLeaf<T> extends ResultTreeEntry<T> {
  /** 最後一段資料夾名稱，供除錯與測試比對 */
  parent: string
}

export interface ResultTreeFolder<T> {
  /** 相對路徑組成的穩定鍵，可作為展開狀態的索引 */
  key: string
  name: string
  folders: ResultTreeFolder<T>[]
  leaves: ResultTreeLeaf<T>[]
}

function splitPath(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean)
}

function sortFolder<T>(
  folder: ResultTreeFolder<T>,
  compareLeaves: (left: ResultTreeLeaf<T>, right: ResultTreeLeaf<T>) => number
): void {
  folder.folders.sort((left, right) => left.name.localeCompare(right.name))
  folder.leaves.sort(compareLeaves)
  for (const child of folder.folders) sortFolder(child, compareLeaves)
}

/**
 * 依所有項目的共同上層資料夾建立樹狀結構。
 * 上層共同段不重複顯示，只保留彼此不同的資料夾層級。
 */
export function buildResultTree<T>(
  entries: ResultTreeEntry<T>[],
  compareLeaves: (left: ResultTreeLeaf<T>, right: ResultTreeLeaf<T>) => number = (left, right) =>
    left.name.localeCompare(right.name)
): ResultTreeFolder<T> {
  const root: ResultTreeFolder<T> = { key: '', name: '', folders: [], leaves: [] }
  if (entries.length === 0) return root

  const directories = entries.map((entry) => splitPath(entry.path).slice(0, -1))
  const first = directories[0]
  let common = first.length
  for (const segments of directories.slice(1)) {
    let index = 0
    while (index < common && index < segments.length && segments[index] === first[index]) index += 1
    common = index
  }

  const lookup = new Map<string, ResultTreeFolder<T>>()
  for (const entry of entries) {
    const relative = splitPath(entry.path).slice(0, -1).slice(common)
    let folder = root
    let folderKey = ''
    for (const name of relative) {
      folderKey = folderKey ? `${folderKey}/${name}` : name
      let next = lookup.get(folderKey)
      if (!next) {
        next = { key: folderKey, name, folders: [], leaves: [] }
        lookup.set(folderKey, next)
        folder.folders.push(next)
      }
      folder = next
    }
    folder.leaves.push({
      key: entry.key,
      path: entry.path,
      name: entry.name,
      isDirectory: entry.isDirectory,
      item: entry.item,
      parent: relative.length > 0 ? relative[relative.length - 1] : ''
    })
  }

  sortFolder(root, compareLeaves)
  return root
}

/** 樹中所有可展開資料夾的鍵，供「全展開／全收合」使用 */
export function collectResultTreeFolderKeys<T>(folder: ResultTreeFolder<T>, keys: string[] = []): string[] {
  for (const child of folder.folders) {
    keys.push(child.key)
    collectResultTreeFolderKeys(child, keys)
  }
  return keys
}

/** 節點底下所有葉項目（含子資料夾） */
export function collectResultTreeLeaves<T>(folder: ResultTreeFolder<T>, leaves: ResultTreeLeaf<T>[] = []): ResultTreeLeaf<T>[] {
  leaves.push(...folder.leaves)
  for (const child of folder.folders) collectResultTreeLeaves(child, leaves)
  return leaves
}
