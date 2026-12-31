/**
 * [F-UNDOHIST-02 W7→W12-E3 §6.1] 常规档旅程（scripts/run-history-e2e.mjs 的
 * w7:regular 格）。旧「常规构建＋显式 off=零隔离接线负证」前提随唯一交付档死亡
 * （批00 h-w7.log 首败实况），按表重写：保默认与显式 lineage 两套删/关旅程——
 * 各一独立 profile、两次启动同参数、不向应用漏旧参数；旅程与环境单源=
 * w7-regular-env（完整桥＋实际事件验证：evicted/边界观测随迁）。
 * [Task 4 W7c] 恢复旅程随磁盘恢复副本退役（R23、R24），改为混放旧根旅程：默认与
 * 显式 lineage 各一独立受控 profile——旧件在场但无恢复入口、无图替换；真实笔记单行
 * 入库并入历史；显式定稿以结果行实字、真实 committed 回执、库与两侧实证为完成锚。
 * 断言一律真实文本＋真实库回读。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import {
  expectLegacyUntouched,
  regularCloseJourney,
  regularDeleteJourney,
  regularLegacyRootJourney,
  setupRegular,
  setupRegularLegacyRoot
} from './w7-regular-env'

interface JourneyCtx {
  app: ElectronApplication
  win: Page
  userData: string
}

async function runJourney(explicitLineage: boolean, journey: (ctx: JourneyCtx) => Promise<void>): Promise<void> {
  const ctx = await setupRegular(explicitLineage)
  try {
    await journey(ctx)
    // 不向应用漏旧参数（缺省=env 无 rollout；显式=恰 lineage）
    const envRollout = await ctx.app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)
    expect(envRollout === undefined || envRollout === 'lineage', `rollout env=${String(envRollout)}`).toBe(true)
  } finally {
    await ctx.app.close()
  }
}

test('W7a 常规默认启动真删旅程：完整桥＋evicted 与目标单元消失＋永久删除＋双播序＋幸存实字', async () => {
  guardHistoryCase()
  await runJourney(false, (ctx) => regularDeleteJourney(ctx.win, ctx.userData))
})

test('W7a 常规显式 lineage 真删旅程：完整桥＋evicted 与目标单元消失＋永久删除＋双播序＋幸存实字', async () => {
  guardHistoryCase()
  await runJourney(true, (ctx) => regularDeleteJourney(ctx.win, ctx.userData))
})

test('W7d 常规默认启动真关页旅程：取消零边界＋确认恰一次边界＋重开保留行', async () => {
  guardHistoryCase()
  await runJourney(false, (ctx) => regularCloseJourney(ctx.app, ctx.win, ctx.userData))
})

test('W7d 常规显式 lineage 真关页旅程：取消零边界＋确认恰一次边界＋重开保留行', async () => {
  guardHistoryCase()
  await runJourney(true, (ctx) => regularCloseJourney(ctx.app, ctx.win, ctx.userData))
})

/** 混放旧根旅程编排：旧根阶段自带收尾（关本例 app＋收本例守卫的目录监测）；进程
 *  退出后另核受护面——退出路径（含退出前保存）同样不触碰旧件。 */
async function runLegacyRootJourney(explicitLineage: boolean): Promise<void> {
  const stage = await setupRegularLegacyRoot(explicitLineage)
  try {
    await regularLegacyRootJourney(stage.app, stage.win, stage.guard)
    // 不向应用漏旧参数（判据同 runJourney：缺省=env 无 rollout；显式=恰 lineage）
    const envRollout = await stage.app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)
    expect(envRollout === undefined || envRollout === 'lineage', `rollout env=${String(envRollout)}`).toBe(true)
  } finally {
    await stage.dispose()
  }
  await expectLegacyUntouched(stage.guard, '进程退出后')
}

test('W7c 常规默认启动混放旧根旅程：无恢复入口无图替换＋零图边界＋真实笔记单行入历史＋显式定稿实字', async () => {
  guardHistoryCase()
  await runLegacyRootJourney(false)
})

test('W7c 常规显式 lineage 混放旧根旅程：无恢复入口无图替换＋零图边界＋真实笔记单行入历史＋显式定稿实字', async () => {
  guardHistoryCase()
  await runLegacyRootJourney(true)
})
