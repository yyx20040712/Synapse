"""[F-G0RECLAIM-01] 仅从本轮父层的私有管道和固定目录描述符接收移存请求，不接收路径参数。"""
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
from runpy import run_path
import stat

storage = run_path(str(Path(__file__).with_name('g0-storage.py')))
opened, require = storage['opened'], storage['require']
move_checked = storage['move_checked']


def identity(st):
    return {'dev': st.st_dev, 'ino': st.st_ino}


def document(parent, name, digest=None):
    with opened(parent, name, False) as fd:
        st = os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and st.st_nlink == 1 and
                stat.S_IMODE(st.st_mode) == 0o600 and st.st_size <= 64 * 1024 * 1024, f'非私有证据：{name}')
        with os.fdopen(fd, 'rb', closefd=False) as source:
            data = source.read()
        if digest is not None:
            require(hashlib.sha256(data).hexdigest() == digest, f'证据摘要变化：{name}')
        return json.loads(data)


def write_record(archive, name, value):
    data = (json.dumps(value, ensure_ascii=False) + '\n').encode()
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=archive)
    with os.fdopen(fd, 'wb') as out:
        out.write(data)
        out.flush()
        os.fsync(fd)
    os.fsync(archive)
    document(archive, name, hashlib.sha256(data).hexdigest())


def evidence(archive, plan, decision_hash):
    binding = plan['binding']
    require(identity(os.fstat(archive)) == binding['archiveId'], '档案目录变化')
    with opened(archive, 'evidence', True) as fd:
        require(identity(os.fstat(fd)) == binding['evidenceId'], '证据根变化')
        manifest = document(fd, 'manifest.json', binding['manifest'])
        decision = document(fd, 'decision.json', decision_hash)
        request = document(fd, 'request.json')
        issued = document(fd, 'issued.json')
        require(request['callId'] == issued['callId'] == manifest['callId'] == binding['callId'] and
                request['sideSlots'] == binding['sideSlots'] and issued['slot'] == plan['slot'] and
                issued['grant']['runId'] == binding['runId'] and issued['t2']['runId'] == binding['ledgerId'], '签发或调用号不符')
        require(plan.get('pids') and document(fd, 'checks.json').get('pids') == plan['pids'], '缺本轮进程表')
    check = decision['check']
    require(check['bound'] and check['idle'] and check['persisted'] and check['interrupted'] is False, '本轮不具备移存条件')
    # 业务失败仍保留非零原码和首败。只有审计不完整时才保留整套临时环境。
    action = 'reclaim' if check['complete'] is True else 'quarantine'
    require(decision['action'] == 'retain' and decision['recommendation'] == action, '建议与本轮证据不符')
    return decision['storage']['tree'], action, manifest


def verify_copies(archive, plan, manifest, decision_hash):
    # 复用不跟随链接的清单核对；证据根只有按轮记录和已保全原件，不向其中追加处置进度。
    binding = plan['binding']
    dirs = {'': binding['evidenceId']}
    files = {'manifest.json': {'sha256': binding['manifest']}, 'decision.json': {'sha256': decision_hash}}
    for item in manifest['files']:
        path = item['path']
        files[path] = item
        for parent in Path(path).parents:
            if str(parent) != '.':
                dirs[str(parent)] = None
    storage['scan'](archive, 'evidence', {'dirs': dirs, 'receipts': files, 'profiles': [],
                                         'depth': plan['depth'], 'items': plan['items']})


def verify_surroundings(slots, plan, moved):
    binding = plan['binding']
    require(identity(os.fstat(slots)) == binding['slotsId'], '槽位父目录变化')
    expected = dict(binding['sideSlots'])
    if not moved:
        root = plan['dirs']['']
        expected[plan['slot']] = {'dev': root['dev'], 'ino': root['ino']}
    require(set(os.listdir(slots)) == set(expected), '槽名集合变化')
    for name, wanted in expected.items():
        with opened(slots, name, True) as fd:
            require(identity(os.fstat(fd)) == wanted, '原槽或旁槽身份变化')


def remove_file(parent, name):
    os.unlink(name, dir_fd=parent)


def reclaim(archive, rows, progress):
    """仅回收已核 tmp 与 xdg。回执和 attempts 原件仍在 environment，故障时不补删。"""
    mount = storage['mount_id'](archive)
    unlinked = Counter()

    def remove(parent, name, path):
        require(path in rows, '清单外对象')
        key, mode, nlink, size, modified, digest = rows[path]
        directory = stat.S_ISDIR(mode)
        special = not directory and not stat.S_ISREG(mode)
        with opened(parent, name, directory, special) as fd:
            st = os.fstat(fd)
            require((st.st_dev, st.st_ino) == key and st.st_mode == mode and st.st_uid == os.getuid() and
                    storage['mount_id'](fd) == mount, '移除前对象身份变化')
            if directory:
                for child in sorted(os.listdir(fd)):
                    remove(fd, child, f'{path}/{child}')
                os.fsync(fd)
            else:
                require(st.st_nlink == nlink - unlinked[key] and st.st_size == size and st.st_mtime_ns == modified,
                        '移除前文件或链接变化')
                if stat.S_ISREG(mode):
                    require(storage['file_hash'](fd) == digest, '移除前内容变化')
                elif stat.S_ISLNK(mode):
                    require(os.readlink(name, dir_fd=parent) == digest, '移除前链接变化')
        require(os.path.samestat(st, os.stat(name, dir_fd=parent, follow_symlinks=False)), '移除前目录项变化')
        if directory:
            os.rmdir(name, dir_fd=parent)
        else:
            remove_file(parent, name)
            unlinked[key] += 1
            if st.st_nlink == 1:
                progress['bytesUnlinked'] += st.st_blocks * 512
        progress['removed'] += 1
        progress['action'] = 'partial'

    with opened(archive, 'environment', True) as root:
        st = os.fstat(root)
        require((st.st_dev, st.st_ino) == rows[''][0], '移除前整槽已替换')
        for name in ('tmp', 'xdg'):
            remove(root, name, name)
        os.fsync(root)
        require(set(os.listdir(root)) == {'grant.json', 'retained.json', 'attempts'}, '保留原件集合变化')


