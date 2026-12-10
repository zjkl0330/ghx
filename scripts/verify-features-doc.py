#!/usr/bin/env python3
"""FEATURES.md 与代码必须一一对上。

为什么要有这一条：

  这份清单是写给「以后接手的人（或 AI）」看的，它一旦和代码漂了，比没有更糟 ——
  人会照着它判断「这个功能我只删一处就行」，然后漏掉另外三处。所以清单不能靠
  手写维护，必须有一条脚本在每次提交前把它和代码对齐。

查四张表：

  1. §1 页面与路由  == routes.ts 里 Route 联合的 kind
  2. §2 弹层        == backnav.ts 里 SheetName 的成员（去掉 none）
  3. §4 详情动作    == action-order.ts 里 DETAIL_ACTIONS
  4. 表头写的数量   == 表里实际的行数（防止加了行忘了改标题）

跑：python3 scripts/verify-features-doc.py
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
    """去掉 /* */ 与 // 注释 —— 注释里的示例不是真成员。"""
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    return re.sub(r"//[^\n]*", "", src)


def section(doc: str, head: str, next_head: str) -> str:
    i = doc.index(head)
    j = doc.index(next_head, i)
    return doc[i:j]


def rows(seg: str) -> list[str]:
    """表里第一列被 `包裹的标识符。"""
    return re.findall(r"^\| `([A-Za-z][A-Za-z-]*)`", seg, re.M)


def declared_count(seg: str) -> int | None:
    """标题行里的「（N 个 …）」。"""
    m = re.search(r"（(\d+) 个", seg.splitlines()[0])
    return int(m.group(1)) if m else None


doc = read("FEATURES.md")

# ── 1. 路由 ──
routes = set(re.findall(r"kind: '([A-Za-z]+)'", strip_comments(read("src/lib/routes.ts"))))
seg = section(doc, "## 1. 页面与路由", "## 2. ")
got = set(rows(seg))
for k in sorted(routes - got):
    fail(f"路由 `{k}` 在 routes.ts 里，FEATURES.md §1 没有写")
for k in sorted(got - routes):
    fail(f"FEATURES.md §1 写了路由 `{k}`，routes.ts 里没有（是不是删了没更新清单？）")
n = declared_count(seg)
if n is not None and n != len(routes):
    fail(f"§1 标题写「{n} 个」，实际 {len(routes)} 个")

# ── 2. 弹层 ──
bn = read("src/lib/backnav.ts")
i = bn.index("export type SheetName")
j = bn.find("/** 首页页签", i)
sheets = set(re.findall(r"\| '([A-Za-z][A-Za-z-]*)'", bn[i:j])) - {"none"}
seg = section(doc, "## 2. 弹层", "## 3. ")
got = set(rows(seg))
for k in sorted(sheets - got):
    fail(f"弹层 `{k}` 在 backnav.ts 的 SheetName 里，FEATURES.md §2 没有写")
for k in sorted(got - sheets):
    fail(f"FEATURES.md §2 写了弹层 `{k}`，SheetName 里没有")
n = declared_count(seg)
if n is not None and n != len(sheets):
    fail(f"§2 标题写「{n} 个」，实际 {len(sheets)} 个")

# ── 3. 详情动作 ──
ao = strip_comments(read("src/lib/action-order.ts"))
m = re.search(r"DETAIL_ACTIONS\s*=\s*\[([\s\S]*?)\]\s*as const", ao)
acts = set(re.findall(r"'([A-Za-z-]+)'", m.group(1))) if m else set()
if not acts:
    fail("action-order.ts 里找不到 DETAIL_ACTIONS")
seg = section(doc, "## 4. 仓库详情", "## 5. ")
got = set(rows(seg))
for k in sorted(acts - got):
    fail(f"动作 `{k}` 在 DETAIL_ACTIONS 里，FEATURES.md §4 没有写")
for k in sorted(got - acts):
    fail(f"FEATURES.md §4 写了动作 `{k}`，DETAIL_ACTIONS 里没有")
n = declared_count(seg)
if n is not None and n != len(acts):
    fail(f"§4 标题写「{n} 个」，实际 {len(acts)} 个")

# ── 4. 顺序也要对：文档里的行序必须等于 DETAIL_ACTIONS 的顺序 ──
# 顺序是用户能自己排的默认值，文档写错顺序，改的人会照着错的那份去调。
doc_order = [k for k in rows(seg) if k in acts]
code_order = re.findall(r"'([A-Za-z-]+)'", m.group(1)) if m else []
if doc_order and doc_order != code_order:
    fail(f"§4 的动作顺序与 DETAIL_ACTIONS 不一致\n    文档：{doc_order}\n    代码：{code_order}")

if FAILS:
    print(f"失败 {len(FAILS)} 项：")
    for f in FAILS:
        print("  -", f)
    sys.exit(1)

print(f"✓ 路由 {len(routes)} 个 · 弹层 {len(sheets)} 个 · 详情动作 {len(acts)} 个，清单与代码一致")
print("✓ §4 的动作顺序与 DETAIL_ACTIONS 逐项相同")
