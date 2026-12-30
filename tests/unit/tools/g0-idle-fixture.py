"""停用核验的隔离夹具：占用者和检查器都是本次新建的独立进程，只接触调用方新建的短根。
占用者 hold <方式> <路径> 就绪后阻塞到标准输入结束；检查器 check 从标准输入读参数；
bind <路径> 只绑定不监听，留下一个套接字类型的文件。
夹具不删除、也不运行命令行给出的任何路径：路径消失与运行槽内副本都由测试侧对自建文件完成。
only 和 proc 只在本夹具内收窄生产模块的枚举范围，生产模块自身没有对应入口。"""
import ctypes
import json
import os
import pathlib
import runpy
import socket
import sys
from unittest.mock import patch

idle = runpy.run_path(str(pathlib.Path(__file__).resolve().parents[3] / 'scripts/g0_idle.py'))
command, mode, target, *_ = [*sys.argv[1:], '', '']

if command == 'hold':
    if mode in ('fd', 'dir'):
        os.open(target, os.O_RDONLY | (os.O_DIRECTORY if mode == 'dir' else 0))
    elif mode == 'cwd':
        os.chdir(target)
    elif mode == 'mmap':
        # 直接调 libc 的 mmap：Python 的 mmap 对象会自己保留一个描述符，造不出“仅映射持有”
        libc = ctypes.CDLL(None, use_errno=True)
        libc.mmap.restype = ctypes.c_void_p
        fd = os.open(target, os.O_RDONLY)
        mapped = libc.mmap(None, os.fstat(fd).st_size, 1, 1, fd, 0)  # PROT_READ, MAP_SHARED
        os.close(fd)
        if mapped in (None, ctypes.c_void_p(-1).value):
            raise OSError('mmap failed')
    elif mode == 'listen':
        if not target:  # 需要先拿到子进程号来签发本轮启动记录
            target = sys.stdin.readline().rstrip('\n')
        server = socket.socket(socket.AF_UNIX)
        server.bind(target)
        server.listen(1)
    elif mode == 'opaque':
        # PR_SET_DUMPABLE=0：同用户的其他进程读不到本进程的 proc 条目，与受限环境同效
        ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)
    print('READY', flush=True)
    sys.stdin.read()
elif command == 'check':
    request = json.load(sys.stdin)
    # pin 打开的描述符由本次检查固定；open 打开的描述符不固定，用来证明未声明的自持句柄会被拒绝
    pinned = [os.open(path, os.O_RDONLY) for path in request.get('pin', [])]
    for path in request.get('open', []):
        os.open(path, os.O_RDONLY)
    scope = {}
    if request.get('only') is not None:
        scope['processes'] = lambda: [os.getpid(), *request['only']]
    if request.get('proc'):
        scope['PROC'] = request['proc']
    try:
        with patch.dict(idle['verify_idle'].__globals__, **scope):
            idle['verify_idle']({tuple(pair) for pair in request['objects']}, request['root'], set(request['pids']), set(pinned), **request.get('options', {}))
    except ValueError as error:
        print(json.dumps({'ok': False, 'reason': str(error)}))
    else:
        print(json.dumps({'ok': True}))
elif command in ('visibility', 'baseline'):
    probe = idle['visibility' if command == 'visibility' else 'restricted_baseline']
    with patch.dict(probe.__globals__, PROC=mode):
        print(json.dumps(probe()))
elif command == 'round':
    # 仅替换 proc 视图；沿用父层传下来的槽目录 fd 和本轮真实扫描、停用判据。
    storage = runpy.run_path(str(pathlib.Path(__file__).resolve().parents[3] / 'scripts/g0-storage.py'))
    with patch.dict(storage['verify_idle'].__globals__, PROC=mode):
        print(json.dumps(storage['inspect_round'](3, json.load(sys.stdin))))
elif command == 'bind':
    # 只绑定不监听，退出后留下一个套接字类型的文件，供模拟 proc 引用
    socket.socket(socket.AF_UNIX).bind(mode)