def available(fd):
    st = os.fstatvfs(fd)
    return st.f_bavail * st.f_frsize


def dispose_round(slots, archive, plan, decision_hash):
    """只接受已绑定的两个父目录描述符与本次内存交接。跨过换名点后只报告实况。"""
    progress = {'action': 'retain', 'moved': False, 'slotReleased': False, 'removed': 0,
                'bytesUnlinked': 0, 'freeDelta': None, 'error': None}
    claimed = False
    try:
        tree, action, manifest = evidence(archive, plan, decision_hash)
        binding = plan['binding']
        intent = {'callId': binding['callId'], 'runId': binding['runId'], 'ledgerId': binding['ledgerId'],
                  'tree': tree, 'decision': decision_hash, 'requested': action}
        write_record(archive, 'intent.json', intent)
        claimed = True

        def verify(rows):
            moved = progress['moved']
            verify_surroundings(slots, plan, moved)
            verify_copies(archive, plan, manifest, decision_hash)
            parent, name = (archive, 'environment') if moved else (slots, plan['slot'])
            root = os.path.join(os.readlink(f'/proc/self/fd/{parent}'), name)
            storage['check_idle'](rows, root, plan)

        rows = move_checked(slots, archive, plan, tree, before=verify, progress=progress)
        verify(rows)
        # 复读证据和遍历进程期间目标仍可能变化。先整体比对再删第一项，不能删到变化处才发现。
        require(storage['scan'](archive, 'environment', plan) == rows, '移存复核期间目标变化')
        write_record(archive, 'verified.json', intent)
        if action == 'reclaim':
            start = available(archive)
            try:
                reclaim(archive, rows, progress)
            finally:
                # 文件块解除引用和全盘可用空间变化是两个实测值；仅换名不报磁盘回收。
                progress['freeDelta'] = available(archive) - start
        progress['action'] = action
    except (OSError, ValueError, KeyError, TypeError, KeyboardInterrupt) as error:
        progress['error'] = f'{type(error).__name__}: {error}'
    if claimed:
        try:
            write_record(archive, 'result.json', progress)
        except (OSError, ValueError) as error:
            progress['recordError'] = str(error)
    return progress


def authorize(slots, archive, payload):
    """本轮上下文只在父进程内存中有效。已落盘的调用号、计划或旧结果不能恢复授权。"""
    import pwd
    import re

    base = f'/var/tmp/sg0-{os.getuid()}'
    require(os.readlink(f'/proc/self/fd/{slots}') == base, '不是当前用户固定槽根')
    plan = payload['plan']
    call = plan['binding']['callId']
    require(re.fullmatch('[0-9a-f-]{36}', call) and re.fullmatch('r(?:0[0-9]|1[0-5])', plan['slot']), '调用号或槽名非法')
    project = os.getcwd()
    root = Path(pwd.getpwuid(os.getuid()).pw_dir) / 'synapse-archive/scripts-audits/g0-rounds'
    session = os.environ.get('ZCODE_SESSION_ID')
    if session:
        root = root / 'sessions' / hashlib.sha256(f'{project}\0{session}'.encode()).hexdigest()
    require(os.readlink(f'/proc/self/fd/{archive}') == str(root / call), '非本轮私有档案')
    with opened(archive, 'evidence', True) as fd:
        request = document(fd, 'request.json')
        issued = document(fd, 'issued.json')
    require(request['project'] == project and request['projectId'] == identity(os.stat(project)), '非本轮项目')
    require(request['keyHash'] == hashlib.sha256(payload['key'].encode()).hexdigest(), '父层凭据不符')
    pid = os.getppid()
    started = int(Path(f'/proc/{pid}/stat').read_text().rsplit(') ', 1)[1].split()[19])
    boot = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    require(request['controller'] == {'pid': pid, 'starttime': started, 'bootId': boot}, '非本次收尾进程')
    require(issued['slot'] not in request['sideSlots'] and issued['slot'] == plan['slot'] and
            issued['grant']['root'] == plan['dirs'][''] and plan['dirs']['']['path'] == f"{base}/{plan['slot']}", '非本次签发')


if __name__ == '__main__':
    import sys

    if len(sys.argv) != 1 or not sys.flags.isolated or sys.platform != 'linux':
        sys.exit(2)
    try:
        data = json.load(sys.stdin)
        authorize(3, 4, data)
    except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
        print(json.dumps({'action': 'retain', 'error': f'拒绝处置：{error}'}))
    else:
        print(json.dumps(dispose_round(3, 4, data['plan'], data['decisionHash'])))
