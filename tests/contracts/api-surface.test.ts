import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  API_SURFACE,
  allChannels,
  type ApiHandlers,
  type PreloadApi
} from '../../src/shared/ipc/api-surface'
import { NotImplementedError, unimplementedObject } from '../../src/shared/app-error'

describe('contracts/api-surface —— 接线表完整性（防契约漂移）', () => {
  it('通道名全局唯一', () => {
    const channels = allChannels().map((c) => c.channel)
    expect(new Set(channels).size).toBe(channels.length)
  })

  it('通道名符合 <域>/<动作> 命名规范', () => {
    for (const { channel } of allChannels()) {
      expect(channel, `通道名不规范：${channel}`).toMatch(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/)
    }
  })

  it('每个端点 Req/Res 都是 zod schema 且 Req 为 strict 对象', () => {
    const surface = API_SURFACE as Record<string, Record<string, { Req: z.ZodType; Res: z.ZodType }>>
    for (const { domain, method } of allChannels()) {
      const ep = surface[domain]?.[method]
      if (!ep) throw new Error(`接线表缺 ${domain}.${method}`)
      expect(typeof ep.Req.safeParse, `${domain}.${method}.Req 应为 zod schema`).toBe('function')
      expect(typeof ep.Res.safeParse, `${domain}.${method}.Res 应为 zod schema`).toBe('function')
      const parsed = ep.Req.safeParse({ __unknownField: 1 })
      expect(parsed.success, `${domain}.${method}.Req 应拒绝未知字段（strict）`).toBe(false)
    }
  })

  it('unimplementedObject 可完整满足 ApiHandlers 类型（骨架期类型自洽证明）', () => {
    // 样例号用非工单号字符串：真实工单号会随对应工单完成而被占位桩检查判红
    // workspaces 域（R1-WS1）为 bootstrap 组合装配域（api-surface ComposedHandlerDomains
    // ——ipc/index.ts 零改动裁决），此处显式枚举恢复该域的枚举覆盖
    const handlers: ApiHandlers = {
      library: unimplementedObject('SAMPLE-IPC', 'x'),
      reader: unimplementedObject('SAMPLE-IPC', 'x'),
      notes: unimplementedObject('SAMPLE-IPC', 'x'),
      tags: unimplementedObject('SAMPLE-IPC', 'x'),
      import_: unimplementedObject('SAMPLE-IPC', 'x'),
      enrich: unimplementedObject('SAMPLE-IPC', 'x'),
      export_: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_sensor: unimplementedObject('SAMPLE-IPC', 'x'),
      lineage: unimplementedObject('SAMPLE-IPC', 'x'),
      settings: unimplementedObject('SAMPLE-IPC', 'x'),
      system: unimplementedObject('SAMPLE-IPC', 'x'),
      folders: unimplementedObject('SAMPLE-IPC', 'x'),
      papers: unimplementedObject('SAMPLE-IPC', 'x'),
      figures: unimplementedObject('SAMPLE-IPC', 'x'), // [F-VISFB-43] 图表提取管线域（类型闭合随接线表增域）
      // [F-DBCAMP-01 DB-2 U2] AI 域六域（13 通道——契约=ipc/ai-schemas.ts）
      ai_sessions: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_messages: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_memory: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_tasks: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_audit: unimplementedObject('SAMPLE-IPC', 'x'),
      ai_cascade: unimplementedObject('SAMPLE-IPC', 'x'),
      // [F-DBCAMP-01 DB-3 U2] 快照导出域（5 通道——类型闭合随接线表增域）
      snapshot: unimplementedObject('SAMPLE-IPC', 'x'),
      workspaces: unimplementedObject<NonNullable<ApiHandlers['workspaces']>>('SAMPLE-IPC', 'x')
    }
    expect(() => handlers.library.list).toThrow(NotImplementedError)
    expect(() => handlers.library.list).toThrow('SAMPLE-IPC')
    expect(() => handlers.workspaces?.list).toThrow('SAMPLE-IPC')
    const _types: PreloadApi = handlers as never
    void _types
  })

  // [T6.1-A、T6.2] workspaces 域分别提供活动夹选择与只读工作查询。
  // 普通白名单桥，不扩 start() 或历史命令；管理面形状和边界不变。
  it('workspaces 域（R1-WS1 扩容）：六通道在表 + create 名长 1-40 边界 + Res 形状', () => {
    expect(Object.keys(API_SURFACE.workspaces).sort())
      .toEqual(['create', 'folderContext', 'folderWork', 'list', 'rename', 'switch'])
    const create = API_SURFACE.workspaces.create.Req.safeParse({ name: '课'.repeat(40) })
    expect(create.success).toBe(true) // 40 字=上限含端
    expect(API_SURFACE.workspaces.create.Req.safeParse({ name: '课'.repeat(41) }).success).toBe(false)
    expect(API_SURFACE.workspaces.create.Req.safeParse({ name: '' }).success).toBe(false)
    expect(
      API_SURFACE.workspaces.list.Res.safeParse({
        items: [
          { id: 'default', name: '默认课题', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 }
        ],
        currentId: 'default'
      }).success
    ).toBe(true)
    expect(API_SURFACE.workspaces.list.Res.safeParse({ items: [], currentId: '' }).success).toBe(false)
    expect(API_SURFACE.workspaces.switch.Res.safeParse({ ok: true }).success).toBe(true)
    expect(API_SURFACE.workspaces.rename.Res.safeParse({ ok: true }).success).toBe(true)
  })

  // [T6.1-A] folderContext 通道形状：请求=严格判别联合（resolve{workspaceId} /
  // select{expected,targetFolderId,paperId?}，显式 kind），成功数据严格为 C。
  // 通道=workspaces/folder-context（命名规范由上方通用性质用例覆盖）。
  it('workspaces.folderContext（[T6.1-A]）：Req 严格判别联合 + Res 严格 C 正反例', () => {
    const ep = API_SURFACE.workspaces.folderContext
    const c = (folderId: string, folderEpoch = 0) => ({
      workspaceId: 'default',
      generation: 'epoch:1',
      folderId,
      folderEpoch
    })
    // 正例：resolve；select 不带篇/带篇
    expect(ep.Req.safeParse({ kind: 'resolve', workspaceId: 'default' }).success).toBe(true)
    expect(ep.Req.safeParse({ kind: 'select', expected: c('f-a'), targetFolderId: 'f-b' }).success).toBe(true)
    expect(
      ep.Req.safeParse({ kind: 'select', expected: c('f-a'), targetFolderId: 'f-b', paperId: 'p-1' }).success
    ).toBe(true)
    // Res：严格 C——四字段全在才过
    expect(ep.Res.safeParse(c('f-a')).success).toBe(true)
    expect(ep.Res.safeParse({ ...c('f-a'), extra: 1 }).success).toBe(false)
    // 负例：缺字段
    expect(ep.Req.safeParse({ kind: 'resolve' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', expected: c('f-a') }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', targetFolderId: 'f-b' }).success).toBe(false)
    // 负例：空 ID（标识非空）
    expect(ep.Req.safeParse({ kind: 'resolve', workspaceId: '' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', expected: c(''), targetFolderId: 'f-b' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', expected: c('f-a'), targetFolderId: '' }).success).toBe(false)
    // 负例：额外键（逐层 strict——信封与 expected 内层都拒）
    expect(ep.Req.safeParse({ kind: 'resolve', workspaceId: 'w', extra: 1 }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', expected: { ...c('f-a'), extra: 1 }, targetFolderId: 'f-b' }).success)
      .toBe(false)
    // 负例：负/小数/不安全序号（序号=非负安全整数）
    expect(ep.Req.safeParse({ kind: 'select', expected: c('f-a', -1), targetFolderId: 'f-b' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', expected: c('f-a', 1.5), targetFolderId: 'f-b' }).success).toBe(false)
    expect(
      ep.Req.safeParse({ kind: 'select', expected: c('f-a', Number.MAX_SAFE_INTEGER + 1), targetFolderId: 'f-b' })
        .success
    ).toBe(false)
    // 负例：伪造操作混形（resolve 带字段 / select 缺内层 / 未知 kind）
    expect(ep.Req.safeParse({ kind: 'resolve', workspaceId: 'w', targetFolderId: 'f-b' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'select', workspaceId: 'w' }).success).toBe(false)
    expect(ep.Req.safeParse({ kind: 'other', workspaceId: 'w' }).success).toBe(false)
    // Res 负例：负序号 / 缺字段
    expect(ep.Res.safeParse({ ...c('f-a'), folderEpoch: -1 }).success).toBe(false)
    expect(ep.Res.safeParse({ workspaceId: 'default', generation: 'g', folderId: 'f-a' }).success).toBe(false)
  })

  it('workspaces.folderWork：只读核实来源和可选目标，不接收选择命令或客户端历史判断', () => {
    const ep = API_SURFACE.workspaces.folderWork
    expect(ep?.channel).toBe('workspaces/folder-work')
    const expected = { workspaceId: 'default', generation: 'g', folderId: 'a', folderEpoch: 3 }
    const target = { targetFolderId: 'b', paperId: 'p' }
    const facts = { source: expected, version: 4, hasHistory: false, hasRecoverableRemount: true, hasInFlight: false }
    for (const req of [{ expected }, { expected, target: { targetFolderId: 'b' } }, { expected, target }]) {
      expect(ep.Req.parse(req)).toEqual(req)
    }
    for (const bad of [
      { target }, { expected, kind: 'select', ...target }, { expected, hasHistory: false },
      { expected: { ...expected, version: 4 } }, { expected: { ...expected, folderEpoch: -1 } },
      { expected, target: { paperId: 'p' } }, { expected, target: { ...target, paperId: '' } },
      { expected, target: { ...target, targetFolderId: '' } }, { expected, target: { ...target, extra: true } }
    ]) expect(ep.Req.safeParse(bad).success).toBe(false)
    expect(ep.Res.parse(facts)).toEqual(facts)
    for (const field of Object.keys(facts)) {
      expect(ep.Res.safeParse({ ...facts, [field]: undefined }).success).toBe(false)
    }
    for (const invalid of [
      { version: -1 }, { version: 0.1 }, { version: Number.MAX_SAFE_INTEGER + 1 }, { hasHistory: 0 },
      { hasRecoverableRemount: null }, { hasInFlight: 'false' }, { source: { ...expected, target } }, { target }
    ]) expect(ep.Res.safeParse({ ...facts, ...invalid }).success).toBe(false)
  })

  it('所有模型 schema fixture 往返：合法通过/非法拒绝（抽样关键端点）', () => {
    // library.list 请求：分页默认值填充
    const list = API_SURFACE.library.list.Req.safeParse({})
    expect(list.success).toBe(true)
    if (list.success) {
      expect(list.data).toMatchObject({ sort: 'added_desc', offset: 0, limit: 50 })
    }
    // reader.saveAnnotation 请求：标注定位器字段齐全才通过（expected 严格必填——
    // 三个探针都携合法条件，拒绝原因不与缺条件混叠，T6.3 A2）
    const legalExpected = { workspaceId: 'ws1', paperId: 'p1', annotationId: 'a1', row: null }
    const badAnn = API_SURFACE.reader.saveAnnotation.Req.safeParse({
      paperId: 'p1',
      annotation: { page: 0 },
      expected: legalExpected
    })
    expect(badAnn.success).toBe(false)
    const goodAnn = API_SURFACE.reader.saveAnnotation.Req.safeParse({
      paperId: 'p1',
      annotation: {
        page: 0,
        kind: 'highlight',
        color: 'yellow',
        quoteText: '水',
        prefixText: '',
        suffixText: '',
        startOffset: 0,
        endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
        comment: ''
      },
      expected: legalExpected
    })
    expect(goodAnn.success).toBe(true)
    // 非法颜色拒绝
    const badColor = API_SURFACE.reader.saveAnnotation.Req.safeParse({
      paperId: 'p1',
      annotation: {
        page: 0,
        kind: 'highlight',
        color: 'black',
        quoteText: '',
        prefixText: '',
        suffixText: '',
        startOffset: 0,
        endOffset: 0,
        rects: [],
        comment: ''
      },
      expected: legalExpected
    })
    expect(badColor.success).toBe(false)
  })
})
