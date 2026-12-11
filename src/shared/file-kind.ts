import { fileExtension } from './format'

export type FileKind = 'image' | 'audio' | 'video' | 'document'

const EXTENSIONS: Record<FileKind, Set<string>> = {
  image: new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'tif', 'tiff', 'avif']),
  audio: new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus']),
  video: new Set(['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm']),
  document: new Set([
    'doc',
    'docx',
    'xls',
    'xlsx',
    'ppt',
    'pptx',
    'pdf',
    'txt',
    'md',
    'rtf',
    'csv',
    'pages',
    'numbers',
    'key'
  ])
}

export function fileKindOf(name: string): FileKind | 'other' {
  const ext = fileExtension(name).toLowerCase()
  for (const kind of Object.keys(EXTENSIONS) as FileKind[]) {
    if (EXTENSIONS[kind].has(ext)) return kind
  }
  return 'other'
}

/** 資料夾一律顯示；檔案則依篩選類型判斷 */
export function matchesKind(name: string, isDirectory: boolean, filter: FileKind | 'all'): boolean {
  if (isDirectory || filter === 'all') return true
  return fileKindOf(name) === filter
}

export const MAX_CUSTOM_TYPES = 12

/** 將使用者輸入的副檔名正規化（去點、去空白、轉小寫）；格式不符回傳 null */
export function normalizeExtension(value: string): string | null {
  const ext = value.trim().replace(/^\.+/, '').toLowerCase()
  return /^[a-z0-9][a-z0-9+_-]{0,9}$/.test(ext) ? ext : null
}

/** 自訂副檔名篩選：資料夾一律顯示 */
export function matchesExtension(name: string, isDirectory: boolean, extension: string): boolean {
  if (isDirectory) return true
  return fileExtension(name) === extension
}
