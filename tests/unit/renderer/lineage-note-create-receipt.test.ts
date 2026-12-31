// @vitest-environment jsdom
/**
 * [F-NOTEFOCUS-01] 原创建写的身份与结算单测（P2 提交② NOTEFOCUS——计划 §4 R 组）。
 * 真实 lane/queue/executor/编辑单元（世界件真 store 写链：addFloatingNote 四参形态经
 * editUnit+enqueue，save() 走 chain flush→drain→executor）+transport 单次门闩；
 * subscribeNoteCreateFact 直读事实流。红证：以「队空=成功」/错动作/错链通知/吞失效
 * 事实的定点变异取红（cp 备份→变异→核红→cp 还原→diff 空；不把 import 缺失当语义红）。
 */
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { ApiClientError } from '../../../src/renderer/api/client'
import { resolveGhostFolderDecision } from '../../../src/renderer/features/lineage/conflictResolution'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import {
  publishNoteCreateFact,
  subscribeNoteCreateFact,
  type NoteCreateFact
} from '../../../src/renderer/features/lineage/note-create-write-receipt'
import type { WriteAction } from '@shared/models/lineage-edit'
import {
  gateUpsertNoteOnce,
  makeNote,
  mountFloatingNotes,
  releaseSettleWindow,
  storeState,
  stubApi,
  type MountedNotes,
  type UpsertGate
} from '../../utils/lineage-p2-note-world'

let mounted: MountedNotes | null = null
afterEach(async () => {
  await mounted?.unmount()
  mounted = null
})

interface Accepted {
  id: string
  action: WriteAction
}

/** 真实编辑单元创建（经 editUnit+enqueue；接受纳引用）——不扣门不落链 */
async function acceptOnly(): Promise<Accepted> {
  let accepted: Accepted | null = null
  await act(async () => {
    storeState().addFloatingNote(60, 60, '', (id, action) => {
      accepted = { id, action }
    })
  })
  const a: Accepted | null = accepted
  if (a === null) throw new Error('创建未接纳')
  return a
}

/** 接纳+按创建 id 扣回执+save() 入链（链尾承诺供结算窗放行） */
async function acceptedCreation(): Promise<{ accepted: Accepted; gate: UpsertGate; flush: Promise<void> }> {
  const accepted = await acceptOnly()
  const gate = gateUpsertNoteOnce(accepted.id)
  let flush: Promise<void> = Promise.resolve()
  await act(async () => {
    flush = storeState().save()
  })
  return { accepted, gate, flush }
}

