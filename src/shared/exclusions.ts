export const DEFAULT_EXCLUSIONS = [
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.Trash',
  '.Trashes',
  '.Spotlight-V100',
  '.fseventsd',
  '.DocumentRevisions-V100',
  '.TemporaryItems',
  'System Volume Information',
  '$RECYCLE.BIN',
  'lost+found'
]

const BUNDLE_SUFFIXES = ['.app', '.appex', '.framework', '.bundle', '.pkg', '.photoslibrary', '.plugin', '.kext']

export function isExcluded(name: string, exclusions: string[] = DEFAULT_EXCLUSIONS): boolean {
  const lower = name.toLowerCase()
  if (exclusions.some((item) => item.toLowerCase() === lower)) return true
  return BUNDLE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

export function isHiddenName(name: string): boolean {
  return name.startsWith('.')
}
