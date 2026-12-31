/**
 * e2e userData 过期清扫纯逻辑（单测=tests/unit/e2e-userdata-sweep.test.ts）。
 *
 * 接线现状：原薄壳调用点 tests/e2e/global-setup.ts 已随 F-TESTSYS-01 T1a
 * 撤下（见 6bceb74e 与 INV-199；退役落点与缘由见
 * global-setup.ts 头注）——本函数现无生产调用方，唯一调用=合约单测；
 * /tmp synapse-* 历史遗留不自动清理。
 *
 * 约束来源：B5 批快照 openItem⑥（2026-11-26 用户裁决挂账——「freshDir 不回收的
 * 基建缺陷=下次触碰 tests/e2e/e2e-env.ts 时顺手修」）；2026-11-30 W4 收尾全量
 * e2e 环境事故定性（/tmp synapse-* 泄漏 1238 目录把 7.6G tmpfs 顶到 80%→
 * Chromium 字体服务 EDQUOT FATAL→渲染进程全灭→202/209，史料=flake 台账
 * 2026-11-30 条）。
 *
 * 退役设计背景（原接线已撤、本函数现无生产调用方——以下为当次设计依据，
 * 不代表现行行为）：泄漏路径=启动挂起缓解的 SIGKILL（launch userData 为
 * 一次性测试目录、无优雅保存诉求）与任何未达清理段的用例失败——进程被杀
 * 或用例中止后夹具清理不可达；当时判定唯一可靠时机=下一轮 e2e 开始时回收
 * 上轮遗留。53 个 spec 各自 mkdtemp（/tmp synapse-*）且正常路径零回收，
 * 故设本件单点回收、不改各 spec。
 *
 * 只认 tmpdir() 根下直接条目、目录、synapse- 前缀（本仓 e2e userData 命名
 * 约定，全部大体积泄漏面）；非前缀条目/文件不动。stale=24h：单轮 e2e 寿命
 * （本地约 30 分钟、CI 窄视口含重试最长约 1 小时）远小于 24h，同机并行轮次
 * 的活动目录 mtime 恒新于阈值，互不误扫；泄漏速率（单轮约 200 目录×约 1MB）
 * 在窗口内远低于 tmpfs 容量。清理故障不阻塞 e2e——目录枚举失败=零删零抛；
 * stat 竞态失败条目跳过（宁留勿误删）；单条目 rm 失败记入 failed 不阻塞
 * 其余条目（配额保护必须对单个卡死目录免疫——与 pruneRunDirs「rm 失败上抛」
 * 契约的差异及缘由见此）。victim 处理序=名升序（确定性红线——无随机序）。
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** 过期阈值：24h（依据见件头注） */
export const SWEEP_STALE_MS = 86_400_000

/** 回收对象前缀：e2e userData mkdtemp 命名约定 */
export const SWEEP_PREFIX = 'synapse-'

export interface SweepResult {
  /** 已删除目录名（名升序） */
  swept: string[]
  /** 删除失败目录名（名升序；失败原因=权限占用等，留待人工或后续轮次） */
  failed: string[]
}

/** root 下 synapse- 前缀且 mtime 早于 now-staleMs 的目录递归删除；
 *  返回双列清单（无生产打印点——调用方自行消费，当前唯一调用方=合约单测） */
export async function sweepStaleUserData(
  root: string,
  staleMs: number = SWEEP_STALE_MS,
  now: number = Date.now()
): Promise<SweepResult> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return { swept: [], failed: [] } // 根不存在等=零删零抛
  }
  const victims: Array<{ name: string; mtimeMs: number }> = []
  for (const e of entries) {
    if (!e.isDirectory() || !e.name.startsWith(SWEEP_PREFIX)) continue
    try {
      const s = await stat(join(root, e.name))
      if (s.mtimeMs < now - staleMs) victims.push({ name: e.name, mtimeMs: s.mtimeMs })
    } catch {
      // stat 失败（竞态删除等）=跳过该条目（不删——宁留勿误删）
    }
  }
  // 名升序（确定性红线）
  victims.sort((a, b) => (a.name < b.name ? -1 : 1))
  const swept: string[] = []
  const failed: string[] = []
  for (const v of victims) {
    try {
      await rm(join(root, v.name), { recursive: true, force: true })
      swept.push(v.name)
    } catch {
      failed.push(v.name)
    }
  }
  return { swept, failed }
}
