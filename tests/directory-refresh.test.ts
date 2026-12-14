import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbCleanerApi } from '../src/preload/index.d.ts'
import type { FileEntry } from '../src/shared/types'
import { useAppStore } from '../src/renderer/src/store'

declare global {
  const window: { api: DbCleanerApi }
}

function entry(path: string, isDirectory = false): FileEntry {
  return {
    name: path.split('/').pop() ?? path,
    path,
    isDirectory,
    size: isDirectory ? null : 10,
    mtime: 1,
    ext: ''
  }
}

const readDir = vi.fn<DbCleanerApi['readDir']>()
const existingPaths = vi.fn<DbCleanerApi['existingPaths']>()

vi.stubGlobal('window', {
  api: {
    readDir,
    existingPaths
  }
})

describe('directory refresh', () => {
  beforeEach(() => {
    readDir.mockReset()
    existingPaths.mockReset()
    useAppStore.setState({
      cwd: '/drive',
      entries: [],
      skippedCount: 0,
      loadingDir: false,
      dirError: null,
      directoryVersion: 4,
      expanded: {},
      children: {},
      loadingChildren: [],
      activeEntry: null,
      selection: [],
      selectionExcludes: [],
      showHidden: false,
      showSystemFiles: false,
      deepSearch: { active: false, running: false, items: [], truncated: false },
      scan: { status: 'idle', jobId: null, progress: null, result: null, error: null, errorKind: null }
    })
  })

  it('reloads every loaded directory while preserving expansion and existing selections', async () => {
    const keep = entry('/drive/keep', true)
    const nested = entry('/drive/keep/new-folder', true)
    const newFile = entry('/drive/new.txt')
    const removed = entry('/drive/removed.txt')
    const scan = { status: 'running' as const, jobId: 'scan-1', progress: null, result: null, error: null, errorKind: null }
    useAppStore.setState({
      entries: [keep, removed],
      children: {
        '/drive': [keep],
        '/drive/keep': [],
        '/drive/collapsed': []
      },
      expanded: { '/drive': true, '/drive/keep': true, '/drive/collapsed': false },
      selection: [keep.path, removed.path],
      selectionExcludes: ['/drive/removed/excluded.txt'],
      activeEntry: removed,
      deepSearch: { active: true, running: false, items: [keep, removed], truncated: false },
      scan
    })
    readDir.mockImplementation(async (path: string) => {
      if (path === '/drive') return { path, entries: [keep, newFile], skipped: [] }
      if (path === '/drive/keep') return { path, entries: [nested], skipped: [] }
      if (path === '/drive/collapsed') return { path, entries: [], skipped: [] }
      throw new Error(`unexpected path: ${path}`)
    })
    existingPaths.mockResolvedValue([keep.path])

    await useAppStore.getState().reloadDir()

    expect(readDir.mock.calls.map(([path]) => path).sort()).toEqual([
      '/drive',
      '/drive/collapsed',
      '/drive/keep'
    ])
    const state = useAppStore.getState()
    expect(state.directoryVersion).toBe(5)
    expect(state.entries.map((item) => item.path)).toEqual([keep.path, newFile.path])
    expect(state.children['/drive/keep']?.map((item) => item.path)).toEqual([nested.path])
    expect(state.expanded).toEqual({ '/drive': true, '/drive/keep': true, '/drive/collapsed': false })
    expect(state.selection).toEqual([keep.path])
    expect(state.selectionExcludes).toEqual([])
    expect(state.activeEntry).toBeNull()
    expect(state.deepSearch.items.map((item) => item.path)).toEqual([keep.path])
    expect(state.scan).toBe(scan)
    expect(state.loadingDir).toBe(false)
  })

  it('notifies other trees even when no current directory is available', async () => {
    useAppStore.setState({ cwd: '' })

    await useAppStore.getState().reloadDir()

    expect(useAppStore.getState().directoryVersion).toBe(5)
    expect(readDir).not.toHaveBeenCalled()
    expect(existingPaths).not.toHaveBeenCalled()
  })
})
