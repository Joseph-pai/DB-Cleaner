import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react'
import type { DeviceInfo, FileEntry, SortKey } from '../../shared/types'
import { formatBytes, formatDate } from '../../shared/format'
import { matchesKind, type FileKind } from '../../shared/file-kind'
import { sortEntries } from '../../shared/sort'
import {
  isAudioCandidate,
  isSupportedAudio,
  isSupportedImage,
  isVideoCandidate,
  previewSupport,
  THUMBNAIL_SIZES,
  unsupportedAudioMessage,
  type ThumbnailSize
} from '../../shared/media'
import { isProtectedPath } from '../../shared/protected-path'
import { isProtected } from '../../shared/protection'
import { isPathSelected, pathSelectionState, type SelectionState } from '../../shared/selection'
import { type TranslationKey } from '../../shared/i18n'
import { useAppStore } from './store'
import { useI18n, type Translate } from './i18n'
import { Icon, type IconName } from './components/Icon'
import { HistoryView } from './components/HistoryView'
import { CompareView } from './components/CompareView'
import { QuickCleanView } from './components/QuickCleanView'
import { OperationDialog, type OperationDialogRequest } from './components/OperationDialog'
import { SettingsModal } from './components/SettingsModal'
import { Thumbnail } from './components/Thumbnail'
import { VideoPreview } from './components/VideoPreview'
import { AudioPlayer } from './components/AudioPlayer'

interface LayoutState {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
  playerCollapsed: boolean
}

const LAYOUT_KEY = 'db-cleaner:layout'
const DEFAULT_LAYOUT: LayoutState = {
  leftWidth: 268,
  rightWidth: 330,
  leftCollapsed: false,
  rightCollapsed: false,
  playerCollapsed: true
}

function loadLayout(): LayoutState {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (!raw) return DEFAULT_LAYOUT
    return { ...DEFAULT_LAYOUT, ...(JSON.parse(raw) as Partial<LayoutState>) }
  } catch {
    return DEFAULT_LAYOUT
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

const VIDEO_EXT = new Set(['mp4', 'mov', 'mkv', 'avi', 'webm', 'wmv'])

function entryIcon(entry: FileEntry): { name: IconName; className: string } {
  if (entry.isDirectory) return { name: 'folder', className: 'folder' }
  if (isSupportedImage(entry.ext)) return { name: 'image', className: 'image' }
  if (isAudioCandidate(entry.ext)) return { name: 'music', className: 'audio' }
  if (VIDEO_EXT.has(entry.ext)) return { name: 'video', className: 'video' }
  return { name: 'file', className: '' }
}

function entryTypeLabel(t: Translate, entry: { isDirectory: boolean; ext: string }): string {
  if (entry.isDirectory) return t('typeFolder')
  return entry.ext ? entry.ext.toUpperCase() : t('typeFile')
}

function pathSegments(cwd: string, platform: string): { label: string; path: string }[] {
  if (!cwd) return []
  if (platform === 'win32') {
    const parts = cwd.split('\\').filter(Boolean)
    const crumbs: { label: string; path: string }[] = []
    let current = ''
    for (const part of parts) {
      current = current ? `${current}\\${part}` : `${part}\\`
      crumbs.push({ label: part, path: current })
    }
    return crumbs
  }
  const parts = cwd.split('/').filter(Boolean)
  if (parts.length === 0) return [{ label: '/', path: '/' }]
  const crumbs = [{ label: '/', path: '/' }]
  let current = ''
  for (const part of parts) {
    current = `${current}/${part}`
    crumbs.push({ label: part, path: current })
  }
  return crumbs
}

function deviceForPath(devices: DeviceInfo[], cwd: string): DeviceInfo | undefined {
  return devices
    .filter((device) => cwd === device.path || cwd.startsWith(device.path.endsWith('/') || device.path.endsWith('\\') ? device.path : `${device.path}/`) || cwd.startsWith(`${device.path}\\`))
    .sort((a, b) => b.path.length - a.path.length)[0]
}

function CheckBox({
  state,
  onChange,
  className,
  ariaLabel
}: {
  state: SelectionState
  onChange: () => void
  className?: string
  ariaLabel: string
}): ReactElement {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'partial'
  }, [state])
  return (
    <input
      ref={ref}
      type="checkbox"
      className={className}
      checked={state === 'full'}
      onChange={onChange}
      aria-label={ariaLabel}
    />
  )
}

