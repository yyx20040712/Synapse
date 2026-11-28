import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reader history 后端 render 前装配', () => {
  it('main.tsx 注入在 createRoot().render 前', () => {
    const source = readFileSync('src/renderer/main.tsx', 'utf-8')
    expect(source.indexOf('configureReaderHistoryBackend')).toBeGreaterThan(-1)
    expect(source.indexOf('configureReaderHistoryBackend')).toBeLessThan(source.indexOf('createRoot(rootEl).render'))
  })
})
