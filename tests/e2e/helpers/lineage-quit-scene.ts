/**
 * [Task 4-C / V10] 同库退出与重启旅程的共用场景装配（tests-only；只动测试侧，不增产品面）。
 * 三件（lineage-node-quit-restart／lineage-quit-restart／recovery-a2-chains）重复的 Scene、
 * runScene 与再开共同段按 Rule of Three 抽到本件：
 * - 每例独立受护空根 profile：缺省 primeProfile 走 B 配方首启并真实退出后写业务种子；调用方
 *   按例给 prime（T4N：primeProfile 后 seedTargetCard；A2C：primeTwoGraphs）。
 * - 会话在 finally 内逆序收尾：先有界放行仍被扣的写观测闸，再走受控 profile 的有界清理；
 *   首窗已关（进程已退出）的会话跳过放行，不在已退出的假清理上做无意义等待。
 * - 再开共同段（正常退出后的再开与硬终止后的重启同径）：装写观测门与记录面、进编辑器前核
 *   旧域零注册、进脉络（锚卡仍在）。
 * 取证面全部复用 B/C 助手：受控 profile 与受护根守卫=lineage-disk-fixture，记录面与退出取证=
 * lineage-quit-restart-observe，写观测门=topic-submit-gate／lineage-pf1-reload。不预置、不读写
 * 任何恢复文件。
 */
import { openEmptyRootGuard, openProfile, type GuardedProfile, type ProfileSession } from './lineage-disk-fixture'
import { withWindowsWriter } from '../../utils/windows-writer-launch'
import { installPf1Gate } from './lineage-pf1-reload'
import {
  expectLegacyUnregistered, expectNoMissingEvidence, installQuitObserver, openLineageEdit, primeProfile, ready,
  reopenSameProfile, tapLog, type Launcher, type TapLog
} from './lineage-quit-restart-observe'
import { releaseAllTopicGate } from './topic-submit-gate'

export interface Scene {
  readonly guard: GuardedProfile
  readonly log: TapLog
  /** 本例启动序号：当前会话=n，其记录文件=log.file(n) */
  readonly launches: number
  /** 首次=打开；给 previous=同一 userData 新 attempt 再开（先收尾 previous） */
  launch(previous?: ProfileSession): Promise<ProfileSession>
  /** 只用于要硬终止的业务会话，预备和重开不走此入口。 */
  launchForKill(): Promise<ProfileSession>
}
type ScenePrime = (profile: string, launchProfile: Launcher | undefined) => Promise<void>

/** 收尾时放行仍被扣的闸的上界：evaluate 不返回也不拖住清理 */
const RELEASE_BOUND_MS = 3_000

/**
 * 有界收束：闸里仍被扣的写一律放行（未扣为空操作；进程已退出则 evaluate 被拒）。只用于收尾，
 * 到点清计时器不留悬挂；放行本身不是证据，不参与任何断言。首窗已关（进程已退出）的会话跳过，
 * 不在已退出的假清理上做无意义等待。
 */
async function releaseHeldWrites(session: ProfileSession): Promise<void> {
  if (session.win.isClosed()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, RELEASE_BOUND_MS)
  })
  try {
    await Promise.race([releaseAllTopicGate(session.app).catch(() => undefined), bound])
  } finally {
    clearTimeout(timer)
  }
}

/** 每例独立受护空根 profile：缺省 B 配方首启并真实退出后才写种子，调用方按例覆盖 prime；所有会话在 finally 内有界释放与清理 */
export async function runScene(
  launcher: Launcher | undefined,
  body: (scene: Scene) => Promise<void>,
  prime: ScenePrime = primeProfile
): Promise<void> {
  const guard = await openEmptyRootGuard()
  const log = tapLog()
  const opened: ProfileSession[] = []
  async function track(session: ProfileSession): Promise<ProfileSession> {
    opened.push(session)
    await ready(session.win)
    return session
  }
  const scene: Scene = {
    guard,
    log,
    get launches(): number {
      return opened.length
    },
    async launch(previous) {
      if (previous !== undefined) await previous.closeForCleanup()
      const session = previous === undefined
        ? await openProfile(guard.profile, launcher)
        : await reopenSameProfile(guard.profile, previous, launcher)
      return track(session)
    },
    async launchForKill() {
      if (process.platform !== 'win32') return scene.launch()
      const session = await withWindowsWriter(guard.profile, check => openProfile(guard.profile, launcher, check))
      return track(session)
    }
  }
  try {
    await prime(guard.profile, launcher)
    await body(scene)
    expectNoMissingEvidence(log, scene.launches) // 旅程走完后收尾核证：全程记录无缺证行
  } finally {
    for (const session of opened.reverse()) {
      await releaseHeldWrites(session)
      await session.closeForCleanup()
    }
    guard.close()
  }
}

/** 同库重开共同段（正常退出后的再开与硬终止后的重启同径）：装写观测门与记录面、进编辑器前核旧域零注册、进脉络（锚卡仍在） */
export async function reopenScene(scene: Scene, previous: ProfileSession): Promise<{ again: ProfileSession; m: number }> {
  const again = await scene.launch(previous)
  const m = scene.launches
  await installPf1Gate(again.app)
  await expectLegacyUnregistered(again, await installQuitObserver(again.app, scene.log.file(m)))
  await openLineageEdit(again.win)
  return { again, m }
}
