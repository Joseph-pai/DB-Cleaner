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
