#!/usr/bin/env python3
"""路由可达性验收：每一个 Route kind 都必须能落到真页面上。

为什么要有这一条：

  仓库里有两处「生成路由」的地方（mdlink 解析 README 链接、
  clipboard-link 解析剪贴板里的 GitHub 地址），它们各自返回一个 Route，
  再由 App 的 pushTo 压栈。如果某个 kind 只在「生成侧」出现、
  在 App 的渲染侧没有分支，点下去就是**整屏空白** —— 上一版
  `github.com/o/r/issues`（issue 列表页）正好踩了这个坑：
  mdlink 给出 { kind: 'issues' }，App 里没有 route.kind === 'issues' 分支，
  结果屏上是空的，返回键还得按两下。

  反过来，渲染侧有分支但生成侧永远造不出来的 kind 也是坏味道
  （要么删掉，要么补入口）。所以两边都要对得上。

验收方式：
  1. 从 routes.ts 抽出 Route 联合里所有 kind；
  2. 从 App.tsx 抽出所有 `route?.kind === 'x'` 渲染分支；
  3. 从 mdlink.ts / clipboard-link.ts 抽出会实际返回的 kind；
  4. 三个集合互相校验，并断言 issue 列表能被「降级」成 repo 页签。

跑：python3 scripts/verify-routes.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAILS: list[str] = []


def fail(msg: str) -> None:
    FAILS.append(msg)


def read(p: str) -> str:
    return (ROOT / p).read_text(encoding="utf-8")


def strip_comments(src: str) -> str:
    """去掉 /* */ 与 // 注释，免得注释里的示例被当成代码。"""
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"//[^\n]*", "", src)


def kinds_in_union(src: str) -> set[str]:
    """`| { kind: 'x' }` 与多行 `| {\n  kind: 'x'` 两种写法都要认。"""
    return set(re.findall(r"kind:\s*'([a-zA-Z]+)'", src))


app = strip_comments(read("src/App.tsx"))
routes = strip_comments(read("src/lib/routes.ts"))
mdlink = strip_comments(read("src/lib/mdlink.ts"))
clip = strip_comments(read("src/lib/clipboard-link.ts"))

all_kinds = kinds_in_union(routes)
rendered = set(re.findall(r"route\?\.kind === '([a-zA-Z]+)'", app))
# 注意 App.tsx 里还有个全局 `kind` 变量（下载/星标那种动作），只认 route?.kind

if not all_kinds:
    fail("routes.ts 里没抽到任何 Route kind，抽取规则失效了")
if not rendered:
    fail("App.tsx 里没抽到任何 route?.kind 渲染分支，抽取规则失效了")

# 1) 每个 kind 都要有渲染分支 —— 或者是「能被归一成仓库页签」的列表 kind。
#    issues / pulls 不是独立页面，RepoPage 按 tab 渲染 IssuesPage / PullsPage，
#    靠 routes.ts 的 withListTab 在进栈前换掉。归一步骤缺了就是白屏。
LIST_KINDS = {"issues", "pulls"}
routes_src = read("src/lib/routes.ts")
normalizer = re.search(r"export function withListTab\(r: Route\): Route \{(.*?)\n\}", routes_src, re.S)
norm_body = normalizer.group(1) if normalizer else ""
if not normalizer:
    fail("routes.ts 里找不到 withListTab —— issues/pulls 进栈前必须换成仓库页签")

handled_by_norm = {k for k in LIST_KINDS if f"r.kind === '{k}'" in norm_body}
missing_render = sorted(all_kinds - rendered - handled_by_norm)
if missing_render:
    fail(f"这些 Route kind 既没有渲染分支、也不归一成页签，点进去是空白页: {missing_render}")

# 归一之后必须给出正确的 tab，否则点「Issues」落到代码页
for k, tab in (("issues", "issues"), ("pulls", "pulls")):
    if k in LIST_KINDS and k not in handled_by_norm:
        continue
    if f"tab: '{tab}'" not in norm_body:
        fail(f"withListTab 没有把 {k} 换成 tab: '{tab}'，点进去会落到别的页签")

# 2) 渲染分支里不该出现 Route 联合里没有的 kind（拼错 / 旧名字）
ghost = sorted(rendered - all_kinds)
if ghost:
    fail(f"App.tsx 渲染了 Route 联合里不存在的 kind: {ghost}")

# 3) 生成侧造出来的 kind 必须都在联合里
# 3) 生成侧造出来的 kind 必须都在联合里。
#    只看 mdlink / clipboard 文件里 role 明确写着 Route 的函数体 ——
#    `kind: 'anchor'` / `kind: 'external'` 是 LinkTarget 的，不是 Route，
#    不剥的话会把两个不相干的判别联合混在一起比。
def route_fn_bodies(src: str) -> str:
    """抽出「返回 Route」的函数体：routeForGithubPath / buildRoute / parseClipRoute…"""
    out = []
    for m in re.finditer(r"(?://[^\n]*\n)*\s*export function (\w+)\([^)]*\)\s*:\s*Route\b", src):
        start = m.end()
        # 从函数签名往后截到下一个顶层 export / function 为止
        nxt = re.search(r"\n(?:export\s+)?(?:function|const|interface|type)\s", src[start:])
        out.append(src[start : start + (nxt.start() if nxt else len(src))])
    return "\n".join(out)


generated = kinds_in_union(route_fn_bodies(mdlink) + route_fn_bodies(clip))
if not generated:
    fail("没抽到解析器产生的 Route kind，抽取规则失效了")
stray = sorted(generated - all_kinds)
if stray:
    fail(f"mdlink / clipboard-link 造出了联合里没有的 kind: {stray}")

# 4) 两条进栈路径都要真的过归一：pushTo 与 replaceTopTo，少一处就漏一个白屏入口
for fn in ("pushTo", "replaceTopTo"):
    body = re.search(rf"const {fn} = useCallback\(\(next: Route\) => \{{(.*?)\n  \}}, \[\]\)", app, re.S)
    if not body:
        fail(f"App.tsx 里找不到 {fn} 的定义（改名了就要同步改这条验收）")
    elif "withListTab(" not in body.group(1):
        fail(f"{fn} 没走 withListTab，从这条路径进来的 issues/pulls 会是空白页")

# 5) 恢复现场也要归一 —— 老存档里躺着 issues 的话，升级后一开就是白屏
for m in re.finditer(r"restorableStack\(", app):
    tail = app[m.end() : m.end() + 80]
    if ".map(withListTab)" not in tail:
        fail(f"App.tsx 里有一处 restorableStack 恢复现场没过 withListTab：…{tail[:50]}…")

print(f"Route kind 共 {len(all_kinds)} 个")
print(f"App.tsx 渲染分支 {len(rendered)} 个")
print(f"生成侧（mdlink + clipboard）使用 {len(generated)} 个")
extra = sorted(rendered - generated)
if extra:
    print(f"只有 App 内部能到达、解析器不产生的: {extra}")

if FAILS:
    print("\n失败:")
    for f in FAILS:
        print(f"  - {f}")
    sys.exit(1)
print("\n全部通过：每个 kind 都能落到真页面")
