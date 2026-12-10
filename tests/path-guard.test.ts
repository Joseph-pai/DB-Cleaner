import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { assertAbsolutePath, isPathWithin, normalizePath } from '../src/main/path-guard'

describe('isPathWithin', () => {
  it('允許根目錄本身與其子路徑', () => {
    const root = resolve('/tmp/db-root')
    expect(isPathWithin(root, root)).toBe(true)
    expect(isPathWithin(root, resolve(root, 'child/file.txt'))).toBe(true)
  })

  it('阻擋相似前綴的路徑', () => {
    const root = resolve('/tmp/db-root')
    expect(isPathWithin(root, resolve('/tmp/db-root-sibling'))).toBe(false)
  })

  it('阻擋父層與完全無關的路徑', () => {
    const root = resolve('/tmp/db-root/nested')
    expect(isPathWithin(root, resolve('/tmp/db-root'))).toBe(false)
    expect(isPathWithin(root, resolve('/etc/hosts'))).toBe(false)
  })

  it('抵銷 .. 路徑穿越', () => {
    const root = resolve('/tmp/db-root')
    expect(isPathWithin(root, resolve('/tmp/db-root/../outside'))).toBe(false)
  })
})

describe('assertAbsolutePath', () => {
  it('接受絕對路徑、拒絕相對路徑與空值', () => {
    expect(() => assertAbsolutePath('/tmp/file')).not.toThrow()
    expect(() => assertAbsolutePath('relative/path')).toThrow()
    expect(() => assertAbsolutePath('')).toThrow()
    expect(() => assertAbsolutePath(undefined)).toThrow()
  })
})

describe('normalizePath', () => {
  it('移除結尾分隔符並回傳絕對路徑', () => {
    expect(normalizePath('/tmp/')).toBe(resolve('/tmp'))
    expect(normalizePath('/tmp')).toBe(resolve('/tmp'))
  })
})
