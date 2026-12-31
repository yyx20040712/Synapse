// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { candidateCells } from '../../../src/renderer/features/lineage/card-drag-grid'
import { sampleFrameHit } from '../../../src/renderer/features/lineage/drag-session-geometry'

// UI02：内容宽 528=偶行三格、奇行两格。框原点为 0，边框由 DOM 桩设为零。
// 只把真实未占格当空位，不能由卡数推导最后一格。
describe('UI02 已有空格与新行命中', () => {
  it('单行已满仍显示下一行左右两格；未满同时保留原行剩余格', () => {
    expect(candidateCells(3, 528, [0, 1, 2], true)).toEqual([3, 4])
    expect(candidateCells(2, 528, [0, 1], true)).toEqual([2, 3, 4])
  })

  it('甲乙丙实际占 0、1、4，目标在下一行中间，空槽不能遮住丙或目标', () => {
    expect(candidateCells(5, 528, [0, 1, 4, 6], true)).toEqual([2, 3, 5, 7])
    expect(candidateCells(5, 528, [0, 1, 4], false)).toEqual([2, 3])
  })

  it('下拉带按横坐标逐槽选中，旧末卡的左右两侧不能替代新行', () => {
    const frameEl = document.createElement('div')
    frameEl.style.cssText = 'width:528px; padding:0; border:0'
    frameEl.getBoundingClientRect = () => new DOMRect(0, 0, 528, 148)
    const s = { frameEl, srcIds: ['甲', '乙', '丙'], srcIdx: 2, insertIdx: 2, grid: { width: 528, slots: [0, 1, 2] } }
    expect(sampleFrameHit(s, 176, 190, true).nextIdx).toBe(3)
    expect(sampleFrameHit(s, 376, 190, true).nextIdx).toBe(4)
  })

  it('旧行空槽能命中原格而非最邻近的实有卡，收窄后采用冻结宽度', () => {
    const frameEl = document.createElement('div')
    frameEl.style.cssText = 'width:728px; padding:0; border:0'
    frameEl.getBoundingClientRect = () => new DOMRect(0, 0, 728, 292)
    const s = { frameEl, srcIds: ['甲', '乙', '丙'], srcIdx: 4, insertIdx: 4, grid: { width: 528, slots: [0, 1, 4] } }
    expect(sampleFrameHit(s, 176, 218, false).nextIdx).toBe(3)
    expect(sampleFrameHit(s, 376, 218, false).nextIdx).toBe(4)
  })
})
