"""G0.4：只读核验本轮槽位已停用。只接受已核对象身份，不输出 proc 中的任何路径。"""
import hashlib
import os
import stat

PROC = '/proc'


class Unproven(ValueError):
    """停用未获证明；消息只含类别、pid、描述符号和错误类别。"""


class Restricted(Unproven):
    """仅表示系统拒绝访问，不代表已经查到占用。"""


def require(ok, reason):
    if not ok:
        raise Unproven(reason)


def processes():
    try:
        return sorted(int(name) for name in os.listdir(PROC) if name.isdigit())
    except OSError as error:
        raise Unproven(f'proc 的进程表不可读（{type(error).__name__}）') from None


def inside(path, root_path):
    # 根挂载点自身是 "/"：先去掉尾斜杠再拼，否则拼成 "//" 会漏掉槽直接位于根文件系统的行
    return path == root_path or path.startswith(root_path.rstrip('/') + '/')


def unescape(field):
    # mountinfo 把路径中的空白和反斜杠写成八进制转义
    for raw, char in (('\\040', ' '), ('\\011', '\t'), ('\\012', '\n'), ('\\134', '\\')):
        field = field.replace(raw, char)
    return field


def table(name, label):
    try:
        with open(f'{PROC}/{name}', encoding='ascii', errors='replace') as source:
            return source.read().splitlines()
    except OSError as error:
        raise Unproven(f'proc 的{label}不可读（{type(error).__name__}）') from None


def text(pid, what):
    try:
        with open(f'{PROC}/{pid}/{what}', encoding='utf-8', errors='replace') as source:
            return source.read()
    except PermissionError:
        raise Restricted(f'进程 {pid} 的{what}不可读') from None


def same_user(pid):
    """按 status 的属主判定，不设名单；僵尸已释放全部资源，不持有对象。"""
    state, uids = '', []
    for line in text(pid, 'status').splitlines():
        if line.startswith('State:'):
            state = line.split()[1]
        elif line.startswith('Uid:'):
            uids = [int(value) for value in line.split()[1:]]
    require(state and len(uids) == 4, f'进程 {pid} 的状态或属主无法核对')
    return state != 'Z' and os.getuid() in uids


def descriptors(pid, objects, pinned, held):
    try:
        names = os.listdir(f'{PROC}/{pid}/fd')
    except PermissionError:
        raise Restricted(f'进程 {pid} 的fd不可读') from None
    denied = False
    for name in names:
        try:
            found = os.stat(f'{PROC}/{pid}/fd/{name}')
        except FileNotFoundError:
            continue  # 该描述符已关闭
        except PermissionError:
            denied = True
            continue  # 仍须核对其他可见句柄
        if stat.S_ISSOCK(found.st_mode):
            held.add(found.st_ino)
        require(int(name) in pinned or (found.st_dev, found.st_ino) not in objects, f'进程 {pid} 的描述符 {name} 仍持有已核对象')
    if denied:
        raise Restricted(f'进程 {pid} 的描述符不可读')


def locations(pid, objects):
    denied = []
    for what, label in (('cwd', '工作目录'), ('root', '根'), ('exe', '可执行文件')):
        try:
            found = os.stat(f'{PROC}/{pid}/{what}')
        except PermissionError:
            denied.append(what)
            continue
        require((found.st_dev, found.st_ino) not in objects, f'进程 {pid} 的{label}仍是已核对象')
    if denied:
        raise Restricted(f'进程 {pid} 的{",".join(denied)}不可读')


def mappings(pid, keys, root_path):
    for line in text(pid, 'maps').splitlines():
        fields = line.split(None, 5)
        major, minor = (int(part, 16) for part in fields[3].split(':'))
        require((major, minor, int(fields[4])) not in keys and not inside(fields[5] if len(fields) == 6 else '', root_path), f'进程 {pid} 仍映射已核对象或槽内路径')


def sockets(root_path, objects, held):
    """held 为同用户进程持有的套接字号。路径不在槽内的套接字只按文件身份核。"""
    rows = [line.split(None, 7) for line in table('net/unix', '套接字表')[1:]]
    for fields in rows:
        require(not inside(fields[7] if len(fields) == 8 else '', root_path), '槽内路径仍有 Unix 套接字')
    for fields in rows:
        if len(fields) == 8 and int(fields[6]) in held and not fields[7].startswith('@'):
            try:
                found = os.stat(fields[7])
            except FileNotFoundError:
                continue  # 已删除且不在槽内的套接字不属于本轮
            except OSError as error:
                raise Unproven(f'套接字路径无法核对（{type(error).__name__}）') from None
            require((found.st_dev, found.st_ino) not in objects, '套接字路径仍指向已核对象')


def mounts(root_path):
    """按挂载行自带的设备号与文件系统内路径核对，槽内目录被挂到别处同样可查。"""
    points = [(row, unescape(row[4])) for row in (line.split() for line in table('self/mountinfo', '挂载表'))]
    for _, point in points:
        require(not inside(point, root_path), '槽内仍有挂载点')
    row, point = max(points, key=lambda item: len(item[1]) if inside(root_path, item[1]) else -1)
    parts = (unescape(row[3]).strip('/'), root_path[len(point):].strip('/'))
    within = '/' + '/'.join(part for part in parts if part)
    for other, _ in points:
        require(other[2] != row[2] or not inside(unescape(other[3]), within), '槽内目录仍被挂载')


