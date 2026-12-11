import { describe, expect, it } from 'vitest'
import { shouldSkipVolume } from '../src/main/devices'

describe('shouldSkipVolume', () => {
  it('排除唯讀卷', () => {
    expect(shouldSkipVolume({ readOnly: true, diskImage: false })).toBe(true)
  })

  it('排除磁碟映像（DMG／ISO 掛載）', () => {
    expect(shouldSkipVolume({ readOnly: false, diskImage: true })).toBe(true)
  })

  it('保留可寫入的一般磁碟', () => {
    expect(shouldSkipVolume({ readOnly: false, diskImage: false })).toBe(false)
  })
})
