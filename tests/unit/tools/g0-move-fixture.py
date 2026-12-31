"""隔离实测目录原语。源、目标及故障均由本进程新建，不从命令行取路径。"""
import errno
import json
import os
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

storage = runpy.run_path(str(Path(__file__).resolve().parents[3] / 'scripts/g0-storage.py'))
scenario = sys.argv[1]


def exercise(slots, archive, src, dest, plan):
    scan = storage['scan']
    expected = storage['summary'](scan(slots, plan['slot'], plan))
    if scenario == '已有空目标':
        dest.mkdir()
    if scenario == '换名前同名目录替换':
        src.rename(src.with_name('old'))
        src.mkdir(mode=0o700)
        (src / 'profile').mkdir(mode=0o700)
        (src / 'profile/db').write_text('原件')
    if scenario == '换名前同长内容变化':
        (src / 'profile/db').write_text('变化')

    def during_rename(*args):
        if scenario == '竞争创建目标':
            dest.mkdir()
        storage['rename_exclusive'](*args)
        if scenario == '换名后内容变化':
            (dest / 'profile/db').write_text('变化')

    move = storage['move_checked']
    with patch.dict(move.__globals__, rename_exclusive=during_rename):
        if scenario == '同步失败':
            with patch.object(os, 'fsync', side_effect=OSError(errno.EIO, '隔离注入')):
                move(slots, archive, plan, expected)
        else:
            move(slots, archive, plan, expected)
            if scenario == '重复执行':
                move(slots, archive, plan, expected)


with TemporaryDirectory(dir='/tmp') as source, TemporaryDirectory(dir='/dev/shm' if scenario == '跨盘' else '/tmp') as target:
    src = Path(source, 'r00')
    src.mkdir(mode=0o700)
    profile = src / 'profile'
    profile.mkdir(mode=0o700)
    (profile / 'db').write_text('原件')
    side = Path(source, 'r01')
    side.mkdir()
    (side / 'marker').write_text('不动')
    evidence = Path(target, 'evidence')
    evidence.mkdir()
    (evidence / 'result').write_text('可读')
    dest = Path(target, 'environment')
    dirs = {key: {'dev': path.stat().st_dev, 'ino': path.stat().st_ino} for key, path in [('', src), ('profile', profile)]}
    plan = {'slot': src.name, 'dirs': dirs, 'profiles': ['profile'], 'receipts': {}, 'depth': 8, 'items': 20}
    status = 'ok'
    slots = os.open(source, os.O_DIRECTORY)
    archive = os.open(target, os.O_DIRECTORY)
    try:
        exercise(slots, archive, src, dest, plan)
    except OSError as error:
        status = errno.errorcode[error.errno]
    except ValueError:
        status = '核对失败'
    finally:
        os.close(slots)
        os.close(archive)
    db = dest / 'profile/db'
    destination = db.read_text() if db.is_file() else ('空' if dest.is_dir() and not list(dest.iterdir()) else '无')
    print(json.dumps({'status': status, 'occupied': src.exists(), 'destination': destination,
                      'side': (side / 'marker').read_text(), 'evidence': (evidence / 'result').read_text()}))
