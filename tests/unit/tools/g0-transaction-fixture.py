"""测试进程独占短根。父层只在该根签发；本件没有指定外部源、目标或真实槽位的入口。"""
import hashlib
import json
import os
from pathlib import Path
from runpy import run_path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

module = run_path(str(Path(__file__).resolve().parents[3] / 'scripts/g0_dispose.py'))
dispose = module['dispose_round']
storage = module['storage']
mode = sys.argv[1]


def fingerprint(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def disturb(root, archive, slot, after):
    if mode == ('换名后占用' if after else '临移前占用'):
        (root / 'proc' / str(os.getppid())).mkdir()
    elif mode == ('换名后证据变化' if after else '证据变化'):
        with (archive / 'evidence/checks.json').open('a') as f:
            f.write(' ')
    elif mode == ('换名后替换文件' if after else '临移前原件变化'):
        (slot / 'tmp/profile/b').write_bytes(b'changed')
    elif mode == ('移后中断' if after else '移前中断'):
        raise KeyboardInterrupt
    elif not after and mode == '临移前旁槽变化':
        side = root / 'slots/r01'
        side.rename(root / 'old-side')
        side.mkdir(mode=0o700)
        (side / 'side').write_text('旁槽')


def run(root, request):
    plan = request['plan']
    archive = root / 'archive' / request['callId']
    assert archive.parent == root / 'archive' and archive.is_dir() and not archive.is_symlink()
    slots, source, target = root / 'slots', root / 'slots/r00', archive / 'environment'
    evidence = archive / 'evidence'
    assert plan['slot'] == source.name and plan['dirs']['']['path'] == str(source)
    receipts = {name: fingerprint(source / name) for name in ('grant.json', 'retained.json')}
    original = fingerprint(evidence / 'outcome.json')
    if mode == '错调用号':
        plan['binding']['callId'] = 'other'
    if mode == '目标已存在':
        target.mkdir(mode=0o700)
    if mode == '证据变化':
        disturb(root, archive, source, False)

    def record(fd, name, value):
        if (name == 'intent.json' and mode == '意向写失败') or (name == 'verified.json' and mode == '复核回执失败'):
            raise OSError('隔离注入：记录失败')
        module['write_record'](fd, name, value)
        if name == 'intent.json':
            disturb(root, archive, source, False)

    def move(*args, **kwargs):
        rows = storage['move_checked'](*args, **kwargs)
        disturb(root, archive, target, True)
        return rows

    def unlink(name, *, dir_fd):
        done = os.unlink(name, dir_fd=dir_fd)
        if name == 'a' and mode == '删除时同名换新':
            other = target / 'tmp/profile/b'
            other.rename(root / 'old')
            other.write_text('同名新件')
        return done

    def remove(at, name):
        if name == 'b' and mode == '删除中断':
            raise KeyboardInterrupt
        unlink(name, dir_fd=at)

    hooks = {'write_record': record, 'move_checked': move, 'remove_file': remove}
    source_fd = os.open(slots, os.O_DIRECTORY | os.O_NOFOLLOW)
    archive_fd = os.open(archive, os.O_DIRECTORY | os.O_NOFOLLOW)
    replay = None
    try:
        with patch.dict(storage['verify_idle'].__globals__, PROC=str(root / 'proc')), patch.dict(dispose.__globals__, **hooks):
            progress = dispose(source_fd, archive_fd, plan, request['decisionHash'])
            if mode in ('删除中断', '删除时同名换新'):
                replay = dispose(source_fd, archive_fd, plan, request['decisionHash'])
    finally:
        os.close(archive_fd)
        os.close(source_fd)
    place = source if source.exists() else target
    result = archive / 'result.json'
    observed = {
        'progress': progress, 'source': source.exists(), 'target': target.exists(),
        'side': (slots / 'r01/side').read_text(), 'intent': (archive / 'intent.json').is_file(),
        'verified': (archive / 'verified.json').is_file(), 'recorded': result.is_file() and json.loads(result.read_bytes()) == progress,
        'files': sum((place / 'tmp/profile' / f).is_file() for f in ('a', 'b')),
        'tmp': (place / 'tmp').exists(), 'xdg': (place / 'xdg').exists(),
        'receipts': all(fingerprint(place / n) == h for n, h in receipts.items()) and (place / 'attempts').is_dir(),
        'evidence': fingerprint(evidence / 'outcome.json') == original and fingerprint(evidence / 'decision.json') == request['decisionHash'],
        'replayRejected': bool(replay and replay['error'] and not replay['moved'])
    }
    if progress['slotReleased']:
        source.mkdir(mode=0o700)
        observed['reusable'] = source.stat().st_ino != target.stat().st_ino
    return observed


with TemporaryDirectory(dir='/tmp', prefix='g0tx-') as root:
    print(root, flush=True)
    request = sys.stdin.readline()
    if request:
        print(json.dumps(run(Path(root), json.loads(request))), flush=True)
        # 父层核实处置后的首败原件与账本，再以 EOF 释放此临时根。
        sys.stdin.read()
