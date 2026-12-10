"""CI 的两个 job 不许互相拖下水。

理由：APK 与桌面版跑在不同的 runner 上、产出不同的文件、往同一个 Release 挂不同的
资产 —— 没有真实依赖。`needs: build` 给的是「上游成功才跑」，等于让 Maven 的 429
顺带把 Windows 包也灭掉（真发生过两次）。

断言：
 1. desktop 不带 needs
 2. desktop 的 if 里同时有 always() 与 refs/tags/v
 3. Attach exe 那一步自己轮询 Release 是否存在，且等不到时能兜底建一个
"""
import sys, yaml, pathlib, re

wf = yaml.safe_load(pathlib.Path('.github/workflows/build-apk.yml').read_text())
jobs = wf['jobs']
fail = []

d = jobs['desktop']
if 'needs' in d:
    fail.append('desktop 又加回 needs 了')
cond = str(d.get('if', ''))
for need in ('always()', 'refs/tags/v'):
    if need not in cond:
        fail.append(f'desktop 的 if 缺 {need}：{cond!r}')

steps = d['steps']
attach = [s for s in steps if 'Attach' in str(s.get('name', ''))]
if not attach:
    fail.append('找不到 Attach exe to release 那一步')
else:
    body = attach[0].get('run', '')
    if 'gh release view' not in body or 'seq 1' not in body:
        fail.append('Attach 那步没有先轮询 Release 是否存在')
    if 'gh release create' not in body:
        fail.append('Attach 那步没有「等不到就自建预发布」的兜底')

if fail:
    print('失败：')
    for f in fail:
        print('  -', f)
    sys.exit(1)
print('✓ desktop 不再被 build 失败连坐')
print('✓ desktop 只在 tag 上跑，且用 always() 绕过默认的成功门槛')
print('✓ Attach 自己等 Release 出现（最多 20 分钟），等不到就自建预发布兜住 exe')
