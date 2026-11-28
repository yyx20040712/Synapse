import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reader 普通批注写 expected 装配', () => {
  it('create/update/delete 生产写点接入 strict expected', () => {
    const selection = readFileSync('src/renderer/features/reader/interact/SelectionLayer.tsx', 'utf-8')
    expect(selection).toContain('annotationWriteExpectation')
    const actions = readFileSync('src/renderer/features/reader/interact/annotation-popups-actions.ts', 'utf-8')
    expect(actions.match(/annotationWriteExpectation/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })
})
