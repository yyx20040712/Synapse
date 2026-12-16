import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reader 普通批注写 expected 装配', () => {
  it('create/update/delete 生产写点接入 strict expected', () => {
    // [W12-E2 02b] 普通写唯一路由=topic 正向命令：观察点随写点迁移——
    // create 生产写点（SelectionLayer 冻结面已迁 selection-isolation-save）在
    // renderer 走 prepareTopicAnnotationCreate，main 适配器事务内以 expected
    // （create 行=严格 null 基线）条件建行；update 写点仍由 renderer 构造
    // annotationWriteExpectation；delete 写点 main 侧冻结整行指纹严格删除。
    const selection = readFileSync('src/renderer/features/reader/interact/selection-isolation-save.ts', 'utf-8')
    expect(selection).toContain('prepareTopicAnnotationCreate')
    const adapter = readFileSync('src/main/services/history/reader-topic-adapter.ts', 'utf-8')
    expect(adapter).toContain('annotationCreateInTransaction')
    expect(adapter).toContain('row: null')
    const actions = readFileSync('src/renderer/features/reader/interact/annotation-popups-actions.ts', 'utf-8')
    expect(actions.match(/annotationWriteExpectation/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    const deletion = readFileSync('src/main/services/history/reader-topic-delete.ts', 'utf-8')
    expect(deletion).toContain('annotationDeleteStrictInTransaction')
  })
})
