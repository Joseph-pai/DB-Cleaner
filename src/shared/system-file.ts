const WINDOWS_SYSTEM_FILES = new Set([
  'desktop.ini',
  'thumbs.db',
  'ehthumbs.db',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'bootmgr',
  'boot.ini',
  'ntuser.dat',
  'autorun.inf'
])

const SYSTEM_DIRECTORIES = new Set([
  'system volume information',
  '$recycle.bin',
  '$windows.~bt',
  '$windows.~ws',
  'recovery'
])

const POSIX_SYSTEM_NAMES = new Set([
  '.ds_store',
  '.spotlight-v100',
  '.trashes',
  '.fseventsd',
  '.documentrevisions-v100',
  '.vol'
])

/** 作業系統自動產生的系統檔／系統資料夾，供介面切換顯示 */
export function isSystemFile(name: string): boolean {
  const lower = name.toLowerCase()
  return WINDOWS_SYSTEM_FILES.has(lower) || SYSTEM_DIRECTORIES.has(lower) || POSIX_SYSTEM_NAMES.has(lower)
}
