import { afterEach, describe, expect, it } from 'vitest'
import {
  configureReaderHistoryBackend,
  currentReaderHistoryBackend,
  resetReaderHistoryBackendForTests
} from '../../../src/renderer/features/reader/state/reader-history-backend'

afterEach(() => {
  resetReaderHistoryBackendForTests()
})

describe('reader history 后端档位', () => {
  it('测试进程缺省 off；显式 off/reader 与更高档按注入口固定', () => {
    expect(currentReaderHistoryBackend()).toBe('off')
    configureReaderHistoryBackend('off')
    expect(currentReaderHistoryBackend()).toBe('off')
    configureReaderHistoryBackend('reader')
    expect(currentReaderHistoryBackend()).toBe('reader')
    configureReaderHistoryBackend('lineage')
    expect(currentReaderHistoryBackend()).toBe('lineage')
  })

  it('不同后端选择互不继承；测试复位恢复 off', () => {
    configureReaderHistoryBackend('reader')
    resetReaderHistoryBackendForTests()
    expect(currentReaderHistoryBackend()).toBe('off')
    configureReaderHistoryBackend('off')
    resetReaderHistoryBackendForTests()
    expect(currentReaderHistoryBackend()).toBe('off')
  })
})
