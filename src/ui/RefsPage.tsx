import { useCallback, useEffect, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { planBranchUpdate, type BranchUpdatePlan } from '../lib/branch-update'
import {
  branchNameError,
  createBranch,
  createTag,
  deleteBranch,
  deleteTag,
  elideBranch,
  listBranches,
  listTags,
  shortSha,
  sortBranches,
  suggestBranch,
  tagNameError,
  type Branch,
  type Tag,
} from '../lib/refs'
import { shortDate } from '../lib/format'
import { PageHeader, PageState } from './PageHeader'
import { Icon } from './icons'

type Tab = 'branches' | 'tags'

/** 分支与标签：列表、新建、删除 */
export function RefsPage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  defaultBranch: string
  onBack: () => void
  onToast: (s: string) => void
  onOpenRef: (ref: string) => void
  /** 进对比页：base 是基准，head 是要看的那一边 */
  onCompare: (base: string, head: string) => void
  /** 无令牌模式：隐藏会写仓库的入口 */
  readOnly?: boolean
  /** 分支更新成功后给审计记录（App 里归到 repo-edit） */
  onAudit?: (detail: string) => void
  /** 页内面板打开时接管返回键 */
  registerBack?: (fn: () => boolean) => () => void
}) {
  const [tab, setTab] = useState<Tab>('branches')
  const [branches, setBranches] = useState<Branch[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [base, setBase] = useState(p.defaultBranch)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [cmpBase, setCmpBase] = useState(p.defaultBranch)
  const [cmpHead, setCmpHead] = useState('')
  /** 更新分支（安全快进）面板 */
  const [updateOpen, setUpdateOpen] = useState(false)
  const [updTarget, setUpdTarget] = useState(p.defaultBranch)
  const [updSource, setUpdSource] = useState('')
  const [updPlan, setUpdPlan] = useState<BranchUpdatePlan | null>(null)
  const [updChecking, setUpdChecking] = useState(false)
  const [updBusy, setUpdBusy] = useState(false)
  const [updError, setUpdError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!p.client) {
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      try {
        const [b, t] = await Promise.all([
          listBranches(p.client, p.owner, p.repo, silent),
          listTags(p.client, p.owner, p.repo, silent),
        ])
        setBranches(sortBranches(b, p.defaultBranch))
        setTags(t)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [p.client, p.owner, p.repo, p.defaultBranch],
  )

  useEffect(() => {
    void load()
  }, [load])

  const inlinePanelOpen = updateOpen || compareOpen || adding || !!confirmDelete
  useEffect(() => {
    if (!inlinePanelOpen || !p.registerBack) return
    return p.registerBack(() => {
      if (updateOpen) {
        if (!updBusy) setUpdateOpen(false)
      } else if (adding) {
        setAdding(false)
      } else if (compareOpen) {
        setCompareOpen(false)
      } else {
        setConfirmDelete(null)
      }
      return true
    })
  }, [inlinePanelOpen, updateOpen, adding, compareOpen, confirmDelete, updBusy, p.registerBack])

  /** 打开更新面板：默认把默认分支当目标，另一个分支当来源 */
  function openUpdate() {
    const target = branches.some((b) => b.name === p.defaultBranch)
      ? p.defaultBranch
      : (branches[0]?.name ?? '')
    const source = branches.find((b) => b.name !== target)?.name ?? ''
    setUpdTarget(target)
    setUpdSource(source)
    setUpdPlan(null)
    setUpdError(null)
    setUpdateOpen(true)
    if (target && source) void checkBranch(target, source)
  }

  async function checkBranch(target: string, source: string) {
    if (!p.client || !target || !source || target === source || updChecking) return
    setUpdChecking(true)
    setUpdError(null)
    setUpdPlan(null)
    try {
      const { data } = await p.client.compareRefs(p.owner, p.repo, target, source)
      setUpdPlan(planBranchUpdate(data, target, source))
    } catch (err) {
      setUpdError((err as Error).message)
    } finally {
      setUpdChecking(false)
    }
  }

  async function runFastForward() {
    if (!p.client || !updPlan?.canApply || updBusy) return
    const from = branches.find((b) => b.name === updSource)
    if (!from) {
      setUpdError('来源分支已不存在，刷新列表后重试')
      return
    }
    setUpdBusy(true)
    setUpdError(null)
    try {
      await p.client.fastForwardBranch(p.owner, p.repo, updTarget, from.commit.sha)
      const msg = `已将 ${updTarget} 快进到 ${updSource}`
      p.onToast(msg)
      p.onAudit?.(`${updTarget} 快进到 ${updSource}（新增 ${updPlan.ahead} 个提交）`)
      setUpdateOpen(false)
      setUpdPlan(null)
      await load(true)
    } catch (err) {
      setUpdError((err as Error).message)
      p.onToast((err as Error).message)
    } finally {
      setUpdBusy(false)
    }
  }

  /** 打开对比面板：默认「默认分支 … 第一个别的分支」，绝大多数场景就是这个方向 */
  function openCompare() {
    const first = branches.find((b) => b.name !== p.defaultBranch)?.name ?? branches[0]?.name ?? ''
    setCmpBase(p.defaultBranch)
    setCmpHead((cur) => (cur && branches.some((b) => b.name === cur) ? cur : first))
    setCompareOpen(true)
  }

  async function submit() {
    if (!p.client || busy) return
    const err = tab === 'branches' ? branchNameError(name) : tagNameError(name)
    if (err) {
      p.onToast(err)
      return
    }
    setBusy(true)
    try {
      if (tab === 'branches') {
        const from = branches.find((b) => b.name === base)
        await createBranch(p.client, p.owner, p.repo, { name, sha: from?.commit.sha ?? base })
        p.onToast(`已创建分支 ${name}`)
      } else {
        const from = branches.find((b) => b.name === base)
        await createTag(p.client, p.owner, p.repo, { name, sha: from?.commit.sha ?? base, lightweight: true })
        p.onToast(`已创建标签 ${name}`)
      }
      setAdding(false)
      setName('')
      await load(true)
    } catch (e) {
      p.onToast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(target: string) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      if (tab === 'branches') await deleteBranch(p.client, p.owner, p.repo, target)
      else await deleteTag(p.client, p.owner, p.repo, target)
      p.onToast(`已删除 ${target}`)
      setConfirmDelete(null)
      await load(true)
    } catch (e) {
      p.onToast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="分支与标签"
        sub={`${p.owner}/${p.repo} · ${branches.length} 个分支 · ${tags.length} 个标签`}
        onBack={p.onBack}
        right={
          <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
            <Icon name="refresh" size={17} />
          </button>
        }
        action={{
          label: '新建',
          icon: 'plus',
          onClick: () => {
            setName(tab === 'branches' ? suggestBranch() : 'v1.0.0')
            setAdding((v) => !v)
          },
        }}
      />

      <div className="page" style={{ marginTop: 0 }}>
        <div className="seg" style={{ margin: '8px 16px 0' }}>
          <button className={tab === 'branches' ? 'on' : ''} onClick={() => { setTab('branches'); setAdding(false); setUpdateOpen(false) }}>
            分支
          </button>
          <button className={tab === 'tags' ? 'on' : ''} onClick={() => { setTab('tags'); setAdding(false); setUpdateOpen(false) }}>
            标签
          </button>
        </div>

        <div className="chips" style={{ paddingTop: 10, paddingBottom: 0 }}>
          <button className="chip" onClick={openCompare} disabled={branches.length < 2}>
            <Icon name="branch" size={12} />
            对比两个分支
          </button>
          {tab === 'branches' && !p.readOnly && (
            <button
              className="chip"
              onClick={() => (updateOpen ? setUpdateOpen(false) : openUpdate())}
              disabled={branches.length < 2 || !p.client || updBusy}
              aria-label="更新分支"
            >
              <Icon name="upload" size={12} />
              更新分支
            </button>
          )}
        </div>

        {compareOpen && (
          <div className="panel" style={{ margin: '12px 16px' }}>
            <div className="field" style={{ marginTop: 0 }}>
              <label>基准（base）</label>
              <select className="input" value={cmpBase} onChange={(e) => setCmpBase(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>对比（head）</label>
              <select className="input" value={cmpHead} onChange={(e) => setCmpHead(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              结果是「head 比 base 多了什么」。选同一个分支时 GitHub 会回 identical。
            </div>
            <div className="btnrow" style={{ marginTop: 10, padding: 0 }}>
              <button className="btn ghost" onClick={() => setCompareOpen(false)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!cmpBase || !cmpHead || cmpBase === cmpHead}
                onClick={() => {
                  setCompareOpen(false)
                  p.onCompare(cmpBase, cmpHead)
                }}
              >
                对比
              </button>
            </div>
          </div>
        )}

        {updateOpen && (
          <div className="panel" style={{ margin: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b style={{ fontSize: 13 }}>更新分支（安全快进）</b>
              <span className="spacer" />
              <button
                className="icon-btn"
                aria-label="关闭更新分支"
                disabled={updBusy}
                onClick={() => setUpdateOpen(false)}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>要更新的目标分支</label>
              <select
                className="input"
                value={updTarget}
                disabled={updBusy || updChecking}
                onChange={(e) => {
                  const v = e.target.value
                  setUpdTarget(v)
                  if (v === updSource) setUpdSource(branches.find((b) => b.name !== v)?.name ?? '')
                  setUpdPlan(null)
                  setUpdError(null)
                }}
              >
                {branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>来源分支（提供新提交）</label>
              <select
                className="input"
                value={updSource}
                disabled={updBusy || updChecking}
                onChange={(e) => {
                  setUpdSource(e.target.value)
                  setUpdPlan(null)
                  setUpdError(null)
                }}
              >
                {branches
                  .filter((b) => b.name !== updTarget)
                  .map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="hint" style={{ marginTop: 6, lineHeight: 1.6 }}>
              只会把目标分支安全快进：目标没有自己的新提交、来源领先时才允许执行；已分叉、来源落后或受保护会说明原因，不会强推。
            </div>
            {updError && (
              <div className="errline" style={{ marginTop: 8 }}>
                {updError}
              </div>
            )}
            {updChecking && <div className="hint" style={{ marginTop: 8 }}>正在对比两个分支…</div>}
            {updPlan && (
              <div className="warnbox" style={{ marginTop: 8 }}>
                <Icon name={updPlan.canApply ? 'check' : 'warn'} size={13} />
                <span>{updPlan.text}</span>
              </div>
            )}
            <div className="btnrow" style={{ marginTop: 10, padding: 0 }}>
              <button className="btn ghost" disabled={updBusy} onClick={() => setUpdateOpen(false)}>
                关闭
              </button>
              <button
                className="btn primary"
                disabled={updChecking || updBusy || !updTarget || !updSource || updTarget === updSource}
                onClick={() => void checkBranch(updTarget, updSource)}
              >
                {updChecking ? '对比中…' : '检查能否更新'}
              </button>
            </div>
            {updPlan?.canApply && (
              <button
                className="btn blue block"
                style={{ marginTop: 8 }}
                disabled={updBusy || updChecking}
                onClick={() => void runFastForward()}
              >
                {updBusy ? '正在更新…' : `快进更新 ${updTarget}`}
              </button>
            )}
          </div>
        )}

        {adding && (
          <div className="panel" style={{ margin: '12px 16px' }}>
            <div className="field" style={{ marginTop: 0 }}>
              <label>{tab === 'branches' ? '新分支名' : '新标签名'}</label>
              <input
                className="input mono"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tab === 'branches' ? 'feature/login' : 'v1.0.0'}
              />
            </div>
            <div className="field" style={{ marginTop: 10 }}>
              <label>从哪个分支开始</label>
              <select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
                {branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="btnrow" style={{ marginTop: 12 }}>
              <button className="btn ghost" onClick={() => setAdding(false)}>
                取消
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void submit()}>
                {tab === 'branches' ? '创建分支' : '创建标签'}
              </button>
            </div>
          </div>
        )}

        <PageState loading={loading} error={error} onRetry={() => void load()} />

        {!loading && !error && tab === 'branches' && (
          <div className="rows">
            {branches.length === 0 && <div className="empty">读不到分支，检查令牌是否有 repo 权限</div>}
            {branches.map((b) => {
              const isDefault = b.name === p.defaultBranch
              return (
                <div className="row ref-row" key={b.name}>
                  <span className="file-ic">
                    <Icon name="branch" size={16} />
                  </span>
                  <div className="row-main" onClick={() => p.onOpenRef(b.name)} role="button" tabIndex={0}>
                    <span className="row-l1">
                      <span className="row-name mono ellipsis">{elideBranch(b.name)}</span>
                      {isDefault && <span className="pill">默认</span>}
                      {b.protected && <span className="pill">受保护</span>}
                    </span>
                    <span className="row-meta mono">{shortSha(b.commit.sha)}</span>
                  </div>
                  {!isDefault && (
                    <button
                      className="btn ghost tiny"
                      onClick={() => p.onCompare(p.defaultBranch, b.name)}
                      aria-label={`对比 ${p.defaultBranch} 与 ${b.name}`}
                    >
                      对比
                    </button>
                  )}
                  {!isDefault && (
                    <button
                      className="icon-btn"
                      onClick={() => setConfirmDelete(b.name)}
                      aria-label={`删除 ${b.name}`}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!loading && !error && tab === 'tags' && (
          <div className="rows">
            {tags.length === 0 && <div className="empty">还没有标签。发版时打一个，方便回头找。</div>}
            {tags.map((t) => (
              <div className="row ref-row" key={t.name}>
                <span className="file-ic">
                  <Icon name="tag" size={16} />
                </span>
                <div className="row-main" onClick={() => p.onOpenRef(t.name)} role="button" tabIndex={0}>
                  <span className="row-l1">
                    <span className="row-name mono ellipsis">{t.name}</span>
                  </span>
                  <span className="row-meta mono">{shortSha(t.commit.sha)}</span>
                </div>
                <button className="icon-btn" onClick={() => setConfirmDelete(t.name)} aria-label={`删除 ${t.name}`}>
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))}
          </div>
        )}

        {confirmDelete && (
          <div className="panel dangerbox" style={{ margin: '12px 16px 24px' }}>
            <b>删除 {tab === 'branches' ? '分支' : '标签'}「{confirmDelete}」</b>
            <div className="hint">
              {tab === 'branches'
                ? '分支上的提交不会消失，但指向它的引用会没。受保护分支会被 GitHub 拒绝。'
                : '标签删除后，指向它的发行版会失去关联。'}
            </div>
            <div className="btnrow" style={{ marginTop: 10 }}>
              <button className="btn ghost" onClick={() => setConfirmDelete(null)}>
                取消
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void remove(confirmDelete)}>
                确认删除
              </button>
            </div>
          </div>
        )}

        <div className="hint" style={{ padding: '0 16px 24px' }}>
          默认分支删不掉（GitHub 会返回 422）；受保护分支需要先取消保护。
        </div>
      </div>
    </>
  )
}

/** 提交时间只在有数据时展示，这里留个占位供以后复用 */
export function refTime(iso?: string | null): string {
  return iso ? shortDate(iso) : '—'
}