describe('原创建写的身份与结算', () => {
  it('R1 仅接纳的菜单创建绑定动作并在本链交付同号成功', async () => {
    mounted = await mountFloatingNotes([])
    // 门拒格：quit 冻结窗创建被 editUnit 拒——零接纳、零入队（不开错编辑器）
    setQuitClosing(true)
    let rejected: Accepted | null = null
    await act(async () => {
      storeState().addFloatingNote(10, 10, '', (id, action) => {
        rejected = { id, action }
      })
    })
    const r: Accepted | null = rejected
    expect(r).toBeNull() // 拒绝零接纳（变异=门拒仍接纳此处红）
    expect(storeState().floatingNotes).toHaveLength(0)
    setQuitClosing(false)
    // 正格：队前有他笔——接纳引用=队尾同一对象；真应答前零成功；交付同号同链
    mounted = await mountFloatingNotes([makeNote({ id: 'fn-0', content: '基线' })])
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    await act(async () => {
      storeState().updateFloatingNote('fn-0', { content: '队前改' }) // 队前他笔（链未起步——编辑锁放行）
    })
    const accepted = await acceptOnly()
    const queue = storeState().queue // 读点在 save 前——入暂存即断言（save 一起步就出队）
    expect(queue).toHaveLength(2)
    expect(queue[0]).toMatchObject({ kind: 'upsert-floating-note', input: { id: 'fn-0' } }) // 队前他笔
    expect(queue[1]).toBe(accepted.action) // 绑定=入队同一引用（withLocalId 对已携 id 原样返回）
    const gate = gateUpsertNoteOnce(accepted.id)
    let flush: Promise<void> = Promise.resolve()
    await act(async () => {
      flush = storeState().save()
    })
    expect(facts.filter((f) => f.type === 'success' && f.action === accepted.action)).toHaveLength(0) // 本创建真应答前零成功（队前他笔的 success 不算）
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    unsub()
    const drain = facts.find((f) => f.type === 'drain-start' && f.action === accepted.action)
    const ok = facts.find((f) => f.type === 'success' && f.action === accepted.action)
    expect(drain).toBeDefined() // 进入实际 drain（Q→W 关联链）
    expect(ok).toBeDefined()
    expect(ok!.savedId).toBe(accepted.id) // 同号成功（真实 saved.id）
    expect(ok!.chainId).toBe(drain!.chainId) // 同链关联
    expect(facts.filter((f) => f.type === 'chain-settled' && f.chainId === drain!.chainId)).toHaveLength(1)
    expect(storeState().queue).toHaveLength(0)
  })

  it('R2 覆盖、错回显、失败及重试均不交付原创建成功', async () => {
    mounted = await mountFloatingNotes([])
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    // 融合格：接纳后同 id 更新整替未派发动作——superseded 事实、原引用永无 success
    const mAcc = await acceptOnly()
    await act(async () => {
      storeState().updateFloatingNote(mAcc.id, { content: '融合改' })
    })
    expect(facts.filter((f) => f.type === 'superseded' && f.action === mAcc.action)).toHaveLength(1)
    await act(async () => {
      await storeState().save()
    })
    expect(facts.filter((f) => f.type === 'success' && f.action === mAcc.action)).toHaveLength(0)
    expect(facts.some((f) => f.type === 'success' && f.action !== mAcc.action)).toBe(true) // 落库的是融合后引用
    unsub()
    // 错回显格：门放行异 id 行——success 事实回报真实 saved.id（≠入参 id）
    mounted = await mountFloatingNotes([])
    const facts2: NoteCreateFact[] = []
    const unsub2 = subscribeNoteCreateFact((f) => facts2.push(f))
    const { accepted: eAcc, gate, flush } = await acceptedCreation()
    await releaseSettleWindow(async () => {
      gate.release({ id: 'fn-echo-other' }) // 回显行 id 异于请求
      await flush
    })
    const echo = facts2.find((f) => f.type === 'success' && f.action === eAcc.action)
    expect(echo).toBeDefined()
    expect(echo!.savedId).toBe('fn-echo-other')
    unsub2()
    // 失败格：failure 原地发布；UI 式一次性观察者失败即脱订——重试成功不再交付它
    mounted = await mountFloatingNotes([])
    const facts3: NoteCreateFact[] = []
    let unsub3: (() => void) | null = null
    unsub3 = subscribeNoteCreateFact((f) => {
      facts3.push(f)
      if (f.type === 'failure') unsub3?.()
    })
    const { accepted: fAcc, gate: fGate, flush: fFlush } = await acceptedCreation()
    await releaseSettleWindow(async () => {
      fGate.fail('注入的系统失败')
      await fFlush
    })
    expect(facts3.filter((f) => f.type === 'failure' && f.action === fAcc.action)).toHaveLength(1)
    expect(storeState().queue[0]).toMatchObject({ kind: 'upsert-floating-note' }) // 队首保留
    await act(async () => {
      await storeState().save() // 用户重试原链落库
    })
    expect(storeState().saveStatus).toBe('clean')
    expect(storeState().queue).toHaveLength(0)
    expect(facts3.filter((f) => f.type === 'success')).toHaveLength(0) // 脱订后不交付（不复活意图）
    // CONFLICT 格：拒绝型丢弃——conflict-discard 事实、永不成功
    mounted = await mountFloatingNotes([])
    const facts4: NoteCreateFact[] = []
    const unsub4 = subscribeNoteCreateFact((f) => facts4.push(f))
    const { accepted: cAcc, gate: cGate, flush: cFlush } = await acceptedCreation()
    await releaseSettleWindow(async () => {
      cGate.failWith(new ApiClientError('CONFLICT', '笔记已被删除'))
      await cFlush
    })
    expect(facts4.filter((f) => f.type === 'conflict-discard' && f.action === cAcc.action)).toHaveLength(1)
    expect(facts4.some((f) => f.type === 'success')).toBe(false)
    expect(storeState().queue).toHaveLength(0)
    unsub4()
    // remap 格：GHOST_FOLDER 三联判据命中→决出主图——ghost-remap 换出原引用
    mounted = await mountFloatingNotes([])
    const facts5: NoteCreateFact[] = []
    const unsub5 = subscribeNoteCreateFact((f) => facts5.push(f))
    const { accepted: gAcc, gate: gGate, flush: gFlush } = await acceptedCreation()
    await releaseSettleWindow(async () => {
      gGate.failWith(new ApiClientError('CONFLICT', '死夹降级', 'GHOST_FOLDER'))
      await new Promise((r) => setTimeout(r, 0)) // 降级询问挂起后再决出
      resolveGhostFolderDecision('remap-main-graph')
      await gFlush
    })
    expect(facts5.filter((f) => f.type === 'ghost-remap' && f.action === gAcc.action)).toHaveLength(1)
    expect(facts5.some((f) => f.type === 'success' && f.action === gAcc.action)).toBe(false) // 原引用永不成功
    expect(storeState().floatingNotes.every((n) => n.folderId === '__main__')).toBe(true) // 已矫正主图
    unsub5()
  })

  it('R3 链上让位、前驱失败和后续无关写不冒领创建结果', async () => {
    mounted = await mountFloatingNotes([makeNote({ id: 'fn-9', content: '后件' })])
    stubApi.lineage.removeFloatingNote.mockRejectedValueOnce(new Error('注入的后件失败'))
    const facts: NoteCreateFact[] = []
    const unsub = subscribeNoteCreateFact((f) => facts.push(f))
    const accepted = await acceptOnly()
    await act(async () => {
      storeState().removeFloatingNote('fn-9') // 后件接在创建之后入队（链未起步——编辑锁放行；失败不改写本笔成功）
    })
    const gate = gateUpsertNoteOnce(accepted.id)
    let flush: Promise<void> = Promise.resolve()
    await act(async () => {
      flush = storeState().save()
    })
    await releaseSettleWindow(async () => {
      gate.release()
      await flush
    })
    unsub()
    const ok = facts.find((f) => f.type === 'success' && f.action === accepted.action)
    expect(ok).toBeDefined() // 本笔成功（不被后件失败改写）
    const settle = facts.find((f) => f.type === 'chain-settled' && f.chainId === ok!.chainId)
    expect(settle).toBeDefined() // 本链结算交付（链错误相位不改事实归属）
    expect(facts.some((f) => f.type === 'success' && f.action !== accepted.action)).toBe(false) // 无冒领
    expect(storeState().lastWriteError).not.toBeNull() // 后件失败真实可见
    // 重复/旧回执不动新订阅：旧退订函数不影响后到订阅（叶子合约）
    const got: string[] = []
    const unsub1 = subscribeNoteCreateFact(() => {
      got.push('l1')
    })
    const unsub2 = subscribeNoteCreateFact(() => {
      got.push('l2')
    })
    unsub1()
    unsub1() // 旧回调重复退订
    publishNoteCreateFact({ type: 'chain-settled', action: null, chainId: -1 })
    expect(got).toEqual(['l2'])
    unsub2()
    // 观察者抛错：不落业务写 catch——真实写恰一次、队空、clean
    mounted = await mountFloatingNotes([])
    const unsub3 = subscribeNoteCreateFact(() => {
      throw new Error('观察者异常')
    })
    const { gate: g2, flush: f2 } = await acceptedCreation()
    await releaseSettleWindow(async () => {
      g2.release()
      await f2
    })
    unsub3()
    expect(storeState().queue).toHaveLength(0)
    expect(storeState().saveStatus).toBe('clean')
  })
})
