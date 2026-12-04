/**
 * [F-UNDOHIST-02 W7] 常规负向旅程（scripts/run-history-e2e.mjs 的 w7:regular
 * 格——常规包 `.e2e-history-builds/<runId>/regular`＋rollout reader/off 两档；
 * 旅程与环境单源=w7-regular-env，W7 返工 F8/F9 拆件）。锁面：常规构建与显式
 * off=零隔离接线负证——真删/关页/恢复（含 F9 先取消段）旅程 reader/off 六例。
 * 断言一律真实文本＋真实库回读。
 */
import { test, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import {
  regularCloseJourney,
  regularDeleteJourney,
  regularRecoveryJourney,
  setupRegular
} from './w7-regular-env'

async function runJourney(rollout: string, journey: (win: Page, userData: string) => Promise<void>): Promise<void> {
  const { app, win, userData } = await setupRegular(rollout)
  try {
    await journey(win, userData)
  } finally {
    await app.close()
  }
}

test('W7a 常规 reader 档真删旅程：零隔离桥＋永久删除＋双播序＋幸存实字', async () => {
  guardHistoryCase()
  await runJourney('reader', regularDeleteJourney)
})

test('W7a 常规显式 off 档真删旅程：零隔离桥＋永久删除＋双播序＋幸存实字', async () => {
  guardHistoryCase()
  await runJourney('off', regularDeleteJourney)
})

test('W7d 常规 reader 档真关页旅程：取消/确认二选＋重开保留行＋零隔离桥', async () => {
  guardHistoryCase()
  await runJourney('reader', regularCloseJourney)
})

test('W7d 常规显式 off 档真关页旅程：取消/确认二选＋重开保留行＋零隔离桥', async () => {
  guardHistoryCase()
  await runJourney('off', regularCloseJourney)
})

test('W7c 常规 reader 档恢复旅程：先取消（F9）＋替换确认＋副本落库＋槽 release＋零隔离桥', async () => {
  guardHistoryCase()
  await runJourney('reader', regularRecoveryJourney)
})

test('W7c 常规显式 off 档恢复旅程：先取消（F9）＋替换确认＋副本落库＋槽 release＋零隔离桥', async () => {
  guardHistoryCase()
  await runJourney('off', regularRecoveryJourney)
})
