import { afterEach, describe, expect, it } from 'vitest'
import {
  configureReaderHistoryBackend,
  currentReaderHistoryBackend,
  resetReaderHistoryBackendForTests
} from '../../../src/renderer/features/reader/state/reader-history-backend'

afterEach(() => {
  resetReaderHistoryBackendForTests()
})

describe('reader history 后端档位（W12 §2：过渡期缺省与测试复位=lineage）', () => {
  it('过渡期缺省 lineage（不得再初始化为 off）', () => {
    expect(currentReaderHistoryBackend()).toBe('lineage')
  })

  it('显式注入按注入值固定（阶梯档位字面量合法）', () => {
    configureReaderHistoryBackend('lineage')
    expect(currentReaderHistoryBackend()).toBe('lineage')
    configureReaderHistoryBackend('library-basic')
    expect(currentReaderHistoryBackend()).toBe('library-basic')
    configureReaderHistoryBackend('all')
    expect(currentReaderHistoryBackend()).toBe('all')
  })

  it('测试复位恢复 lineage；不同注入互不继承', () => {
    configureReaderHistoryBackend('library-composite')
    resetReaderHistoryBackendForTests()
    expect(currentReaderHistoryBackend()).toBe('lineage')
    configureReaderHistoryBackend('library-basic')
    resetReaderHistoryBackendForTests()
    expect(currentReaderHistoryBackend()).toBe('lineage')
  })
})
