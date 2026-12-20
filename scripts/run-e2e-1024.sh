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
# - 私有会话内运行一份 Openbox（ADR-0035，F-E2EFLK-01）：Xvfb 只提供显示，
#   最大化、还原由窗口管理器执行。这项工作在同目录的 run-e2e-wm.mjs 里：它确认
#   处于本轮私有会话且显示上没有窗口管理器后以系统配置启动（不接管已有窗口
#   管理器、不用 --replace、不启动桌面会话），有界等待就绪后才运行命令，命令
#   结束后复核，只停止它自己启动的子进程。本脚本把本轮私有目录、进入包装前的
#   DISPLAY、系统配置和命令按位置参数传给它，不向会话环境添加包装自己的变量。
# - 内外码契约：内层命令的真实退出码落盘，与外层（会话脚手架）状态一起报告
#   （结尾一行回执可查）；两者都成功才退出 0；内层 0 而外层失败、或内码缺失/
#   不可得必须非零退出；内层非零如实透传该码。
# - 系统工具（xvfb-run/Xvfb/dbus-run-session/xauth/openbox/xprop/node）按 PATH
#   解析固定名并以固定参数调用（xvfb-run -a -s '-screen 0 1024x768x24'）；缺失、
#   内层脚本或系统配置 /etc/xdg/openbox/rc.xml 不可读＝环境阻断，非零退出并写明
#   缺什么。私有目录创建失败（低盘等）同为环境阻断。
# - 取消：本脚本收到 TERM/INT/HUP/QUIT 时只在本轮私有目录里写取消标志，由内层
#   停下命令和窗口管理器；这里不结束任何进程，会话真正退出前不删私有目录。会话
#   是后台作业，xvfb-run 及其子进程因此忽略 SIGINT/SIGQUIT，由本脚本统一接收。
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
readonly WM_CONFIG='/etc/xdg/openbox/rc.xml'
# 内层脚本与本脚本同目录，按本脚本的位置定位（历史入口用绝对路径调用本脚本）。
readonly WM_RUNNER="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/run-e2e-wm.mjs"
# 包装层自身状态的固定退出码（内层退出码按契约透传，不占用下列码值）：
#   64=未提供命令体；91=系统工具、内层脚本或其配置缺失（环境阻断）；92=私有目录
#   创建失败（环境阻断，低盘同此口径）；93=私有会话内窗口管理器不符、未就绪、
#   已退出或已取消（内层会话状态：命令未运行时内码缺失，外层按 94 报告；命令
#   退出 0 时 93 即外层退出码）；94=内层退出码缺失/不可得（按失败处理）。

if [ "$#" -eq 0 ]; then
  echo "[$PROG] 用法: bash scripts/run-e2e-1024.sh <命令> [参数...]（例: npm run test:e2e）" >&2
  exit 64
fi

# 系统工具检查（PATH 解析固定名）。缺失=环境阻断，不回落宿主桌面。
missing=''
for tool in xvfb-run Xvfb dbus-run-session xauth openbox xprop node; do
  command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
  echo "[$PROG] 环境阻断: 缺少系统工具:$missing（需要 xvfb-run/Xvfb/dbus-run-session/xauth/openbox/xprop/node；不回落宿主桌面）" >&2
  exit 91
fi
if [ ! -f "$WM_RUNNER" ]; then
  echo "[$PROG] 环境阻断: 缺少内层脚本 $WM_RUNNER；不回落宿主桌面" >&2
  exit 91
fi
# 窗口管理器的系统配置：只读固定路径（openbox 包提供），不读用户配置。
if [ ! -f "$WM_CONFIG" ] || [ ! -r "$WM_CONFIG" ]; then
  echo "[$PROG] 环境阻断: 缺少可读的 Openbox 系统配置 $WM_CONFIG（openbox 包；不回落宿主桌面）" >&2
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
# 取消标志：内层脚本按同名轮询（见 run-e2e-wm.mjs 头注）。
cancel_file="$work_root/cancel"

cleanup() {
  rm -rf "$work_root" 2>/dev/null || echo "[$PROG] 警告: 私有目录清理失败（留置待人工处置）: $work_root" >&2
}
trap cleanup EXIT

# 头注「取消」：收到终止信号只写取消标志，不结束任何进程；会话真正退出后由
# EXIT 陷阱清理目录。
interrupted=0
cancel_signal=''
on_signal() {
  interrupted=1
  cancel_signal="$1"
  echo "[$PROG] 已收到终止信号：已写取消标志，等本轮会话退出" >&2
  : > "$cancel_file" 2>/dev/null
}
for sig in TERM INT HUP QUIT; do trap "on_signal $sig" "$sig"; done

