/**
 * [F-TESTSYS-01 T3·返工 r3 S4] 入口 G0 拒绝负控（终裁接线形态——G0 签发上移
 * 外层入口）：注入 complete-but-bogus 外层 G0 env → 入口必须在任何 spawn/交接
 * 登记/凭据签发之前非零退出（零 pw 命中、零凭据签发——无孤儿活凭据）。
 * 红证（修复前）＝runner 内 G0 裸 process.exit 先于 spendCredential：锁凭据
 * 已签发且无 spent 印记（孤儿活凭据）。win32 平台前置（非实证）。
 */
import { existsSync, mkdirSync, copyFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const REPO = join(__dirname, '..', '..')

const T1_FILES = ['tests/utils/g0-owner.ts', 'tests/utils/test-run-root.mjs', 'tests/utils/g0-budget.ts', 'tests/utils/g0-identity.ts', 'src/main/controlled-identity.ts']

/** T1 夹具：完整链（entry/runner/credential/pw 替身/out 占位/xvfb 替身）＋可选
 *  G0 依赖树子集。g0Deps='none'=冻结链离线形态；='transitive-broken'=仅拷
 *  g0-owner.ts（其依赖断——传递 ERR_MODULE_NOT_FOUND）；='full'=完整依赖树
 *  （导入活、签发按外层 env 判定）。 */
function buildEntryFixture(opts: { g0Deps?: 'none' | 'transitive-broken' | 'full' } = {}): { fx: string; home: string; repo: string } {
  const fx = mkdtempSync('/tmp/lp0-')
  mkdirSync(join(fx, 'repo', 'scripts'), { recursive: true })
  mkdirSync(join(fx, 'repo', 'tests', 'diagnostics'), { recursive: true })
  mkdirSync(join(fx, 'repo', 'tests', 'utils'), { recursive: true })
  mkdirSync(join(fx, 'repo', 'src', 'main'), { recursive: true })
  mkdirSync(join(fx, 'repo', 'node_modules', '.bin'), { recursive: true })
  mkdirSync(join(fx, 'repo', 'out', 'main'), { recursive: true })
  mkdirSync(join(fx, 'stubs'), { recursive: true })
  const home = mkdtempSync('/tmp/lp0-')
  mkdirSync(join(home, '.cache'), { recursive: true })
  copyFileSync(join(REPO, 'scripts', 'run-profile-lock-probe.mjs'), join(fx, 'repo', 'scripts', 'run-profile-lock-probe.mjs'))
  copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-runner.mjs'))
  copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-credential.ts'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-credential.ts'))
  writeFileSync(join(fx, 'repo', 'out', 'main', 'index.js'), '// 夹具产物（仅满足存在性检查）\n')
  const pwStub = [
    '#!/bin/sh',
    'd=$(dirname "$0")',
    "printf '{\"hit\":true}\n' >> \"$d/pw-stub-hits.jsonl\"",
    'exit 0'
  ].join('\n') + '\n'
  writeFileSync(join(fx, 'repo', 'node_modules', '.bin', 'playwright'), pwStub, { mode: 0o755 })
  const xvfbStub = [
    '#!/bin/sh',
    'auth=""',
    'have_a=0',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -a) have_a=1; shift ;;',
    '    -f) auth="$2"; shift; shift ;;',
    '    --) shift; break ;;',
    '    *) shift ;;',
    '  esac',
    'done',
    'if [ "$have_a" != "1" ] || [ -z "$auth" ]; then',
    '  echo "xvfb-run-stub: 缺 -a/-f 参数" >&2',
    '  exit 97',
    'fi',
    'rundir=$(dirname "$auth")',
    ': > "$auth"',
    'DISPLAY=:987',
    'DBUS_SESSION_BUS_ADDRESS="unix:path=$rundir/stub-bus"',
    'XAUTHORITY="$auth"',
    'export DISPLAY DBUS_SESSION_BUS_ADDRESS XAUTHORITY',
    'exec "$@"'
  ].join('\n') + '\n'
  writeFileSync(join(fx, 'stubs', 'xvfb-run'), xvfbStub, { mode: 0o755 })
  if (opts.g0Deps === 'transitive-broken') {
    copyFileSync(join(REPO, 'tests', 'utils', 'g0-owner.ts'), join(fx, 'repo', 'tests', 'utils', 'g0-owner.ts'))
    // 仅 g0-owner 自身——其依赖（test-run-root.mjs 等）不拷＝传递断裂
  } else if (opts.g0Deps === 'full') {
    for (const f of T1_FILES) copyFileSync(join(REPO, f), join(fx, 'repo', f))
  }
  process.env.PATH = join(fx, 'stubs') + ':' + process.env.PATH
  return { fx, home, repo: join(fx, 'repo') }
}

