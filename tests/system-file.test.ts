import { describe, expect, it } from 'vitest'
import { isSystemFile } from '../src/shared/system-file'

describe('isSystemFile', () => {
  it('辨識 Windows 系統檔（不分大小寫）', () => {
    expect(isSystemFile('desktop.ini')).toBe(true)
    expect(isSystemFile('Thumbs.db')).toBe(true)
    expect(isSystemFile('PAGEFILE.SYS')).toBe(true)
  })

  it('辨識系統資料夾', () => {
    expect(isSystemFile('System Volume Information')).toBe(true)
    expect(isSystemFile('$RECYCLE.BIN')).toBe(true)
  })

  it('辨識 macOS 系統產物', () => {
    expect(isSystemFile('.DS_Store')).toBe(true)
    expect(isSystemFile('.Spotlight-V100')).toBe(true)
  })

  it('一般檔案與資料夾不算系統檔', () => {
    expect(isSystemFile('report.pdf')).toBe(false)
    expect(isSystemFile('Desktop')).toBe(false)
    expect(isSystemFile('recovery-notes.txt')).toBe(false)
  })
})
