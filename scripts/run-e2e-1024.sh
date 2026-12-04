#!/usr/bin/env bash
# scripts/run-e2e-1024.sh —— Linux e2e 后台私有会话唯一包装入口。
#
# 用法：bash scripts/run-e2e-1024.sh <命令> [参数...]
#   日常：bash scripts/run-e2e-1024.sh npm run test:e2e
# 命令体以 "$@" 原样透传（不重排、不吃参数）；包装在本轮私有显示会话内等待
# 内层命令结束，全程不占用户桌面（无可见窗口）。
#
# 约束来源：plan-v4 §3「① 开发入口和 Linux 后台会话」。
# - 每次运行新建 1024×768 Xvfb 私有显示＋独立 D-Bus 会话＋短私有 XDG/TMP；
#   先 unset 宿主 DISPLAY/Wayland/会话总线，不继承用户桌面；任何失败路径都
#   不回落宿主桌面（无回退分支）。
# - 内外码契约：内层命令的真实退出码落盘，与外层（会话脚手架）状态一起报告
#   （结尾一行回执可查）；两者都成功才退出 0；内层 0 而外层失败、或内码缺失/
#   不可得必须非零退出；内层非零如实透传该码。
# - 系统工具（xvfb-run/Xvfb/dbus-run-session/xauth）按 PATH 解析固定名并以固
#   定参数调用（-a -s '-screen 0 1024x768x24'）；缺失=环境阻断，非零退出并写
#   明缺什么。私有目录创建失败（低盘等）同为环境阻断。
# - npm run verify / Vitest 不套本壳：verify 的 Vitest 含 T1 round-chain 专项，
#   其私有根路径受 67 字节 UTF-8 预算约束（tests/utils/test-run-root.mjs
#   POSIX_TMP_BYTES_MAX=67，sun_path 上界），外层再加一层 TMP 重定向会撞预算；
#   Windows 不执行 Bash/Xvfb；锁探针 scripts/run-profile-lock-probe.mjs 仍走其
#   专用入口；T4 历史入口将来在 Linux 内部复用本包装，不另造会话管理器。
# - 本脚本不在 package.json 挂 script、不进任何编排，仅按需被显式调用；只对
#   本入口公布上述承诺，任意手写的裸 Playwright 命令不在承诺范围。
# - 包装被 SIGKILL 等强杀时可能留置 /tmp/run-e2e-1024.*/（目录名可识别归属）；
#   按 INV-199 无默认跨轮清扫，留置目录由创建者按名人工核对后处置。
set -u

readonly PROG='run-e2e-1024'
# 包装层自身状态的固定退出码（内层退出码按契约透传，不占用下列码值）：
#   64=未提供命令体；91=系统工具缺失（环境阻断）；92=私有目录创建失败（环境
#   阻断，低盘同此口径）；94=内层退出码缺失/不可得（按失败处理）。

if [ "$#" -eq 0 ]; then
  echo "[$PROG] 用法: bash scripts/run-e2e-1024.sh <命令> [参数...]（例: npm run test:e2e）" >&2
  exit 64
fi

# 系统工具检查（PATH 解析固定名）。缺失=环境阻断，不回落宿主桌面。
missing=''
for tool in xvfb-run Xvfb dbus-run-session xauth; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  echo "[$PROG] 环境阻断: 缺少系统工具:$missing（需要 xvfb-run/Xvfb/dbus-run-session/xauth；不回落宿主桌面）" >&2
  exit 91
fi

# 短私有目录：固定 /tmp 前缀（与 G0 低盘门 statfs 的固定 /tmp 检查同盘同口径）。
work_root="$(mktemp -d /tmp/${PROG}.XXXXXXXXXX)" || {
  echo "[$PROG] 环境阻断: 私有目录创建失败（/tmp 不可写或磁盘不足），不回落宿主桌面" >&2
  exit 92
}
mkdir -m 700 -p "$work_root/xdg" "$work_root/xdg-runtime" "$work_root/tmp" || {
  echo "[$PROG] 环境阻断: 私有子目录创建失败（磁盘不足?）: $work_root" >&2
  rm -rf "$work_root"
  exit 92
}
inner_code_file="$work_root/inner-code"

cleanup() {
  rm -rf "$work_root" 2>/dev/null || echo "[$PROG] 警告: 私有目录清理失败（留置待人工处置）: $work_root" >&2
}
trap cleanup EXIT

# 不继承宿主显示与总线（xvfb-run/dbus-run-session 各自新建并给子进程注入新值）。
# 宿主会话可能是 Wayland（2026-12-04 实测 XDG_SESSION_TYPE=wayland）：必须连同
# XDG_SESSION_TYPE/EGL_PLATFORM 一并切断，否则 Chromium 的 ozone auto 会按宿主
# 会话类型选 wayland，在无私有 Wayland 显示的本会话里直接退出（首窗红，
# DEVELOPMENT §5 手动裸启示例同为 -u WAYLAND_DISPLAY + XDG_SESSION_TYPE=x11）。
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS DBUS_STARTER_ADDRESS DBUS_STARTER_BUS_TYPE EGL_PLATFORM
export XDG_SESSION_TYPE=x11

# 私有会话内层：原样执行 "$@"，把真实退出码写盘后按原码退出（内外码契约）。
outer_status=0
env XDG_CONFIG_HOME="$work_root/xdg" \
    XDG_RUNTIME_DIR="$work_root/xdg-runtime" \
    TMPDIR="$work_root/tmp" TEMP="$work_root/tmp" TMP="$work_root/tmp" \
  xvfb-run -a -s '-screen 0 1024x768x24' \
  dbus-run-session -- \
  bash -c '
    code_file=$1; shift
    "$@"
    code=$?
    printf "%s\n" "$code" > "$code_file"
    exit "$code"
  ' run-e2e-1024-inner "$inner_code_file" "$@" || outer_status=$?

# 内码读取与校验：缺失/非纯数字/越界一律按「内码缺失」处理（不猜码、不伪造）。
inner_code=''
if [ -f "$inner_code_file" ]; then
  IFS= read -r inner_code < "$inner_code_file" || inner_code=''
fi
case "$inner_code" in
  ''|*[!0-9]*) inner_code='' ;;
  *) [ "$inner_code" -le 255 ] || inner_code='' ;;
esac

if [ -z "$inner_code" ]; then
  echo "[$PROG] 失败: 内层退出码缺失/不可得（外层会话状态=$outer_status）；环境阻断或会话中断，不回落宿主桌面" >&2
  exit 94
fi
if [ "$inner_code" -ne 0 ]; then
  echo "[$PROG] 内层退出码=$inner_code 外层会话状态=$outer_status" >&2
  exit "$inner_code"
fi
if [ "$outer_status" -ne 0 ]; then
  echo "[$PROG] 失败: 内层退出码=0 但外层会话状态=$outer_status（会话脚手架未成功）" >&2
  exit "$outer_status"
fi
echo "[$PROG] 成功: 内层退出码=0 外层会话状态=0"
exit 0
