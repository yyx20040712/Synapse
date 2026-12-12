import { describe, expect, it, vi } from 'vitest'
import {
  DELIVERED_UNDO_ROLLOUT,
  UNDO_ROLLOUT_ORDER,
  parseUndoRollout,
  resolveStartupUndoRollout
} from '../../../src/shared/undo-rollout'

const ILLEGAL_DIAGNOSTIC = 'SYNAPSE_UNDO_ROLLOUT 非法，回退 lineage'

describe('undo rollout 启动档（W12 §2 终态：唯一交付档 lineage）', () => {
  it('阶梯=lineage<library-basic<library-composite<all；交付档=lineage', () => {
    expect([...UNDO_ROLLOUT_ORDER]).toEqual(['lineage', 'library-basic', 'library-composite', 'all'])
    expect(DELIVERED_UNDO_ROLLOUT).toBe('lineage')
  })

  it('缺省与显式 lineage 解析为 lineage，无诊断', () => {
    expect(parseUndoRollout(undefined)).toEqual({ rollout: 'lineage', diagnostic: null })
    expect(parseUndoRollout('lineage')).toEqual({ rollout: 'lineage', diagnostic: null })
  })

  it('off/reader 与其他不在阶梯的输入一律按普通非法值→lineage＋统一诊断（无专用兼容分支）', () => {
    for (const value of ['off', 'reader', 'sometimes', 'OFF', '']) {
      expect(parseUndoRollout(value)).toEqual({ rollout: 'lineage', diagnostic: ILLEGAL_DIAGNOSTIC })
    }
  })

  it('超档（library-basic/library-composite/all）回退 lineage 并诊断；显式上限内档位照常', () => {
    expect(parseUndoRollout('library-basic')).toEqual({
      rollout: 'lineage',
      diagnostic: 'SYNAPSE_UNDO_ROLLOUT=library-basic 超出本版上限 lineage，回退 lineage'
    })
    expect(parseUndoRollout('library-composite')).toEqual({
      rollout: 'lineage',
      diagnostic: 'SYNAPSE_UNDO_ROLLOUT=library-composite 超出本版上限 lineage，回退 lineage'
    })
    expect(parseUndoRollout('all')).toEqual({
      rollout: 'lineage',
      diagnostic: 'SYNAPSE_UNDO_ROLLOUT=all 超出本版上限 lineage，回退 lineage'
    })
    // 显式更高上限只出现在解析器契约面（交付构建恒用缺省上限=lineage）。
    expect(parseUndoRollout('lineage', 'all')).toEqual({ rollout: 'lineage', diagnostic: null })
    expect(parseUndoRollout('library-basic', 'all')).toEqual({ rollout: 'library-basic', diagnostic: null })
    expect(parseUndoRollout('all', 'all')).toEqual({ rollout: 'all', diagnostic: null })
    expect(parseUndoRollout('off', 'all')).toEqual({ rollout: 'all', diagnostic: ILLEGAL_DIAGNOSTIC.replace('lineage', 'all') })
  })

  it('renderer 从 query 读同一解析器：缺省/非法/超档均落 lineage，query 不能关闭撤销；解析不打印', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(resolveStartupUndoRollout('?theme=sepia')).toEqual({ rollout: 'lineage', diagnostic: null })
    expect(resolveStartupUndoRollout('?undoRollout=lineage')).toEqual({ rollout: 'lineage', diagnostic: null })
    expect(resolveStartupUndoRollout('?undoRollout=off')).toEqual({ rollout: 'lineage', diagnostic: ILLEGAL_DIAGNOSTIC })
    expect(resolveStartupUndoRollout('?undoRollout=reader')).toEqual({ rollout: 'lineage', diagnostic: ILLEGAL_DIAGNOSTIC })
    expect(resolveStartupUndoRollout('?undoRollout=all')).toEqual({
      rollout: 'lineage',
      diagnostic: 'SYNAPSE_UNDO_ROLLOUT=all 超出本版上限 lineage，回退 lineage'
    })
    expect(resolveStartupUndoRollout('?undoRollout=off')).toEqual(resolveStartupUndoRollout('?undoRollout=reader'))
    expect(warn).toHaveBeenCalledTimes(0) // 解析不打印；打印责任在装配点
    warn.mockRestore()
  })
})
