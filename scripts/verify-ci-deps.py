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


# 4) 版本号只有一个来源：两个 job 都要自己算 steps.ver，不许直接用 github.ref_name
#    （带 v，会把 exe 命名成 ghx-1.9.4-win-x64.exe）也不许直接读 package.json
raw = pathlib.Path('.github/workflows/build-apk.yml').read_text()
lines = raw.splitlines()
def job_body(name):
    start = None
    for i, ln in enumerate(lines):
        if ln == f'  {name}:':
            start = i
            break
    if start is None:
        return ''
    out = []
    for ln in lines[start + 1:]:
        if ln.startswith('  ') and not ln.startswith('   ') and ln.rstrip().endswith(':'):
            break
        out.append(ln)
    return '\n'.join(out)

for job in ('build', 'desktop'):
    body = job_body(job)
    if not body:
        fail.append(f'找不到 job {job}')
        continue
    if 'id: ver' not in body:
        fail.append(f'{job} 没有自己算版本号（缺 id: ver）')

# 注释里提一句不算违规，只看 YAML 的**有效值**：把以 # 开头的行去掉再扫
effective = '\n'.join(ln for ln in lines if not ln.lstrip().startswith('#'))
if 'github.ref_name' in effective:
    fail.append('workflow 里还有 github.ref_name（带 v，会把 exe 命名成 ghx-1.9.5-…）')
if 'release/ghx-*-win-x64.exe' not in effective:
    fail.append('Attach 的 exe 通配变了，确认还能匹配到产物')

if fail:
    print('失败：')
    for f in fail:
        print('  -', f)
    sys.exit(1)
print('✓ 两个 job 各自算版本号，且都不再用 github.ref_name')
