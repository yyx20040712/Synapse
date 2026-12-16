import { describe, expect, it } from 'vitest'
import { noteDraftSnapshotSchema, writeActionSchema } from '../../src/shared/models/lineage-edit'

/**
 * 脉络编辑模型契约——src/shared/models/lineage-edit.ts 单源对账（always-active，不经
 * guardedDescribe）。writeAction 两例自 recovery-schemas.test.ts（[F-VISFB-65 U1]）迁入：
 * 样本与断言原样，取样路径改为 models/lineage-edit 本体。草稿快照只看业务面的接纳与拒绝。
 */
describe('contracts/lineage-edit —— 脉络编辑模型单源契约（普通队列动作与草稿快照）', () => {
  it('writeActionSchema：七 kind 判别联合各合法形过检（类型单源迁 shared——WriteAction 迁移锚）', () => {
    const cases = [
      { kind: 'patch-node', id: 'n1', patch: { x: 1, y: 2 } },
      { kind: 'patch-node', id: 'n1', patch: {}, override: { slot: 3 } },
      { kind: 'remove-node', id: 'n1' },
      {
        kind: 'upsert-edge',
        input: { id: 'e1', fromNode: 'a', toNode: 'b', label: '', via: null, fromAnchor: null, toAnchor: null },
        isNew: true,
        silentSave: true
      },
      { kind: 'remove-edge', id: 'e1' },
      { kind: 'upsert-line-type-names', input: ['一', '二', '三', '四', '五', '六'] },
      { kind: 'upsert-floating-note', input: { folderId: '__main__', x: 0, y: 0, content: '文' }, isNew: true },
      { kind: 'remove-floating-note', id: 'f1' }
    ] as const
    for (const c of cases) {
      expect(writeActionSchema.safeParse(c).success, `${c.kind} 应过检`).toBe(true)
    }
  })

  it('writeActionSchema：未知 kind/未知字段/畸形 input 拒绝', () => {
    expect(writeActionSchema.safeParse({ kind: 'explode-graph' }).success).toBe(false)
    expect(writeActionSchema.safeParse({ kind: 'remove-node', id: 'n1', extra: 1 }).success).toBe(false)
    expect(
      writeActionSchema.safeParse({ kind: 'upsert-floating-note', input: { folderId: '', x: 0, y: 0, content: '' } })
        .success
    ).toBe(false)
  })

  it.each<[string, unknown, boolean]>([
    ['合法形 {noteId,text} 过检', { noteId: 'f1', text: '未收口草稿' }, true],
    ['正文空串过检', { noteId: 'f1', text: '' }, true],
    ['noteId 空串拒绝', { noteId: '', text: '草稿' }, false],
    ['noteId 非字符串拒绝', { noteId: 1, text: '草稿' }, false],
    ['text 非字符串拒绝', { noteId: 'f1', text: 1 }, false],
    ['缺 text 拒绝', { noteId: 'f1' }, false],
    ['多出未知字段拒绝', { noteId: 'f1', text: '草稿', extra: 1 }, false],
    ['null 拒绝', null, false]
  ])('noteDraftSnapshotSchema：%s', (_name, snapshot, accepted) => {
    expect(noteDraftSnapshotSchema.safeParse(snapshot).success).toBe(accepted)
  })
})
