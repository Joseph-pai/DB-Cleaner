import { describe, expect, it } from 'vitest'
import { sortEntries } from '../src/shared/sort'
import type { FileEntry } from '../src/shared/types'

function entry(name: string, overrides: Partial<FileEntry> = {}): FileEntry {
  return {
    name,
    path: `/tmp/${name}`,
    isDirectory: false,
    size: 0,
    mtime: 0,
    ext: '',
    ...overrides
  }
}

describe('sortEntries', () => {
  it('資料夾永遠排在檔案前面（升冪與降冪皆同）', () => {
    const list = [entry('a.txt', { size: 10 }), entry('folder', { isDirectory: true }), entry('b.txt', { size: 5 })]
    expect(sortEntries(list, 'name', 'asc').map((item) => item.name)).toEqual(['folder', 'a.txt', 'b.txt'])
    expect(sortEntries(list, 'name', 'desc').map((item) => item.name)).toEqual(['folder', 'b.txt', 'a.txt'])
  })

  it('依名稱自然排序（數字視為數值）', () => {
    const list = [entry('file10.txt'), entry('file2.txt'), entry('file1.txt')]
    expect(sortEntries(list, 'name', 'asc').map((item) => item.name)).toEqual(['file1.txt', 'file2.txt', 'file10.txt'])
  })

  it('依大小排序，未知大小視為 -1', () => {
    const list = [entry('big', { size: 300 }), entry('unknown', { size: null }), entry('small', { size: 20 })]
    expect(sortEntries(list, 'size', 'asc').map((item) => item.name)).toEqual(['unknown', 'small', 'big'])
    expect(sortEntries(list, 'size', 'desc').map((item) => item.name)).toEqual(['big', 'small', 'unknown'])
  })

  it('依修改時間與類型排序', () => {
    const list = [entry('b.jpg', { mtime: 200, ext: 'jpg' }), entry('a.mp3', { mtime: 100, ext: 'mp3' })]
    expect(sortEntries(list, 'mtime', 'asc').map((item) => item.name)).toEqual(['a.mp3', 'b.jpg'])
    expect(sortEntries(list, 'type', 'asc').map((item) => item.name)).toEqual(['b.jpg', 'a.mp3'])
  })

  it('大小相同時以名稱作為次要排序', () => {
    const list = [entry('z.txt', { size: 5 }), entry('a.txt', { size: 5 })]
    expect(sortEntries(list, 'size', 'asc').map((item) => item.name)).toEqual(['a.txt', 'z.txt'])
  })
})