# [F-G0RECLAIM-01] 仅本机应用轮创建父层上下文，历史格已由调用者创建。
# 不将打开的收尾管道交给命令。没有本次新签发的关联仍只能留置。
round_helper="${WM_RUNNER%/*}/g0-round.mjs"
round_pid=''
round_writer=''
history_report=0
if [[ $OSTYPE == linux* && ! -v CI && ! -v SYNAPSE_CI_E2E_EVIDENCE_STAGING ]]; then
  if [[ $1 == npm && ${2-} == run && ${3-} == test:e2e ]]; then
    unset SYNAPSE_E2E_CALL_ID
    run_app=1
    for arg in "$@"; do
      case "$arg" in --list|--help|-h|--version) run_app=0 ;; esac
    done
    if [[ $run_app == 1 ]]; then
      coproc ROUND { exec node "$round_helper" app "$@"; }
      round_pid=$ROUND_PID
      round_writer=${ROUND[1]}
      if IFS= read -r call_id <&"${ROUND[0]}" && [[ -n $call_id ]]; then
        export SYNAPSE_E2E_CALL_ID="$call_id"
      else
        echo "[$PROG] 单轮留证未就绪，不改变原测试命令" >&2
        exec {round_writer}>&-
        round_writer=''
      fi
    fi
  elif [[ -n ${SYNAPSE_E2E_CALL_ID-} && -n ${SYNAPSE_HISTORY_E2E_CELL-} && -n ${SYNAPSE_HISTORY_E2E_RUN_ID-} && ${2-} == */playwright/cli.js && ${3-} == test ]]; then
    history_report=1
  else
    unset SYNAPSE_E2E_CALL_ID
  fi
else
  unset SYNAPSE_E2E_CALL_ID
fi

# 不继承宿主显示与总线（xvfb-run/dbus-run-session 各自新建并给子进程注入新值）。
# 宿主会话可能是 Wayland（2026-12-04 实测 XDG_SESSION_TYPE=wayland）：必须连同
# XDG_SESSION_TYPE/EGL_PLATFORM 一并切断，否则 Chromium 的 ozone auto 会按宿主
# 会话类型选 wayland，在无私有 Wayland 显示的本会话里直接退出（首窗红，
# DEVELOPMENT §5 手动裸启示例同为 -u WAYLAND_DISPLAY + XDG_SESSION_TYPE=x11）。
# 进入包装前的宿主显示号只传给内层比对，不传入会话环境。
host_display="${DISPLAY-}"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS DBUS_STARTER_ADDRESS DBUS_STARTER_BUS_TYPE EGL_PLATFORM
export XDG_SESSION_TYPE=x11

# 私有会话（头注「私有会话内运行一份 Openbox」「内外码契约」）：内层脚本按位置
# 参数收到本轮私有目录、进入包装前的 DISPLAY、Openbox 系统配置，其后是原样执行
# 的命令与参数。会话在后台启动并保留标准输入，这样 wait 才能被上面的信号打断。
# 未开作业控制时 bash 让后台作业忽略 SIGINT/SIGQUIT；这里不去改动它：xvfb-run 是
# 非交互 sh，SIGINT 为默认处置时它会等前台子进程结束后以 130 退出、不执行自己的
# 清理而留下 Xvfb，保持忽略则它会等到会话结束再清理。这两个信号由本脚本的陷阱
# 统一接收；SIGTERM、SIGHUP 的处置不变。
env XDG_CONFIG_HOME="$work_root/xdg" \
    XDG_RUNTIME_DIR="$work_root/xdg-runtime" \
    TMPDIR="$work_root/tmp" TEMP="$work_root/tmp" TMP="$work_root/tmp" \
  xvfb-run -a -s '-screen 0 1024x768x24' \
  dbus-run-session -- \
  node "$WM_RUNNER" "$work_root" "$host_display" "$WM_CONFIG" "$@" <&0 &
session_pid=$!

# wait 被信号打断时返回大于 128 而会话还在运行。只要这次 wait 期间收到过信号，
# 就继续等同一个会话进程；最后一次没有被信号打断的 wait 给出的才是会话真正的
# 退出状态，拿到之后 EXIT 陷阱才清理目录。
outer_status=0
while :; do
  interrupted=0
  wait "$session_pid"; outer_status=$?
  [ "$interrupted" -eq 1 ] || break
done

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
  result=94
elif [ "$inner_code" -ne 0 ]; then
  echo "[$PROG] 内层退出码=$inner_code 外层会话状态=$outer_status" >&2
  result=$inner_code
elif [ "$outer_status" -ne 0 ]; then
  echo "[$PROG] 失败: 内层退出码=0 但外层会话状态=$outer_status（会话脚手架未成功）" >&2
  result=$outer_status
else
  echo "[$PROG] 成功: 内层退出码=0 外层会话状态=0"
  result=0
fi

# 先固定原码。信号只用实际观察，不将 137 反推成 SIGKILL。
cancelled=0
[[ -e $cancel_file || -n $cancel_signal ]] && cancelled=1
inner_signal=''
if [[ -f $work_root/inner-signal ]]; then
  IFS= read -r inner_signal < "$work_root/inner-signal" || inner_signal=''
fi
facts=("$inner_code" "$outer_status" "$result" "$cancelled" "$inner_signal" "$cancel_signal")
if [[ $history_report == 1 ]]; then
  node "$round_helper" display "${facts[@]}" || echo "[$PROG] 历史格显示回执失败" >&2
elif [[ -n $round_pid ]]; then
  if [[ -n $round_writer ]]; then
    # coproc 的描述符不传子 shell。此时会话已经结束，留证端早退也不能改原码。
    trap '' PIPE
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "${facts[@]}" >&"$round_writer" || echo "[$PROG] 留证管道已关闭" >&2
    exec {round_writer}>&-
  fi
  while :; do
    interrupted=0
    wait "$round_pid"; finish_status=$?
    [[ $interrupted == 1 ]] || break
  done
  [[ $finish_status == 0 ]] || echo "[$PROG] 父层留证异常，保留原测试结果" >&2
fi
exit "$result"
