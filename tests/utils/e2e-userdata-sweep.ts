/**
 * e2e userData 过期清扫纯逻辑（薄壳接线=tests/e2e/global-setup.ts；单测=
 * tests/unit/e2e-userdata-sweep.test.ts）。
 *
 * 约束来源：B5 批快照 openItem⑥（2026-11-26 用户裁决挂账——「freshDir 不回收的
 * 基建缺陷=下次触碰 tests/e2e/e2e-env.ts 时顺手修」）；2026-11-30 W4 收尾全量
 * e2e 环境事故定性（/tmp synapse-* 泄漏 1238 目录把 7.6G tmpfs 顶到 80%→
 * Chromium 字体服务 EDQUOT FATAL→渲染进程全灭→202/209，史料=flake 台账
 * 2026-11-30 条）。
 *
 * 为什么清扫点在下一轮 e2e 启动前而非夹具收尾：泄漏路径=启动挂起缓解的
 * SIGKILL（launch userData 为一次性测试目录、无优雅保存诉求）与任何未达
 * 清理段的用例失败——进程被杀或用例中止后夹具清理不可达；唯一可靠时机=
 * 下一轮 e2e 开始时回收上轮遗留。53 个 spec 各自 mkdtemp（/tmp synapse-*）
 * 且正常路径零回收，本件单点回收，不改各 spec。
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
 *  返回双列清单（global-setup 打印计数——LAUNCH-HANG-RETRY 同型可 grep 标记） */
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
