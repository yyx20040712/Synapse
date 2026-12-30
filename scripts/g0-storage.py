"""G0.4：从父层固定的目录描述符核实本轮清单。脚本入口只读，不接受源路径。"""
import ctypes
import errno
import hashlib
import json
import os
import stat
import sys
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from runpy import run_path

# python3 -I 不从当前目录查模块，只加载本脚本旁的停用核验。
verify_idle = run_path(str(Path(__file__).with_name('g0_idle.py')))['verify_idle']


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def mount_id(fd):
    # st_dev 不能识别同一设备上的绑定挂载。
    with open(f'/proc/self/fdinfo/{fd}', encoding='ascii') as info:
        for line in info:
            if line.startswith('mnt_id:'):
                return int(line.split()[1])
    raise ValueError('不能核实挂载')


@contextmanager
def opened(parent, name, directory, special=False):
    require(name not in ('', '.', '..') and '/' not in name, '不是单层目录项')
    flags = os.O_NOFOLLOW | (os.O_PATH if special else os.O_RDONLY | os.O_NONBLOCK)
    fd = os.open(name, flags | (os.O_DIRECTORY if directory else 0), dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def file_hash(fd):
    digest = hashlib.sha256()
    while data := os.read(fd, 256 * 1024):
        digest.update(data)
    return digest.hexdigest()


def lock_entries(plan):
    """同一 profile 重开可以清除旧链接，旧的 scoped_dir 仍逐次按签发时的对象核实。"""
    scopes, special, owners = {}, {}, {}
    for lock in plan.get('locks', []):
        profile = 'tmp/' + os.path.basename(lock['profile']['path'])
        scope = 'tmp/' + lock['scope']['name']
        require(profile in plan['profiles'] and scope not in scopes and scope not in plan['dirs'], '强退目录未登记或重复')
        scopes[scope] = lock['scope']
        special[scope + '/SingletonSocket'] = lock['socket']
        special[scope + '/SingletonCookie'] = lock['cookie']
        for key in ('SingletonLock', 'SingletonCookie', 'SingletonSocket'):
            special[profile + '/' + key] = lock['links'][key]
        owners[profile] = scope
    return scopes, special, owners


def check_special(at, leaf, st, sig):
    require(st.st_nlink == 1 and (st.st_dev, st.st_ino, str(st.st_ctime_ns)) ==
            (sig['dev'], sig['ino'], sig['ctime']), f'强退残留已替换：{leaf}')
    if 'target' in sig:
        require(stat.S_ISLNK(st.st_mode) and os.readlink(leaf, dir_fd=at) == sig['target'], f'链接原文变化：{leaf}')
        return sig['target']
    require(stat.S_ISSOCK(st.st_mode), '强退监听对象类型不符')
    return None


def scan(parent, name, plan):
    """核签名目录、已保全原件、登记 profile 的常规内容，以及强退前实际绑定的特殊对象。"""
    base = os.fstat(parent)
    require(base.st_uid == os.getuid() and stat.S_IMODE(base.st_mode) == 0o700, '父目录权限或属主不符')
    mount = mount_id(parent)
    dirs, files = plan['dirs'], plan['receipts']
    # 独立用例目录只允许常规内容；只有 profile 可通过强退前取证绑定锁。
    private_dirs = set(plan['profiles']).union(plan.get('scratch', ()))
    scopes, special, owners = lock_entries(plan)
    known_dirs = {**dirs, **scopes}
    rows = {}
    links = Counter()

    def visit(at, leaf, path, level, private):
        label = path or '根'
        require(level <= plan['depth'] and len(rows) <= plan['items'], f'清单深度或数量超限：{label}')
        before = os.stat(leaf, dir_fd=at, follow_symlinks=False)
        directory = stat.S_ISDIR(before.st_mode)
        expected = known_dirs if directory else files
        marked = path in special
        require(marked or directory or stat.S_ISREG(before.st_mode), f'链接或特殊对象：{label}')
        require(marked or private or path in expected, f'未登记的目录项：{label}')
        with opened(at, leaf, directory, marked) as fd:
            st = os.fstat(fd)
            require(os.path.samestat(before, st) and st.st_uid == base.st_uid, f'身份或属主变化：{label}')
            require(st.st_dev == base.st_dev and mount_id(fd) == mount, f'跨挂载：{label}')
            sig = expected.get(path)
            if sig and 'ino' in sig:
                require((st.st_dev, st.st_ino) == (sig['dev'], sig['ino']), f'目录或回执身份变化：{label}')
                require(stat.S_IMODE(st.st_mode) == (0o700 if directory else 0o600), f'权限不符：{label}')
            key = (st.st_dev, st.st_ino)
            digest = None
            if marked:
                digest = check_special(at, leaf, st, special[path])
            elif not directory:
                if not private:
                    require(st.st_nlink == 1, f'登记原件硬链接异常：{path}')
                links[key] += 1
                digest = file_hash(fd)
                if sig:
                    require(sig['sha256'] == digest, f'内容与原件不符：{path}')
            rows[path] = (key, st.st_mode, st.st_nlink, st.st_size, st.st_mtime_ns, digest)
            if directory:
                with os.scandir(fd) as children:
                    for entry in children:
                        child = f'{path}/{entry.name}' if path else entry.name
                        visit(fd, entry.name, child, level + 1, private or path in private_dirs)
            require(st.st_ctime_ns == os.fstat(fd).st_ctime_ns, f'检查中对象变化：{label}')

    visit(parent, name, '', 0, False)
    for path in dirs.keys() | files.keys():
        require(path in rows, f'登记对象缺失：{path}')
    for scope in scopes:
        if scope in rows:
            require(scope + '/SingletonCookie' in rows and scope + '/SingletonSocket' in rows, '强退临时目录不完整')
    for profile, scope in owners.items():
        present = sum(profile + '/' + key in rows for key in ('SingletonLock', 'SingletonCookie', 'SingletonSocket'))
        require(present == 0 or (present == 3 and scope in rows), '强退锁未成套或套接字已丢失')
    for path, (key, mode, nlink, *_) in rows.items():
        if stat.S_ISREG(mode):
            require(links[key] == nlink, f'树外硬链接：{path}')
    return rows


def summary(rows):
    digest = hashlib.sha256()
    for path in sorted(rows):
        digest.update(json.dumps((path, rows[path]), separators=(',', ':')).encode() + b'\n')
    return {'sha256': digest.hexdigest(), 'files': sum(row[-1] is not None for row in rows.values())}


def rename_exclusive(slots, slot, archive):
    # ADR-0037：排他性由内核保证。目标即使为空也不能覆盖，不回退到普通 rename。
    renameat2 = ctypes.CDLL(None, use_errno=True).renameat2
    renameat2.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
    renameat2.restype = ctypes.c_int
    rename_noreplace = 1
    if renameat2(slots, os.fsencode(slot), archive, b'environment', rename_noreplace) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def move_checked(slots, archive, plan, expected, *, before=None, progress=None):
    """仅供隔离夹具验证换名前后条件；停用、处置授权和证据留存不由换名原语判定。"""
    slot = plan['slot']
    target = os.fstat(archive)
    require(target.st_uid == os.getuid() and stat.S_IMODE(target.st_mode) == 0o700, '目标父目录非私有')
    if os.fstat(slots).st_dev != target.st_dev:
        raise OSError(errno.EXDEV, '不能跨盘移存')
    rows = scan(slots, slot, plan)
    require(summary(rows) == expected, '移存前清单变化')
    if before:
        before(rows)
    rename_exclusive(slots, slot, archive)
    # 从这里开始即使复核失败也保留目标，不反向换名或按原槽重试。
    if progress is not None:
        progress.update(action='moved', moved=True)
    require(slot not in os.listdir(slots), '原槽名已被占用')
    if progress is not None:
        progress['slotReleased'] = True
    os.fsync(archive)
    os.fsync(slots)
    moved = scan(archive, 'environment', plan)
    require(summary(moved) == expected, '移存后清单变化')
    return moved


def check_idle(rows, root_path, plan):
    # 归属核实、移存前和移存后均使用签发前同一次采样；无基线仍逐项严格核验。
    verify_idle({row[0] for row in rows.values()}, root_path, set(plan['pids']), set(), plan.get('baseline'))


def inspect_round(slots, plan):
    rows = scan(slots, plan['slot'], plan)
    tree = summary(rows)
    if not plan.get('pids'):
        return {'tree': tree, 'idle': False, 'reason': plan['processGap']}
    # 扫描已关闭槽内句柄。只剩槽外的父目录 fd，无需排除本进程的任何描述符。
    try:
        check_idle(rows, plan['dirs']['']['path'], plan)
    except ValueError as error:
        return {'tree': tree, 'idle': False, 'reason': str(error)}
    return {'tree': tree, 'idle': True}


if __name__ == '__main__':
    try:
        print(json.dumps(inspect_round(3, json.load(sys.stdin))))
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(str(error))