def process_group(pid):
    row = text(pid, 'cgroup').strip()
    require(row.startswith('0::/') and '\n' not in row and len(row) > 4, '不能确认独立执行组')
    return row[3:]


def external_identity(pid):
    """仅匹配签发前后同一外部进程和同一检查组。记录不含 cgroup 原文。"""
    try:
        group = process_group('self')
        other = process_group(pid)
        if inside(other, group) or inside(group, other):
            return None
        start = int(text(pid, 'stat').rsplit(') ', 1)[1].split()[19])
        boot = text('sys/kernel/random', 'boot_id').strip()
        if start <= 0 or not boot:
            return None
        return hashlib.sha256(f'{boot}\0{pid}\0{start}\0{group}\0{other}'.encode()).hexdigest()
    except (OSError, ValueError, IndexError):
        return None


def restricted_baseline():
    """由本轮父层在签槽前采集；只保留当时已经受限的外部身份和类别。"""
    result = {}
    for pid in processes():
        try:
            if not same_user(pid):
                continue
            denied = []
            for key, probe, args in (('fd', descriptors, (pid, set(), set(), set())),
                                     ('locations', locations, (pid, set())), ('maps', text, (pid, 'maps'))):
                try:
                    probe(*args)
                except Restricted:
                    denied.append(key)
            if denied:
                identity = external_identity(pid)
                if identity:
                    result[identity] = denied
        except (OSError, ValueError, IndexError):
            continue  # 采集失败不生成例外，轮后仍严格检查
    return result


def survey(objects, root_path, pids, pinned, baseline):
    require(pids, '未给出登记进程')
    require(os.path.realpath(root_path) == root_path, '槽根不是规范路径')
    root = os.stat(root_path)
    require((root.st_dev, root.st_ino) in objects, '槽根身份不在已核对象内')
    keys = {(os.major(dev), os.minor(dev), ino) for dev, ino in objects}
    for pid in sorted(pids):
        try:
            os.stat(f'{PROC}/{pid}')
        except FileNotFoundError:
            continue
        raise Unproven(f'登记进程 {pid} 仍在运行或无法核对')
    held: set[int] = set()
    for pid in processes():
        try:
            if not same_user(pid):
                continue
            own = pinned if pid == os.getpid() else set()
            for key, probe, args in (('fd', descriptors, (pid, objects, own, held)),
                                     ('locations', locations, (pid, objects)), ('maps', mappings, (pid, keys, root_path))):
                try:
                    probe(*args)
                except Restricted:
                    identity = external_identity(pid) if baseline else None
                    if not identity or key not in baseline.get(identity, []):
                        raise
        except FileNotFoundError:
            continue  # 检查期间进程已退出
        except OSError as error:
            raise Unproven(f'进程 {pid} 无法核对（{type(error).__name__}）') from None
    sockets(root_path, objects, held)
    mounts(root_path)


def visibility():
    """跑前只查能否访问，不接收槽路径或进程名单，不用这个结果判定停用。"""
    missing = dict(status=0, fd=0, locations=0, maps=0, tables=0)
    examined = 0

    def readable(name):
        with open(f'{PROC}/{name}', 'rb') as source:
            source.read(1)

    for pid in processes():
        try:
            if not same_user(pid):
                continue
        except (FileNotFoundError, ProcessLookupError):
            continue  # 列表采样后进程已退出
        except (OSError, ValueError, IndexError):
            missing['status'] += 1
            continue
        examined += 1
        # 与正式检查共用描述符和位置的访问方式。各项独立计数，不转发含 PID 的诊断。
        for key, probe, args in (
            ('fd', descriptors, (pid, set(), set(), set())),
            ('locations', locations, (pid, set())),
            ('maps', readable, (f'{pid}/maps',)),
        ):
            try:
                probe(*args)
            except (OSError, ValueError):
                missing[key] += 1
    for name in ('net/unix', 'self/mountinfo'):
        try:
            readable(name)
        except OSError:
            missing['tables'] += 1
    return {'examined': examined, 'unavailable': missing}


def verify_idle(objects: set[tuple[int, int]], root_path: str, pids: set[int], pinned: set[int], baseline=None) -> None:
    """objects 为已核目录全体 (st_dev, st_ino)，含根；pinned 只排除本次检查进程自己的描述符。
    结论只反映检查时刻，调用方在移动前后各核一次。"""
    try:
        survey(objects, root_path, pids, pinned, baseline)
    except Unproven:
        raise
    except (OSError, ValueError, IndexError, KeyError) as error:
        raise Unproven(f'proc 或槽根无法核对（{type(error).__name__}）') from None


if __name__ == '__main__':
    import json
    import sys

    if sys.argv[1:] not in (['--visibility'], ['--baseline']) or not sys.flags.isolated or sys.platform != 'linux':
        sys.exit(2)
    try:
        print(json.dumps(visibility() if sys.argv[1] == '--visibility' else restricted_baseline()))
    except Unproven:
        sys.exit(1)