describe('U1 G0 拒绝判别精确性（复审 r5——登记前拒绝·mock/实物双形态）', () => {
  /** U1 负控夹具：完整链＋可选 G0 依赖树子集（'transitive-broken'=仅 g0-owner 自身）。 */
  function buildG0EntryFixture(opts: { g0Deps?: 'none' | 'transitive-broken' } = {}): { fx: string; home: string; repo: string } {
    const fx = mkdtempSync('/tmp/lp0-')
    mkdirSync(join(fx, 'repo', 'scripts'), { recursive: true })
    mkdirSync(join(fx, 'repo', 'tests', 'diagnostics'), { recursive: true })
    if (opts.g0Deps === 'transitive-broken') {
      mkdirSync(join(fx, 'repo', 'tests', 'utils'), { recursive: true })
      mkdirSync(join(fx, 'repo', 'src', 'main'), { recursive: true })
      copyFileSync(join(REPO, 'tests', 'utils', 'g0-owner.ts'), join(fx, 'repo', 'tests', 'utils', 'g0-owner.ts'))
    }
    mkdirSync(join(fx, 'repo', 'node_modules', '.bin'), { recursive: true })
    mkdirSync(join(fx, 'repo', 'out', 'main'), { recursive: true })
    mkdirSync(join(fx, 'stubs'), { recursive: true })
    const home = mkdtempSync('/tmp/lp0-')
    mkdirSync(join(home, '.cache'), { recursive: true })
    copyFileSync(join(REPO, 'scripts', 'run-profile-lock-probe.mjs'), join(fx, 'repo', 'scripts', 'run-profile-lock-probe.mjs'))
    copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-runner.mjs'))
    copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-credential.ts'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-credential.ts'))
    writeFileSync(join(fx, 'repo', 'out', 'main', 'index.js'), '// 夹具产物\n')
    const pwStub = [
      '#!/bin/sh',
      'd=$(dirname "$0")',
      "printf '{\"hit\":true}\n' >> \"$d/pw-stub-hits.jsonl\"",
      'exit 0'
    ].join('\n') + '\n'
    writeFileSync(join(fx, 'repo', 'node_modules', '.bin', 'playwright'), pwStub, { mode: 0o755 })
    const xvfbStub = [
      '#!/bin/sh',
      'auth=""',
      'have_a=0',
      'while [ $# -gt 0 ]; do',
      '  case "$1" in',
      '    -a) have_a=1; shift ;;',
      '    -f) auth="$2"; shift; shift ;;',
      '    --) shift; break ;;',
      '    *) shift ;;',
    '  esac',
    'done',
    'if [ "$have_a" != "1" ] || [ -z "$auth" ]; then',
    '  echo "xvfb-run-stub: 缺 -a/-f 参数" >&2',
    '  exit 97',
    'fi',
    'rundir=$(dirname "$auth")',
    ': > "$auth"',
    'DISPLAY=:987',
    'DBUS_SESSION_BUS_ADDRESS="unix:path=$rundir/stub-bus"',
    'XAUTHORITY="$auth"',
    'export DISPLAY DBUS_SESSION_BUS_ADDRESS XAUTHORITY',
    'exec "$@"'
    ].join('\n') + '\n'
    writeFileSync(join(fx, 'stubs', 'xvfb-run'), xvfbStub, { mode: 0o755 })
    process.env.PATH = join(fx, 'stubs') + ':' + process.env.PATH
    return { fx, home, repo: join(fx, 'repo') }
  }

  /** 断言：交接/凭据/pw 零发生（登记前硬拒）。 */
  async function expectZeroSideEffects(repo: string, home: string): Promise<void> {
    expect(existsSync(join(repo, 'node_modules', '.bin', 'pw-stub-hits.jsonl')), 'pw 替身不得命中').toBe(false)
    const cacheRoot = join(home, '.cache', 'synapse-lock-probe')
    const runs = existsSync(cacheRoot) ? (await import('node:fs')).readdirSync(cacheRoot) : []
    for (const r of runs) {
      expect(existsSync(join(cacheRoot, r, 'run-handoff.json')), `交接不得登记（${r}）`).toBe(false)
      expect(existsSync(join(cacheRoot, r, 'run-credential.json')), `凭据不得签发（${r}）`).toBe(false)
    }
  }

  it('U1-a 无 url 传递包缺失（复审 registerHooks 观测形态·mock 注入）→登记前硬拒', async () => {
    if (process.platform === 'win32') return
    const { fx, home, repo } = buildG0EntryFixture({ g0Deps: 'none' })
    try {
      const env = {
        ...process.env,
        HOME: home,
        SYNAPSE_LOCK_PROBE_G0_MOCK: 'transitive-no-url'
      }
      const rc = await new Promise<number>((res) => {
        const c = spawn(process.execPath, [join(repo, 'scripts', 'run-profile-lock-probe.mjs')], { env, cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
        c.on('exit', (code) => res(code ?? -1))
      })
      expect(rc, '无 url 传递缺失应非零硬拒（精确 URL 判别）').not.toBe(0)
      await expectZeroSideEffects(repo, home)
    } finally {
      rmSync(fx, { recursive: true, force: true })
    }
  })

  it('U1-b 实物传递断裂（g0-owner 在、test-run-root 缺）→登记前硬拒', async () => {
    if (process.platform === 'win32') return
    const { fx, home, repo } = buildG0EntryFixture({ g0Deps: 'transitive-broken' })
    try {
      // 返工 r3 U4：env 显式注入夹具 HOME（裸传 process.env 会写真实 HOME）
      const rc = await new Promise<number>((res) => {
        const c = spawn(process.execPath, [join(repo, 'scripts', 'run-profile-lock-probe.mjs')], { env: { ...process.env, HOME: home }, cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
        c.on('exit', (code) => res(code ?? -1))
      })
      expect(rc, '实物传递断裂应非零硬拒').not.toBe(0)
      await expectZeroSideEffects(repo, home)
    } finally {
      rmSync(fx, { recursive: true, force: true })
    }
  })
})

describe('T1 G0 接线失败硬拒（复审 r4——登记前拒绝）', () => {
  it('T1-a 传递依赖缺失（g0-owner 在、其依赖断）→交接登记/凭据/pw 零发生', async () => {
    if (process.platform === 'win32') return
    const { fx, home, repo } = buildEntryFixture({ g0Deps: 'transitive-broken' })
    const env = {
      ...process.env,
      HOME: home,
      SYNAPSE_G0_ROOT: join(fx, 'forged-g0'),
      SYNAPSE_G0_RUN_ID: '0123456789abcdef0123456789abcdef',
      SYNAPSE_G0_NONCE: 'fedcba9876543210fedcba9876543210',
      TMPDIR: join(fx, 'forged-g0', 'tmp'),
      TEMP: join(fx, 'forged-g0', 'tmp'),
      TMP: join(fx, 'forged-g0', 'tmp'),
      XDG_CONFIG_HOME: join(fx, 'forged-g0', 'xdg')
    }
    const rc = await new Promise<number>((res) => {
      const c = spawn(process.execPath, [join(repo, 'scripts', 'run-profile-lock-probe.mjs')], { env, cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
      let err = ''
      c.stderr?.on('data', (d: Buffer) => { err += String(d) })
      c.on('exit', (code) => res(code ?? -1))
      void err
    })
    // 传递失败必须在交接登记/内层启动/凭据签发之前硬拒
    expect(rc, '传递缺失应非零硬拒').not.toBe(0)
    expect(existsSync(join(repo, 'node_modules', '.bin', 'pw-stub-hits.jsonl')), 'pw 替身不得命中').toBe(false)
    const cacheRoot = join(home, '.cache', 'synapse-lock-probe')
    const runs = existsSync(cacheRoot) ? (await import('node:fs')).readdirSync(cacheRoot) : []
    for (const r of runs) {
      expect(existsSync(join(cacheRoot, r, 'run-handoff.json')), `交接不得登记（${r}）`).toBe(false)
      expect(existsSync(join(cacheRoot, r, 'run-credential.json')), `凭据不得签发（${r}）`).toBe(false)
    }
  })

  it('T1-b 显式拒绝（G0 入口活、伪造 complete env）→交接登记/凭据/pw 零发生', async () => {
    if (process.platform === 'win32') return
    const { fx, home, repo } = buildEntryFixture({ g0Deps: 'full' })
    const env = {
      ...process.env,
      HOME: home,
      SYNAPSE_G0_ROOT: join(fx, 'forged-g0'),
      SYNAPSE_G0_RUN_ID: '0123456789abcdef0123456789abcdef',
      SYNAPSE_G0_NONCE: 'fedcba9876543210fedcba9876543210',
      TMPDIR: join(fx, 'forged-g0', 'tmp'),
      TEMP: join(fx, 'forged-g0', 'tmp'),
      TMP: join(fx, 'forged-g0', 'tmp'),
      XDG_CONFIG_HOME: join(fx, 'forged-g0', 'xdg')
    }
    const rc = await new Promise<number>((res) => {
      const c = spawn(process.execPath, [join(repo, 'scripts', 'run-profile-lock-probe.mjs')], { env, cwd: repo, stdio: ['ignore', 'ignore', 'pipe'] })
      let err = ''
      c.stderr?.on('data', (d: Buffer) => { err += String(d) })
      c.on('exit', (code) => res(code ?? -1))
      void err
    })
    expect(rc, '显式拒绝应非零硬拒').not.toBe(0)
    expect(existsSync(join(repo, 'node_modules', '.bin', 'pw-stub-hits.jsonl')), 'pw 替身不得命中').toBe(false)
    const cacheRoot = join(home, '.cache', 'synapse-lock-probe')
    const runs = existsSync(cacheRoot) ? (await import('node:fs')).readdirSync(cacheRoot) : []
    for (const r of runs) {
      expect(existsSync(join(cacheRoot, r, 'run-handoff.json')), `交接不得登记（${r}）`).toBe(false)
      expect(existsSync(join(cacheRoot, r, 'run-credential.json')), `凭据不得签发（${r}）`).toBe(false)
    }
  })
})

describe('S4 入口 G0 拒绝负控（终裁接线形态）', () => {
  it('注入免疫＋凭据 lifecycle 收口：外层注入 G0 env 被白名单剥离（offline 链零变化）＋凭据签发后 spent 收口在档', async () => {
    if (process.platform === 'win32') return
    const fx = mkdtempSync(join(tmpdir(), 'lp-entry-g0-'))
    try {
      mkdirSync(join(fx, 'repo', 'scripts'), { recursive: true })
      mkdirSync(join(fx, 'repo', 'tests', 'diagnostics'), { recursive: true })
      mkdirSync(join(fx, 'repo', 'node_modules', '.bin'), { recursive: true })
      mkdirSync(join(fx, 'repo', 'out', 'main'), { recursive: true })
      copyFileSync(join(REPO, 'scripts', 'run-profile-lock-probe.mjs'), join(fx, 'repo', 'scripts', 'run-profile-lock-probe.mjs'))
      copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-runner.mjs'))
      copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-credential.ts'), join(fx, 'repo', 'tests', 'diagnostics', 'profile-lock-credential.ts'))
      writeFileSync(join(fx, 'repo', 'out', 'main', 'index.js'), '// 夹具产物（仅满足存在性检查）\n')
      // pw 替身：命中即留痕（本负控断言零命中）
      const pwStub = [
        '#!/bin/sh',
        'd=$(dirname "$0")',
        "printf '{\"hit\":true}\n' >> \"$d/pw-stub-hits.jsonl\"",
        'exit 0'
      ].join('\n') + '\n'
      writeFileSync(join(fx, 'repo', 'node_modules', '.bin', 'playwright'), pwStub, { mode: 0o755 })
      // xvfb-run 替身（同构冻结链测试）：创建 auth＋注入 DISPLAY/DBus env＋exec
      const xvfbStub = [
        '#!/bin/sh',
        'auth=""',
        'have_a=0',
        'while [ $# -gt 0 ]; do',
        '  case "$1" in',
        '    -a) have_a=1; shift ;;',
        '    -f) auth="$2"; shift; shift ;;',
        '    --) shift; break ;;',
        '    *) shift ;;',
        '  esac',
        'done',
        'if [ "$have_a" != "1" ] || [ -z "$auth" ]; then',
        '  echo "xvfb-run-stub: 缺 -a/-f 参数" >&2',
        '  exit 97',
        'fi',
        'rundir=$(dirname "$auth")',
        ': > "$auth"',
        'DISPLAY=:987',
        'DBUS_SESSION_BUS_ADDRESS="unix:path=$rundir/stub-bus"',
        'XAUTHORITY="$auth"',
        'export DISPLAY DBUS_SESSION_BUS_ADDRESS XAUTHORITY',
        'exec "$@"'
      ].join('\n') + '\n'
      mkdirSync(join(fx, 'stubs'), { recursive: true })
      writeFileSync(join(fx, 'stubs', 'xvfb-run'), xvfbStub, { mode: 0o755 })
      process.env.PATH = join(fx, 'stubs') + ':' + process.env.PATH
      // 短 HOME 基准（sun_path 预算 67B：入口 runDir/tmp 全链 ≤67——深 tmpdir
      // 会在入口短路径门非零退出，负控触不到 G0 拒绝路径）
      const home = mkdtempSync('/tmp/lp0-')
      mkdirSync(join(home, '.cache'), { recursive: true })
      // complete-but-bogus G0 外层 env（重入形态：根为伪造路径→foreign-credential 硬拒）
      const env = {
        ...process.env,
        HOME: home,
        PATH: process.env.PATH,
        SYNAPSE_G0_ROOT: join(fx, 'forged-g0'),
        SYNAPSE_G0_RUN_ID: '0123456789abcdef0123456789abcdef',
        SYNAPSE_G0_NONCE: 'fedcba9876543210fedcba9876543210',
        TMPDIR: join(fx, 'forged-g0', 'tmp'),
        TEMP: join(fx, 'forged-g0', 'tmp'),
        TMP: join(fx, 'forged-g0', 'tmp'),
        XDG_CONFIG_HOME: join(fx, 'forged-g0', 'xdg')
      }
      const rc = await new Promise<number>((res) => {
        const c = spawn(process.execPath, [join(fx, 'repo', 'scripts', 'run-profile-lock-probe.mjs')], { env, cwd: join(fx, 'repo'), stdio: ['ignore', 'ignore', 'pipe'] })
        let err = ''
        c.stderr?.on('data', (d: Buffer) => { err += String(d) })
        c.on('exit', (code) => res(code ?? -1))
        void err
      })
      // 注入免疫（S1 终裁形态）：外层注入 G0 env 被入口白名单剥离（隔离夹具无
      // tests/utils→G0 接线跳过→offline 链照常运行）——链完成、pw 替身命中
      expect(rc, 'offline 链应零退出（注入不改变链）').toBe(0)
      expect(existsSync(join(fx, 'repo', 'node_modules', '.bin', 'pw-stub-hits.jsonl')), 'pw 替身被命中（offline 链运行）').toBe(true)
      // S4 核心不变量：凭据 lifecycle 完整收口——spent 印记在档、活凭据已失效
      //（修复前 runner 内 G0 裸 exit 曾使凭据无 spent 印记孤儿在档）
      const cacheRoot = join(home, '.cache', 'synapse-lock-probe')
      const runs = existsSync(cacheRoot) ? (await import('node:fs')).readdirSync(cacheRoot) : []
      expect(runs.length, '本轮凭据目录存在').toBeGreaterThan(0)
      for (const r of runs) {
        expect(existsSync(join(cacheRoot, r, 'run-credential.json')), `活凭据必须已失效（${r}）`).toBe(false)
        expect(existsSync(join(cacheRoot, r, 'run-credential.spent.json')), `spent 收口印记在档（${r}）`).toBe(true)
      }
    } finally {
      ;(await import('node:fs')).rmSync(fx, { recursive: true, force: true })
    }
  })
})