function TreeRow({
  entry,
  depth,
  badge
}: {
  entry: FileEntry
  depth: number
  badge?: string
}): ReactElement {
  const expanded = useAppStore((state) => Boolean(state.expanded[entry.path]))
  const children = useAppStore((state) => state.children[entry.path])
  const loading = useAppStore((state) => state.loadingChildren.includes(entry.path))
  const active = useAppStore((state) => state.activeEntry?.path === entry.path)
  const checkedState = useAppStore((state) =>
    pathSelectionState(state.selection, state.selectionExcludes, entry.path)
  )
  const platform = useAppStore((state) => state.platform)
  const devices = useAppStore((state) => state.devices)
  const protectedPaths = useAppStore((state) => state.settings.protectedPaths)
  const systemExempt = useAppStore((state) => state.settings.systemProtectionExempt)
  const protectedItem =
    isProtectedPath(entry.path, platform, devices.map((d) => d.path), systemExempt) ||
    isProtected(entry.path, protectedPaths)
  const { t } = useI18n()
  const { toggleExpand, openDir, setActive, toggleChecked } = useAppStore.getState()

  return (
    <div>
      <div
        className={`tree-row${expanded ? ' expanded' : ''}${active ? ' active' : ''}`}
        style={{ paddingLeft: 4 + depth * 16 }}
      >
        <button
          className={`tree-toggle${children && children.length === 0 && expanded ? ' empty' : ''}`}
          onClick={() => void toggleExpand(entry.path)}
          aria-label={expanded ? t('collapse') : t('expand')}
        >
          <Icon name="chevron" className="sm" />
        </button>
        <CheckBox
          className="tree-check"
          state={checkedState}
          onChange={() => toggleChecked(entry.path)}
          ariaLabel={t('selectItem', { name: entry.name })}
        />
        <button
          className="tree-label"
          onClick={() => {
            void openDir(entry.path).then(() => setActive(entry))
            if (!expanded) void toggleExpand(entry.path)
          }}
          title={entry.path}
        >
          <Icon name="folder" />
          <span>{entry.name}</span>
          {protectedItem ? <span className="badge red">{t('badgeProtected')}</span> : null}
          {badge ? <span className="badge gray">{badge}</span> : null}
        </button>
      </div>
      {expanded ? (
        <div className="tree-children">
          {loading ? <div className="tree-loading">{t('loading')}</div> : null}
          {!loading && children && children.length === 0 ? <div className="tree-empty">{t('treeNoSubfolders')}</div> : null}
          {(children ?? []).map((child) => (
            <TreeRow key={child.path} entry={child} depth={0} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function DeviceTree(): ReactElement {
  const devices = useAppStore((state) => state.devices)
  const devicesLoading = useAppStore((state) => state.devicesLoading)
  const { t } = useI18n()

  const deviceEntry = (device: DeviceInfo): FileEntry => ({
    name: device.name,
    path: device.path,
    isDirectory: true,
    size: device.totalBytes,
    mtime: 0,
    ext: ''
  })

  return (
    <div className="tree-scroll">
      {devicesLoading ? <div className="tree-loading">{t('detectingDevices')}</div> : null}
      {!devicesLoading && devices.length === 0 ? <div className="tree-empty">{t('noDevices')}</div> : null}
      {devices.map((device) => (
        <TreeRow
          key={device.path}
          entry={deviceEntry(device)}
          depth={0}
          badge={device.removable ? t('external') : undefined}
        />
      ))}
    </div>
  )
}

/** 依名稱搜尋目前資料夾：不分大小寫、支援部分符合 */
function matchesNameQuery(name: string, query: string): boolean {
  const needle = query.trim().toLowerCase()
  return needle.length === 0 || name.toLowerCase().includes(needle)
}

/** 顯示相對於搜尋根目錄的上層路徑（根目錄本身顯示 .） */
function parentLabel(path: string, root: string): string {
  const index = path.lastIndexOf('/')
  const parent = index > 0 ? path.slice(0, index) : path
  if (!root) return parent
  if (parent === root) return '.'
  const prefix = root.endsWith('/') ? root : `${root}/`
  return parent.startsWith(prefix) ? parent.slice(prefix.length) || '.' : parent
}

function FileTable({ onPlay }: { onPlay: (entry: FileEntry) => void }): ReactElement {
  const entries = useAppStore((state) => state.entries)
  const sort = useAppStore((state) => state.sort)
  const activeEntry = useAppStore((state) => state.activeEntry)
  const selection = useAppStore((state) => state.selection)
  const selectionExcludes = useAppStore((state) => state.selectionExcludes)
  const folderSizes = useAppStore((state) => state.folderSizes)
  const loading = useAppStore((state) => state.loadingDir)
  const kindFilter = useAppStore((state) => state.kindFilter)
  const nameQuery = useAppStore((state) => state.nameQuery)
  const deepSearch = useAppStore((state) => state.deepSearch)
  const cwd = useAppStore((state) => state.cwd)
  const platform = useAppStore((state) => state.platform)
  const devices = useAppStore((state) => state.devices)
  const protectedPaths = useAppStore((state) => state.settings.protectedPaths)
  const systemExempt = useAppStore((state) => state.settings.systemProtectionExempt)
  const { openDir, setActive, toggleChecked, setSort, setSelection } = useAppStore.getState()
  const { t } = useI18n()
  const lastIndexRef = useRef<number | null>(null)

  const listEntries = deepSearch.active && nameQuery.trim() ? deepSearch.items : entries
  const deepActive = deepSearch.active && nameQuery.trim().length > 0
  const sorted = useMemo(
    () =>
      sortEntries(listEntries, sort.key, sort.order).filter(
        (entry) => matchesKind(entry.name, entry.isDirectory, kindFilter) && matchesNameQuery(entry.name, nameQuery)
      ),
    [listEntries, sort, kindFilter, nameQuery]
  )
  const allState: SelectionState =
    sorted.length === 0
      ? 'none'
      : sorted.every((entry) => isPathSelected(selection, selectionExcludes, entry.path))
        ? 'full'
        : sorted.some((entry) => pathSelectionState(selection, selectionExcludes, entry.path) !== 'none')
          ? 'partial'
          : 'none'

  const header = (key: SortKey, label: string, sortable = true) => (
    <th
      className={sortable ? 'sortable' : undefined}
      onClick={sortable ? () => setSort(key) : undefined}
      aria-sort={sort.key === key ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      {label}
      {sort.key === key ? (sort.order === 'asc' ? ' ↑' : ' ↓') : null}
    </th>
  )

  if (loading || (deepActive && deepSearch.running && sorted.length === 0)) {
    return (
      <div className="empty-state">
        <Icon name="refresh" />
        <strong>{t(deepActive ? 'searchingSubfolders' : 'readingDirectory')}</strong>
      </div>
    )
  }

  if (sorted.length === 0) {
    const filtered = deepActive || (listEntries.length > 0 && (kindFilter !== 'all' || nameQuery.trim() !== ''))
    return (
      <div className="empty-state">
        <Icon name="folder" />
        <strong>{t(filtered ? 'noFilteredItems' : 'folderEmpty')}</strong>
        <span>{t(filtered ? 'noFilteredItemsHint' : 'folderEmptyHint')}</span>
      </div>
    )
  }

  return (
    <div className="file-container">
      <table className="file-table">
        <thead>
          <tr>
            <th>
              <CheckBox
                className="table-check"
                state={allState}
                onChange={() => setSelection(allState === 'full' ? [] : sorted.map((entry) => entry.path))}
                ariaLabel={t('selectAllAria')}
              />
            </th>
            {header('name', t('sortName'))}
            {header('size', t('sortSize'))}
            {header('mtime', t('sortMtime'))}
            {header('type', t('sortType'))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((entry) => {
            const icon = entryIcon(entry)
            const checked = isPathSelected(selection, selectionExcludes, entry.path)
            const isActive = activeEntry?.path === entry.path
            const size = entry.isDirectory ? folderSizes[entry.path] : entry.size
            const hidden = entry.name.startsWith('.')
            const protectedPath =
              isProtectedPath(entry.path, platform, devices.map((device) => device.path), systemExempt) ||
              isProtected(entry.path, protectedPaths)
            const unsupported = previewSupport(entry) === 'unsupported'
            return (
              <tr
                key={entry.path}
                className={`file-row${checked ? ' selected' : ''}${isActive ? ' active' : ''}`}
                onClick={() => {
                  setActive(entry)
                  if (!entry.isDirectory && isAudioCandidate(entry.ext)) onPlay(entry)
                }}
                onDoubleClick={() => {
                  if (entry.isDirectory) void openDir(entry.path)
                }}
              >
                <td onClick={(event) => event.stopPropagation()}>
                  <input
                    type="checkbox"
                    className="table-check"
                    checked={checked}
                    onChange={(event) => {
                      const index = sorted.findIndex((item) => item.path === entry.path)
                      const last = lastIndexRef.current
                      const native = event.nativeEvent
                      if (native instanceof MouseEvent && native.shiftKey && last !== null && last >= 0) {
                        const [start, end] = last < index ? [last, index] : [index, last]
                        setSelection(sorted.slice(start, end + 1).map((item) => item.path))
                      } else {
                        toggleChecked(entry.path)
                      }
                      lastIndexRef.current = index
                    }}
                    aria-label={t('selectItem', { name: entry.name })}
                  />
                </td>
                <td>
                  <div className="file-name">
                    <span className={`file-icon ${icon.className}`}>
                      <Icon name={icon.name} />
                    </span>
                    <span title={entry.path}>{entry.name}</span>
                    {deepActive ? (
                      <span className="file-location">{parentLabel(entry.path, cwd)}</span>
                    ) : null}
                    {hidden || protectedPath || unsupported ? (
                      <span className="file-badges">
                        {hidden ? <span className="badge gray">{t('badgeHidden')}</span> : null}
                        {protectedPath ? <span className="badge red">{t('badgeProtected')}</span> : null}
                        {unsupported ? <span className="badge red">{t('badgeUnsupported')}</span> : null}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td>{formatBytes(size)}</td>
                <td>{formatDate(entry.mtime)}</td>
                <td>{entryTypeLabel(t, entry)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FileGrid({
  thumbnailSize,
  onPlay
}: {
  thumbnailSize: ThumbnailSize
  onPlay: (entry: FileEntry) => void
}): ReactElement {
  const entries = useAppStore((state) => state.entries)
  const sort = useAppStore((state) => state.sort)
  const activeEntry = useAppStore((state) => state.activeEntry)
  const selection = useAppStore((state) => state.selection)
  const selectionExcludes = useAppStore((state) => state.selectionExcludes)
  const folderSizes = useAppStore((state) => state.folderSizes)
  const loading = useAppStore((state) => state.loadingDir)
  const kindFilter = useAppStore((state) => state.kindFilter)
  const nameQuery = useAppStore((state) => state.nameQuery)
  const deepSearch = useAppStore((state) => state.deepSearch)
  const cwd = useAppStore((state) => state.cwd)
  const platform = useAppStore((state) => state.platform)
  const devices = useAppStore((state) => state.devices)
  const protectedPaths = useAppStore((state) => state.settings.protectedPaths)
  const systemExempt = useAppStore((state) => state.settings.systemProtectionExempt)
  const { openDir, setActive, toggleChecked } = useAppStore.getState()
  const { t } = useI18n()
  const listEntries = deepSearch.active && nameQuery.trim() ? deepSearch.items : entries
  const deepActive = deepSearch.active && nameQuery.trim().length > 0
  const sorted = useMemo(
    () =>
      sortEntries(listEntries, sort.key, sort.order).filter(
        (entry) => matchesKind(entry.name, entry.isDirectory, kindFilter) && matchesNameQuery(entry.name, nameQuery)
      ),
    [listEntries, sort, kindFilter, nameQuery]
  )

  if (loading || (deepSearch.active && deepSearch.running && sorted.length === 0)) {
    return (
      <div className="empty-state">
        <Icon name="refresh" />
        <strong>{t(deepSearch.active ? 'searchingSubfolders' : 'readingDirectory')}</strong>
      </div>
    )
  }
  if (sorted.length === 0) {
    const filtered = deepSearch.active || (listEntries.length > 0 && (kindFilter !== 'all' || nameQuery.trim() !== ''))
    return (
      <div className="empty-state">
        <Icon name="folder" />
        <strong>{t(filtered ? 'noFilteredItems' : 'folderEmpty')}</strong>
        <span>{t(filtered ? 'noFilteredItemsHint' : 'folderEmptyHint')}</span>
      </div>
    )
  }

  return (
    <div className="file-container">
      <div className="file-grid" style={{ '--thumb-size': `${thumbnailSize}px` } as CSSProperties}>
        {sorted.map((entry) => {
          const icon = entryIcon(entry)
          const checked = isPathSelected(selection, selectionExcludes, entry.path)
          const isActive = activeEntry?.path === entry.path
          const size = entry.isDirectory ? folderSizes[entry.path] : entry.size
          const activate = () => {
            setActive(entry)
            if (!entry.isDirectory && isAudioCandidate(entry.ext)) onPlay(entry)
          }
          return (
            <div
              key={entry.path}
              className={`grid-card${checked ? ' selected' : ''}${isActive ? ' active' : ''}`}
              onClick={activate}
              onDoubleClick={() => {
                if (entry.isDirectory) void openDir(entry.path)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  if (entry.isDirectory) void openDir(entry.path)
                  else activate()
                }
              }}
              role="button"
              tabIndex={0}
              title={entry.path}
            >
              <div className="grid-check" onClick={(event) => event.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleChecked(entry.path)}
                  aria-label={t('selectItem', { name: entry.name })}
                />
              </div>
              <div className="grid-preview" style={{ height: thumbnailSize }}>
                {isSupportedImage(entry.ext) && !entry.isDirectory ? (
                  <Thumbnail entry={entry} size={thumbnailSize} />
                ) : (
                  <span className={`file-icon ${icon.className}`}><Icon name={icon.name} className="lg" /></span>
                )}
              </div>
              <strong className="grid-name">{entry.name}</strong>
              {deepActive ? <span className="file-location">{parentLabel(entry.path, cwd)}</span> : null}
              {isProtectedPath(entry.path, platform, devices.map((d) => d.path), systemExempt) ||
              isProtected(entry.path, protectedPaths) ? (
                <span className="badge red">{t('badgeProtected')}</span>
              ) : null}
              <span className="grid-meta">{formatBytes(size)} · {entryTypeLabel(t, entry)}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Inspector({
  onMove,
  onDelete,
  onPlay,
  onSearchDuplicates
}: {
  onMove: (entry: FileEntry) => void
  onDelete: (entry: FileEntry) => void
  onPlay: (entry: FileEntry) => void
  onSearchDuplicates: (entry: FileEntry) => void
}): ReactElement {
  const activeEntry = useAppStore((state) => state.activeEntry)
  const folderSizes = useAppStore((state) => state.folderSizes)
  const platform = useAppStore((state) => state.platform)
  const devices = useAppStore((state) => state.devices)
  const systemExempt = useAppStore((state) => state.settings.systemProtectionExempt)
  const { t } = useI18n()
  const icon = activeEntry ? entryIcon(activeEntry) : null
  const hidden = Boolean(activeEntry?.name.startsWith('.'))
  const protectedPath = activeEntry
    ? isProtectedPath(activeEntry.path, platform, devices.map((device) => device.path), systemExempt)
    : false
  const unsupported = activeEntry ? previewSupport(activeEntry) === 'unsupported' : false

  return (
    <>
      {!activeEntry ? (
        <div className="inspect-section">
          <p className="empty-hint">{t('inspectorEmptyHint')}</p>
        </div>
      ) : (
        <>
          <div className="inspect-section">
            <div className="inspect-title">
              <span className={`file-icon ${icon?.className ?? ''}`}>
                <Icon name={icon?.name ?? 'file'} />
              </span>
              <strong>{activeEntry.name}</strong>
              {hidden || protectedPath || unsupported ? (
                <span className="file-badges">
                  {hidden ? <span className="badge gray">{t('badgeHidden')}</span> : null}
                  {protectedPath ? <span className="badge red">{t('badgeProtected')}</span> : null}
                  {unsupported ? <span className="badge red">{t('badgeUnsupported')}</span> : null}
                </span>
              ) : null}
            </div>
            {isSupportedImage(activeEntry.ext) && !activeEntry.isDirectory ? (
              <Thumbnail entry={activeEntry} size={256} eager className="inspect-thumbnail" />
            ) : isVideoCandidate(activeEntry.ext) && !activeEntry.isDirectory ? (
              <VideoPreview entry={activeEntry} />
            ) : (
              <div className="preview-box">
                <Icon name={activeEntry.isDirectory ? 'folder' : icon?.name ?? 'file'} className="lg" />
                <span>
                  {activeEntry.isDirectory
                    ? t('typeFolder')
                    : isAudioCandidate(activeEntry.ext)
                      ? unsupportedAudioMessage(activeEntry.ext)
                        ? t('audioUnsupportedHint', { ext: activeEntry.ext.toUpperCase() })
                        : t('previewAudioHint')
                      : t('previewUnsupported')}
                </span>
              </div>
            )}
          </div>
          <div className="inspect-section">
            <h3>{t('basicInfo')}</h3>
            <dl className="meta-list">
              <dt>{t('fullPath')}</dt>
              <dd>{activeEntry.path}</dd>
              <dt>{t('sortType')}</dt>
              <dd>{entryTypeLabel(t, activeEntry)}</dd>
              <dt>{t('sortSize')}</dt>
              <dd>
                {activeEntry.isDirectory
                  ? formatBytes(folderSizes[activeEntry.path])
                  : formatBytes(activeEntry.size)}
              </dd>
              <dt>{t('sortMtime')}</dt>
              <dd>{formatDate(activeEntry.mtime)}</dd>
            </dl>
          </div>
          <div className="inspect-section">
            <h3>{t('actionColumn')}</h3>
            <div className="inspect-actions">
              {!activeEntry.isDirectory ? (
                <button className="btn soft" onClick={() => onSearchDuplicates(activeEntry)}>
                  <Icon name="scan" className="sm" />
                  {t('searchDuplicates')}
                </button>
              ) : null}
              {!activeEntry.isDirectory && isAudioCandidate(activeEntry.ext) ? (
                <button className="btn soft" onClick={() => onPlay(activeEntry)}>
                  <Icon name="play" className="sm" />
                  {t('playAudio')}
                </button>
              ) : null}
              <button className="btn" onClick={() => onMove(activeEntry)}>
                <Icon name="move" className="sm" />
                {t('moveTo')}
              </button>
              <button className="btn danger-ghost" onClick={() => onDelete(activeEntry)}>
                <Icon name="trash" className="sm" />
                {t('deleteEllipsis')}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}

function StatusBar({
  mode,
  onShowSkipped
}: {
  mode: 'browse' | 'compare' | 'quick-clean' | 'history'
  onShowSkipped: () => void
}): ReactElement {
  const scan = useAppStore((state) => state.scan)
  const entries = useAppStore((state) => state.entries)
  const selection = useAppStore((state) => state.selection)
  const selectionExcludes = useAppStore((state) => state.selectionExcludes)
  const skippedCount = useAppStore((state) => state.skippedCount)
  const folderSizes = useAppStore((state) => state.folderSizes)
  const compareSummary = useAppStore((state) => state.compareSummary)
  const cancelScan = useAppStore((state) => state.cancelScan)
  const { t } = useI18n()

  const selectedVisible = useMemo(
    () => entries.filter((entry) => isPathSelected(selection, selectionExcludes, entry.path)),
    [entries, selection, selectionExcludes]
  )
  const selectedBytes = useMemo(() => {
    return selectedVisible.reduce((total, entry) => total + (entry.size ?? folderSizes[entry.path] ?? 0), 0)
  }, [selectedVisible, folderSizes])

  return (
    <div className="statusbar">
      {mode === 'browse' ? (
        scan.status === 'running' ? (
          <>
            <span className="status-dot running" />
            <div className="scan-progress">
              <div className="scan-track">
                <div className="scan-fill indeterminate" />
              </div>
              <span>
                {t('scanRunning', {
                  files: scan.progress?.files.toLocaleString() ?? 0,
                  bytes: formatBytes(scan.progress?.bytes ?? 0)
                })}
              </span>
              <button className="btn small" onClick={() => void cancelScan()}>
                {t('cancel')}
              </button>
            </div>
          </>
        ) : scan.status === 'done' && scan.result ? (
          <>
            <span className="status-dot done" />
            <span>
              {t('scanDone', {
                files: scan.result.files.toLocaleString(),
                folders: scan.result.folders.toLocaleString(),
                bytes: formatBytes(scan.result.bytes),
                ms: Math.round(scan.result.durationMs)
              })}
            </span>
            {scan.result.skipped.length > 0 ? (
              <button
                type="button"
                className="badge amber"
                style={{ border: 0, cursor: 'pointer' }}
                title={t('viewSkipped')}
                onClick={onShowSkipped}
              >
                {t('skippedBadge', { count: scan.result.skipped.length })}
              </button>
            ) : null}
            {scan.result.skipped.some((item) => item.reason === 'offline') ? (
              <span className="danger-text">{t('scanOfflineNotice')}</span>
            ) : null}
          </>
        ) : scan.status === 'error' ? (
          <>
            <span className="status-dot error" />
            <span>{t('scanFailed', { message: scan.error ?? '' })}</span>
            {scan.errorKind === 'permission' ? (
              <button className="btn small" onClick={() => void window.api.openPermissionSettings()}>
                {t('openPermissionSettings')}
              </button>
            ) : null}
          </>
        ) : (
          <>
            <span className="status-dot" />
            <span>{t('ready')}</span>
          </>
        )
      ) : mode === 'compare' && compareSummary ? (
        <>
          <span className="status-dot done" />
          <span>{t('comparePending', { count: compareSummary.selected })}</span>
          <span>
            {t('compareReclaim')} {formatBytes(compareSummary.bytes)}
          </span>
        </>
      ) : (
        <>
          <span className="status-dot" />
          <span>{t('ready')}</span>
        </>
      )}

      <span className="spacer" />
      {mode === 'browse' ? (
        <>
          {skippedCount > 0 ? (
            <button type="button" className="status-link" onClick={onShowSkipped}>
              {t('unreadableCount', { count: skippedCount })}
            </button>
          ) : null}
          <span>{t('selectedSummary', { count: selectedVisible.length })}</span>
          <span>{t('selectedBytes', { value: selectedVisible.length > 0 ? formatBytes(selectedBytes) : '—' })}</span>
        </>
      ) : null}
    </div>
  )
}

const skipReasonKeys: Record<string, TranslationKey> = {
  permission: 'skipReasonPermission',
  missing: 'skipReasonMissing',
  offline: 'skipReasonOffline',
  excluded: 'skipReasonExcluded',
  error: 'skipReasonError',
  timeout: 'skipReasonTimeout'
}

function SkippedDialog({ onClose }: { onClose: () => void }): ReactElement {
  const scan = useAppStore((state) => state.scan)
  const skippedCount = useAppStore((state) => state.skippedCount)
  const skipped = scan.result?.skipped ?? []
  const offline = skipped.filter((item) => item.reason === 'offline').length
  const { t } = useI18n()

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <strong>{t('skippedTitle')}</strong>
          <button className="icon-btn" onClick={onClose} aria-label={t('close')}>
            <Icon name="x" className="sm" />
          </button>
        </div>
        <p className="empty-hint">{t('skippedHint')}</p>
        {offline > 0 ? (
          <div className="notice error">{t('skippedOfflineNotice', { count: offline })}</div>
        ) : null}
        {skipped.length > 0 ? (
          <div className="operation-results">
            {skipped.slice(0, 200).map((item) => (
              <div key={`${item.path}-${item.reason}`}>
                <span className="badge amber">
                  {skipReasonKeys[item.reason] ? t(skipReasonKeys[item.reason]) : item.reason}
                </span>
                <span title={item.path}>{item.path}</span>
                {item.message ? <small>{item.message}</small> : null}
              </div>
            ))}
            {skipped.length > 200 ? <small>{t('showingFirst200')}</small> : null}
          </div>
        ) : (
          <p className="empty-hint">
            {skippedCount > 0 ? t('unreadableCount', { count: skippedCount }) : t('noSkippedItems')}
          </p>
        )}
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            {t('close')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function App(): ReactElement {
  const [layout, setLayout] = useState<LayoutState>(loadLayout)
  const [dragging, setDragging] = useState<'left' | 'right' | null>(null)
  const dragRef = useRef<{ side: 'left' | 'right'; startX: number; startWidth: number } | null>(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [skippedOpen, setSkippedOpen] = useState(false)
  const [mode, setMode] = useState<'browse' | 'compare' | 'quick-clean' | 'history'>('browse')
  const [version, setVersion] = useState('')
  useEffect(() => {
    void window.api
      .appInfo()
      .then((info) => setVersion(info.version))
      .catch(() => {})
  }, [])
  const [operation, setOperation] = useState<OperationDialogRequest | null>(null)
  const [operationMessage, setOperationMessage] = useState('')
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(() =>
    localStorage.getItem('db-cleaner:view-mode') === 'grid' ? 'grid' : 'list'
  )
  const [thumbnailSize, setThumbnailSize] = useState<ThumbnailSize>(() => {
    const saved = Number(localStorage.getItem('db-cleaner:thumbnail-size'))
    return THUMBNAIL_SIZES.includes(saved as ThumbnailSize) ? (saved as ThumbnailSize) : 128
  })
  const [playerTrack, setPlayerTrack] = useState<FileEntry | null>(null)
  const [playerPlaylist, setPlayerPlaylist] = useState<FileEntry[]>([])

  const platform = useAppStore((state) => state.platform)
  const devices = useAppStore((state) => state.devices)
  const cwd = useAppStore((state) => state.cwd)
  const children = useAppStore((state) => state.children)
  const expanded = useAppStore((state) => state.expanded)
  const dirError = useAppStore((state) => state.dirError)
  const loadingDir = useAppStore((state) => state.loadingDir)
  const sort = useAppStore((state) => state.sort)
  const scan = useAppStore((state) => state.scan)
  const entries = useAppStore((state) => state.entries)
  const selection = useAppStore((state) => state.selection)
  const selectionExcludes = useAppStore((state) => state.selectionExcludes)
  const activeEntry = useAppStore((state) => state.activeEntry)
  const showHidden = useAppStore((state) => state.showHidden)
  const showSystemFiles = useAppStore((state) => state.showSystemFiles)
  const kindFilter = useAppStore((state) => state.kindFilter)
  const autoplayAudio = useAppStore((state) => state.settings.autoplayAudio)
  const protectedPaths = useAppStore((state) => state.settings.protectedPaths)
  const systemExempt = useAppStore((state) => state.settings.systemProtectionExempt)
  const saveSettings = useAppStore((state) => state.saveSettings)
  const nameQuery = useAppStore((state) => state.nameQuery)
  const setNameQuery = useAppStore((state) => state.setNameQuery)
  const deepSearch = useAppStore((state) => state.deepSearch)
  const setDeepSearch = useAppStore((state) => state.setDeepSearch)
  const runDeepSearch = useAppStore((state) => state.runDeepSearch)
  const cancelDeepSearch = useAppStore((state) => state.cancelDeepSearch)

  // 遞迴搜尋：關鍵字或目錄變更後延遲執行，避免每輸入一個字就掃描
  useEffect(() => {
    if (!deepSearch.active) return
    const timer = window.setTimeout(() => void runDeepSearch(), 300)
    return () => window.clearTimeout(timer)
  }, [deepSearch.active, nameQuery, cwd, showHidden, runDeepSearch])
  const { t } = useI18n()
  const {
    init,
    refreshDevices,
    openDir,
    reloadDir,
    startScan,
    setSort,
    toggleOrder,
    setShowHidden,
    setShowSystemFiles,
    setKindFilter,
    requestDuplicateSearch
  } = useAppStore.getState()

  const searchDuplicates = (entry: FileEntry) => {
    if (!cwd) return
    requestDuplicateSearch(entry.path, cwd)
    setMode('compare')
  }

  const playAudio = (entry: FileEntry) => {
    const unsupported = unsupportedAudioMessage(entry.ext)
    if (unsupported || !isSupportedAudio(entry.ext)) {
      setOperationMessage(
        unsupported
          ? t('audioUnsupportedHint', { ext: entry.ext.toUpperCase() })
          : t('unsupportedAudioFormat', { ext: entry.ext.toUpperCase() || t('thisLabel') })
      )
      return
    }
    setOperationMessage('')
    setPlayerPlaylist(
      sortEntries(entries, sort.key, sort.order).filter((item) => !item.isDirectory && isSupportedAudio(item.ext))
    )
    setPlayerTrack(entry)
    setLayout((previous) => ({ ...previous, playerCollapsed: false }))
  }

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    let timer: number | undefined
    const refresh = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        void useAppStore.getState().reloadDir()
      }, 150)
    }
    const visibilityHandler = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const unsubscribe = window.api.onDirectoriesChanged(refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', visibilityHandler)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', visibilityHandler)
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    const paths = [...new Set([
      cwd,
      ...devices.map((device) => device.path),
      ...Object.keys(children).filter((path) => children[path] !== undefined || expanded[path]),
      ...Object.keys(expanded).filter((path) => expanded[path])
    ].filter(Boolean))]
    void window.api.watchDirectories('browser', paths)
  }, [cwd, devices, children, expanded])

  useEffect(() => () => {
    void window.api.watchDirectories('browser', [])
  }, [])

  useEffect(() => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  }, [layout])

  useEffect(() => {
    localStorage.setItem('db-cleaner:view-mode', viewMode)
    localStorage.setItem('db-cleaner:thumbnail-size', String(thumbnailSize))
  }, [viewMode, thumbnailSize])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      if (typing) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
        if (mode === 'browse') {
          event.preventDefault()
          useAppStore.getState().selectAllVisible()
        }
        return
      }
      if (event.key === 'Escape') {
        setInfoOpen(false)
        setSettingsOpen(false)
        setSkippedOpen(false)
        setOperation(null)
        return
      }
      if (mode !== 'browse') return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (operationEntriesRef.current.length > 0) {
          event.preventDefault()
          setOperation({ type: 'delete', entries: operationEntriesRef.current })
        }
        return
      }
      if (event.key === 'F2' && operationEntriesRef.current.length === 1) {
        event.preventDefault()
        setOperation({ type: 'rename', entries: operationEntriesRef.current })
        return
      }
      if (event.key === ' ') {
        const current = activeEntryRef.current
        if (current && !current.isDirectory && isAudioCandidate(current.ext)) {
          event.preventDefault()
          playAudioRef.current(current)
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [mode])

  useEffect(() => {
    const offProgress = window.api.onScanProgress((progress) => useAppStore.getState().handleScanProgress(progress))
    const offDone = window.api.onScanDone((result) => useAppStore.getState().handleScanDone(result))
    const offError = window.api.onScanError((payload) =>
      useAppStore.getState().handleScanError(payload.jobId, payload.message)
    )
    const offCancelled = window.api.onScanCancelled((jobId) => useAppStore.getState().handleScanCancelled(jobId))
    return () => {
      offProgress()
      offDone()
      offError()
      offCancelled()
    }
  }, [])

  useEffect(() => {
    if (!dragging) return
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const delta = event.clientX - drag.startX
      const width = clamp(drag.startWidth + (drag.side === 'left' ? delta : -delta), 190, 520)
      setLayout((prev) => ({ ...prev, [drag.side === 'left' ? 'leftWidth' : 'rightWidth']: width }))
    }
    const onUp = () => {
      dragRef.current = null
      setDragging(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging])

  const startDrag = (side: 'left' | 'right') => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    dragRef.current = {
      side,
      startX: event.clientX,
      startWidth: side === 'left' ? layout.leftWidth : layout.rightWidth
    }
    setDragging(side)
  }

  const activeDevice = deviceForPath(devices, cwd)
  // 勾選項目可能來自主表格、左側樹或目前資料夾本身，需從較廣的來源解析路徑
  const entryLookup = useMemo(() => {
    const map = new Map<string, FileEntry>()
    for (const entry of entries) map.set(entry.path, entry)
    for (const list of Object.values(children)) {
      if (!list) continue
      for (const entry of list) map.set(entry.path, entry)
    }
    for (const device of devices) {
      map.set(device.path, {
        name: device.name,
        path: device.path,
        isDirectory: true,
        size: device.totalBytes,
        mtime: 0,
        ext: ''
      })
    }
    if (cwd && !map.has(cwd)) {
      const seg = pathSegments(cwd, platform)
      const name = seg.length > 0 ? seg[seg.length - 1].label : cwd
      map.set(cwd, { name, path: cwd, isDirectory: true, size: 0, mtime: 0, ext: '' })
    }
    return map
  }, [entries, children, devices, cwd, platform])
  const operationEntries =
    selection.length > 0
      ? selection.map((path) => entryLookup.get(path)).filter((entry): entry is FileEntry => Boolean(entry))
      : []
  const selectedCount = entries.filter((entry) => isPathSelected(selection, selectionExcludes, entry.path)).length
  const operationEntriesRef = useRef<FileEntry[]>([])
  operationEntriesRef.current = operationEntries

  const selectedPaths = operationEntries.map((entry) => entry.path)
  const deviceRoots = devices.map((device) => device.path)
  const covers = (root: string, path: string) =>
    path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}\\`)
  /** 選取項目是否全部已受保護（含系統保護） */
  const allProtectedSelected =
    selectedPaths.length > 0 &&
    selectedPaths.every(
      (path) =>
        isProtected(path, protectedPaths) || isProtectedPath(path, platform, deviceRoots, systemExempt)
    )

  /** 加入保護清單（已在保護範圍內的不重複加入） */
  const protectSelection = async () => {
    const additions = selectedPaths.filter((path) => !isProtected(path, protectedPaths))
    if (additions.length === 0) return
    try {
      await saveSettings({ protectedPaths: [...protectedPaths, ...additions] })
    } catch {
      // 設定儲存失敗不影響瀏覽操作
    }
  }

  /** 解除保護：移除使用者保護清單，並將系統保護路徑加入豁免 */
  const unprotectSelection = async () => {
    if (selectedPaths.length === 0) return
    const nextProtected = protectedPaths.filter(
      (root) => !selectedPaths.some((path) => covers(root, path) || covers(path, root))
    )
    const nextExempt = [...systemExempt]
    for (const path of selectedPaths) {
      if (
        isProtectedPath(path, platform, deviceRoots, nextExempt) &&
        !nextExempt.some((root) => covers(root, path))
      ) {
        nextExempt.push(path)
      }
    }
    try {
      await saveSettings({ protectedPaths: nextProtected, systemProtectionExempt: nextExempt })
    } catch {
      // 設定儲存失敗不影響瀏覽操作
    }
  }
  const activeEntryRef = useRef<FileEntry | null>(null)
  activeEntryRef.current = activeEntry
  const playAudioRef = useRef(playAudio)
  playAudioRef.current = playAudio
  const crumbs = pathSegments(cwd, platform)
  const currentName = crumbs.length > 0 ? crumbs[crumbs.length - 1].label : cwd
  const workspaceClass = [
    'workspace',
    layout.leftCollapsed || mode !== 'browse' ? 'left-collapsed' : '',
    layout.rightCollapsed ? 'right-collapsed' : ''
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className="app"
      style={
        {
          '--left-w': `${layout.leftWidth}px`,
          '--right-w': `${layout.rightWidth}px`
        } as CSSProperties
      }
    >
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">DB</div>
          <div>
            <div className="brand-name">
              DB-Cleaner
              {version ? <span className="brand-version">v{version}</span> : null}
            </div>
            <div className="brand-sub">{t('appSubtitle')}</div>
          </div>
        </div>

        <div className="device-picker">
          <Icon name="drive" className="sm" />
          <select
            value={activeDevice?.path ?? ''}
            onChange={(event) => {
              const device = devices.find((item) => item.path === event.target.value)
              if (device) {
                void openDir(device.path).then(() => {
                  const state = useAppStore.getState()
                  if (!state.expanded[device.path]) void state.toggleExpand(device.path)
                })
              }
            }}
          >
            {devices.map((device) => (
              <option key={device.path} value={device.path}>
                {device.name}
              </option>
            ))}
          </select>
          <button className="icon-btn" title={t('refreshDevices')} onClick={() => void refreshDevices()}>
            <Icon name="refresh" className="sm" />
          </button>
        </div>

        <nav className="mode-tabs">
          <button className={`mode-tab${mode === 'browse' ? ' active' : ''}`} onClick={() => setMode('browse')}>
            <Icon name="folder" className="sm" />
            {t('modeBrowse')}
          </button>
          <button className={`mode-tab${mode === 'compare' ? ' active' : ''}`} onClick={() => setMode('compare')}>
            <Icon name="scan" className="sm" />
            {t('modeCompare')}
          </button>
          <button className={`mode-tab${mode === 'quick-clean' ? ' active' : ''}`} onClick={() => setMode('quick-clean')}>
            <Icon name="check" className="sm" />
            {t('modeQuickClean')}
          </button>
          <button className={`mode-tab${mode === 'history' ? ' active' : ''}`} onClick={() => setMode('history')}>
            <Icon name="trash" className="sm" />
            {t('modeHistory')}
          </button>
        </nav>

        <div className="top-actions">
          <button className="icon-btn" title={t('about')} onClick={() => setInfoOpen(true)}>
            <Icon name="info" />
          </button>
          <button className="icon-btn" title={t('settings')} onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <div className={workspaceClass}>
        <aside className="sidebar">
          <div className="panel-heading">
            <span>
              {t('devicesHeading')} <small>{t('devicesLocalExternal')}</small>
            </span>
            <div className="head-actions">
              <button
                className="icon-btn"
                title={t('collapseLeftPanel')}
                onClick={() => setLayout((prev) => ({ ...prev, leftCollapsed: true }))}
              >
                <Icon name="panelLeft" className="sm" />
              </button>
            </div>
          </div>
          <DeviceTree />
        </aside>

        <div
          className={`drag-handle${dragging === 'left' ? ' dragging' : ''}`}
          onPointerDown={startDrag('left')}
          role="separator"
          aria-orientation="vertical"
        />

        <main className="main-pane">
          <HistoryView hidden={mode !== 'history'} />
          <CompareView hidden={mode !== 'compare'} />
          <QuickCleanView hidden={mode !== 'quick-clean'} />
          <section className="view" hidden={mode !== 'browse'}>
            <div className="view-head">
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">{t('folderBrowseEyebrow')}</div>
                <h1 className="view-title" title={cwd}>
                  {currentName || t('noFolderSelected')}
                </h1>
                <div className="breadcrumb">
                  {crumbs.map((crumb, index) => (
                    <span key={crumb.path} style={{ display: 'inline-flex', alignItems: 'center' }}>
                      {index > 0 ? <span className="sep">/</span> : null}
                      <button onClick={() => void openDir(crumb.path)}>{crumb.label}</button>
                    </span>
                  ))}
                </div>
              </div>
              <div className="head-actions">
                {layout.leftCollapsed ? (
                  <button
                    className="btn small"
                    onClick={() => setLayout((prev) => ({ ...prev, leftCollapsed: false }))}
                  >
                    <Icon name="panelLeft" className="sm" />
                    {t('showDevicePanel')}
                  </button>
                ) : null}
                {layout.rightCollapsed ? (
                  <button
                    className="btn small"
                    onClick={() => setLayout((prev) => ({ ...prev, rightCollapsed: false }))}
                  >
                    <Icon name="panelRight" className="sm" />
                    {t('showDetails')}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="toolbar">
              <button className="btn" disabled={!cwd} onClick={() => setOperation({ type: 'create-folder' })}>
                <Icon name="plus" className="sm" />
                {t('newFolder')}
              </button>
              <button
                className="btn"
                disabled={operationEntries.length === 0}
                onClick={() => setOperation({ type: 'copy', entries: operationEntries })}
              >
                <Icon name="file" className="sm" />
                {t('copy')}
              </button>
              <button
                className="btn"
                disabled={operationEntries.length === 0}
                onClick={() => setOperation({ type: 'move', entries: operationEntries })}
              >
                <Icon name="move" className="sm" />
                {t('move')}
              </button>
              <button
                className="btn"
                disabled={operationEntries.length !== 1}
                onClick={() => setOperation({ type: 'rename', entries: operationEntries })}
              >
                {t('rename')}
              </button>
              <button
                className="btn danger-ghost"
                disabled={operationEntries.length === 0}
                onClick={() => setOperation({ type: 'delete', entries: operationEntries })}
              >
                <Icon name="trash" className="sm" />
                {t('deleteAction')}
              </button>
              <button
                className="btn"
                disabled={operationEntries.length === 0}
                onClick={() => void (allProtectedSelected ? unprotectSelection() : protectSelection())}
                title={allProtectedSelected ? t('unprotectAction') : t('protectAction')}
              >
                <Icon name="shield" className="sm" />
                {allProtectedSelected ? t('unprotectAction') : t('protectAction')}
              </button>
              <span className="toolbar-sep" />
              <div className="search-box">
                <input
                  className="search-input"
                  value={nameQuery}
                  onChange={(event) => setNameQuery(event.target.value)}
                  placeholder={t('searchByName')}
                  aria-label={t('searchByName')}
                />
                {nameQuery ? (
                  <button className="search-clear" onClick={() => setNameQuery('')} title={t('clear')}>
                    ×
                  </button>
                ) : null}
              </div>
              <label className="search-deep">
                <input
                  type="checkbox"
                  checked={deepSearch.active}
                  onChange={(event) => setDeepSearch(event.target.checked)}
                />
                {t('searchDeep')}
              </label>
              {deepSearch.active && deepSearch.running ? (
                <button className="btn small" onClick={() => void cancelDeepSearch()}>
                  {t('cancel')}
                </button>
              ) : null}
              {deepSearch.active && deepSearch.truncated ? (
                <span className="badge amber">{t('searchTruncated', { count: deepSearch.items.length })}</span>
              ) : null}
              <span className="toolbar-sep" />
              <button
                className="btn soft"
                onClick={() => void startScan()}
                disabled={!cwd || scan.status === 'running'}
                title={t('scanFolderHint')}
              >
                <Icon name="scan" className="sm" />
                {t('scanFolder')}
              </button>
              <button className="btn" onClick={() => void reloadDir()} disabled={loadingDir || !cwd}>
                <Icon name="refresh" className="sm" />
                {t('refresh')}
              </button>
              <button className="btn" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? t('hideHidden') : t('showHidden')}
              </button>
              <button className="btn" onClick={() => setShowSystemFiles(!showSystemFiles)}>
                {showSystemFiles ? t('hideSystemFiles') : t('showSystemFiles')}
              </button>
              <select
                className="compact-select"
                value={kindFilter}
                onChange={(event) => setKindFilter(event.target.value as FileKind | 'all')}
                aria-label={t('typeFilter')}
              >
                <option value="all">{t('allTypes')}</option>
                <option value="image">{t('images')}</option>
                <option value="audio">{t('audio')}</option>
                <option value="video">{t('video')}</option>
                <option value="document">{t('documents')}</option>
              </select>
              <span className="toolbar-spacer" />
              <select
                className="compact-select"
                value={sort.key}
                onChange={(event) => setSort(event.target.value as SortKey)}
                aria-label={t('sortField')}
              >
                <option value="name">{t('sortName')}</option>
                <option value="size">{t('sortSize')}</option>
                <option value="mtime">{t('sortMtime')}</option>
                <option value="type">{t('sortType')}</option>
              </select>
              <button className="btn" onClick={toggleOrder} title={sort.order === 'asc' ? t('ascending') : t('descending')}>
                <Icon name={sort.order === 'asc' ? 'asc' : 'desc'} className="sm" />
                {sort.order === 'asc' ? t('ascending') : t('descending')}
              </button>
              <span className="toolbar-sep" />
              <div className="view-switch" aria-label={t('listView')}>
                <button className={viewMode === 'list' ? 'active' : ''} onClick={() => setViewMode('list')}>{t('listView')}</button>
                <button className={viewMode === 'grid' ? 'active' : ''} onClick={() => setViewMode('grid')}>{t('gridView')}</button>
              </div>
              {viewMode === 'grid' ? (
                <label className="thumbnail-slider">
                  <span>{t('thumbnails')}</span>
                  <input
                    type="range"
                    min={0}
                    max={THUMBNAIL_SIZES.length - 1}
                    step={1}
                    value={THUMBNAIL_SIZES.indexOf(thumbnailSize)}
                    onChange={(event) => setThumbnailSize(THUMBNAIL_SIZES[Number(event.target.value)])}
                    aria-label={t('thumbnails')}
                  />
                  <strong>{thumbnailSize}px</strong>
                </label>
              ) : null}
            </div>

            {operationMessage ? <div className="notice">{operationMessage}</div> : null}
            {dirError ? <div className="notice error">{dirError}</div> : null}

            <div className="file-meta-bar">
              <strong>{t('itemCount', { count: entries.length.toLocaleString() })}</strong>
              <span>·</span>
              <span>{t('selectedCount', { count: selectedCount })}</span>
            </div>

            {viewMode === 'grid' ? (
              <FileGrid thumbnailSize={thumbnailSize} onPlay={playAudio} />
            ) : (
              <FileTable onPlay={playAudio} />
            )}
          </section>
        </main>

        <div
          className={`drag-handle${dragging === 'right' ? ' dragging' : ''}`}
          onPointerDown={startDrag('right')}
          role="separator"
          aria-orientation="vertical"
        />

        <aside className="inspector">
          <div className="panel-heading">
            <span>{t('showDetails')}</span>
            <button
              className="icon-btn"
              title={t('collapseRightPanel')}
              onClick={() => setLayout((prev) => ({ ...prev, rightCollapsed: true }))}
            >
              <Icon name="panelRight" className="sm" />
            </button>
          </div>
          {mode === 'browse' ? (
            <Inspector
              onMove={(entry) => setOperation({ type: 'move', entries: [entry] })}
              onDelete={(entry) => setOperation({ type: 'delete', entries: [entry] })}
              onPlay={playAudio}
              onSearchDuplicates={searchDuplicates}
            />
          ) : (
            <div style={{ padding: 16 }}>
              <p className="empty-hint">
                {mode === 'compare' ? t('compareInspectorHint') : mode === 'quick-clean' ? t('quickIdleHint') : t('historyInspectorHint')}
              </p>
            </div>
          )}
        </aside>
      </div>

      <StatusBar mode={mode} onShowSkipped={() => setSkippedOpen(true)} />
      {playerTrack ? (
        <AudioPlayer
          track={playerTrack}
          playlist={playerPlaylist}
          collapsed={layout.playerCollapsed}
          autoplay={autoplayAudio}
          onToggle={() => setLayout((prev) => ({ ...prev, playerCollapsed: !prev.playerCollapsed }))}
          onClose={() => {
            setPlayerTrack(null)
            setPlayerPlaylist([])
          }}
          onChangeTrack={setPlayerTrack}
        />
      ) : null}

      {operation ? (
        <OperationDialog
          request={operation}
          cwd={cwd}
          devices={devices}
          onClose={() => setOperation(null)}
          onCompleted={(message) => {
            setOperationMessage(message)
            void reloadDir()
          }}
        />
      ) : null}

      {skippedOpen ? <SkippedDialog onClose={() => setSkippedOpen(false)} /> : null}

      {settingsOpen ? (
        <SettingsModal onClose={() => setSettingsOpen(false)} onResetLayout={() => setLayout(DEFAULT_LAYOUT)} />
      ) : null}

      {infoOpen ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(23,32,51,.28)',
            display: 'grid',
            placeItems: 'center',
            zIndex: 50
          }}
          onClick={() => setInfoOpen(false)}
        >
          <div
            style={{
              width: 520,
              background: '#fff',
              borderRadius: 14,
              padding: '22px 24px',
              boxShadow: '0 24px 60px rgba(22,32,51,.22)'
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <strong style={{ fontSize: 17 }}>{t('about')}</strong>
              <button className="icon-btn" onClick={() => setInfoOpen(false)} aria-label={t('close')}>
                <Icon name="x" className="sm" />
              </button>
            </div>
            <p className="empty-hint" style={{ margin: 0 }}>
              {t('aboutBody')}
              <br />
              <br />
              {t('aboutFeatures')}
              <br />
              {t('aboutSafety')}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
