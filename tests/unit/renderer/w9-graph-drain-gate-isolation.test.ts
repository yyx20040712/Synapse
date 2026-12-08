// @vitest-environment jsdom
/**
 * [W9 返工 B2 扩面] 图 runReverse（lane 逆向共享执行核心——W8 键盘与 W3 受控口
 * 同走一条链）冲突待重读门负例：drain ok 但前序 B8 写被 CONFLICT 拒绝丢弃
 * （conflictTouched/needsReload 置位）时，未和解不得派发逆向——排空不放行
 * （计划 §3.1「图 drain() 可能 ok:true, conflictTouched:true……不以排空放行」
 * 对图族统一的合同面，逆向核心与正向执行体同门）。
 * 红证（修复前实测）：现状直接 submit undo——reverseSubmits=1、undo 已执行、栈动。
 * 修后绿：链尾和解未 applied（graph 读失败折叠 failed）=明确拒绝零派发、栈/库行
 * 不动、needsReload 位保留（未被吞）、错误面在场。
 * 夹具=w9-edge-scope-fixture 单源（真库/真协调器/隔离桥桩——与各片 R 件共用夹具，
 * 断言点独立：逆向派发/栈/库行/待重读位/错误面）。
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  api, setupEdgeScope, teardownEdgeScope, dbNote, snap, forwardSubmits,
  reverseSubmits, runKeyboard, seedNote, show
} from './w9-edge-scope-fixture'
import { ApiClientError } from '../../../src/renderer/api/client'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

beforeEach(async () => {
  await setupEdgeScope()
  seedNote('fn-gate', '门前面目')
  show()
})

afterEach(teardownEdgeScope)

const save = (): Promise<void> => useLineageStore.getState().save()

it('B2 扩面：runReverse 遇前序 CONFLICT 丢弃（conflictTouched/needsReload）未和解零派发', async () => {
  // 前向单元入栈（用户语境笔记坐标编辑——undo 有顶）
  runWithNoteWriteSource({ source: 'user' }, () => useLineageStore.getState().updateFloatingNote('fn-gate', { x: 70, y: 80 }))
  await save()
  expect(forwardSubmits()).toHaveLength(1)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'floating-note-edit' }] })
  // 前序 B8 写（无语境笔记动作=既有暂存链）在逆向执行体 drain 内被 CONFLICT 拒绝丢弃
  // →drain 返回 ok:true+conflictTouched:true，needsReload 置位——排空不放行
  api.lineage.upsertFloatingNote.mockRejectedValueOnce(new ApiClientError('CONFLICT', '条件写冲突', 'conditional-write-conflict'))
  useLineageStore.getState().addFloatingNote(10, 10, '冲突牺牲品') // 无语境=B8 入暂存
  expect(useLineageStore.getState().queue).toHaveLength(1)
  expect(await runKeyboard('undo')).toBe(false) // 门拒绝（红：现状 true——undo 照常派发执行）
  expect(reverseSubmits()).toHaveLength(0) // 未和解零派发（红：1——undo 已抵 main 执行）
  expect(dbNote('fn-gate')).toMatchObject({ x: 70, y: 80 }) // 库行不动（undo 未执行）
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'floating-note-edit' }], future: [] }) // 栈不动
  expect(useLineageStore.getState().needsReload).toBe(true) // 待重读位未被吞（未假和解）
  expect(useLineageStore.getState().lastWriteError).not.toBeNull() // 明确拒绝面（不吞不静默重试）
})
