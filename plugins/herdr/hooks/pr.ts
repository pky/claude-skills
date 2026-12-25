import type { BuiltinToolResults, EngineInterface } from 'claude-code'
import { isRecord, recordPath } from './inbox'
import type { Agent } from './inbox'

export type Work = {
  repo: string
  branch?: string
  number?: number
  at: number
  askedAt?: number
  mentions?: number[]
  reply?: 'merge' | 'answer'
}

type RecordFile = Work & { pane: string; session: string }
type Operation = BuiltinToolResults['Bash']['gitOperation']
const repoPattern = /^[\w.-]+\/[\w.-]+$/
const lifetime = 14 * 86400000

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function validWork(value: unknown): value is Work {
  return isRecord(value) && typeof value.repo === 'string' && repoPattern.test(value.repo) &&
    Number.isSafeInteger(value.at) && (value.askedAt === undefined || Number.isSafeInteger(value.askedAt)) &&
    (value.mentions === undefined || (Array.isArray(value.mentions) && value.mentions.every(Number.isSafeInteger))) &&
    (value.reply === undefined || value.reply === 'merge' || value.reply === 'answer') &&
    (value.branch === undefined || (typeof value.branch === 'string' && !!value.branch)) &&
    (value.number === undefined || positive(value.number)) && (value.branch !== undefined || value.number !== undefined)
}

function validRecord(value: unknown): value is RecordFile {
  return isRecord(value) && typeof value.pane === 'string' && !!value.pane && !value.pane.includes('/') &&
    typeof value.session === 'string' && !!value.session && validWork(value)
}

function readyName(repo: string, number: number) {
  return 'ready-' + repo.replace('/', '_') + '-' + number
}

function prId(repo: string, number: number) {
  return repo.toLowerCase() + '#' + number
}

async function git($: EngineInterface, cwd: string, ...args: string[]) {
  const result = await $.process.run(['git', ...args], { cwd, timeoutMs: 2000 })
  if (result.exitCode === 0 && !result.isStdoutTruncated) return result.stdout.trim()
}

async function origin($: EngineInterface, cwd: string) {
  const url = await git($, cwd, 'config', '--get', 'remote.origin.url')
  return url?.match(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/(?:git@)?github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i)?.[1]
}

function creation(command: string) {
  const args = command.trim().split(/\s+/).map(arg => arg.replace(/^(['"])(.*)\1$/, '$2'))
  const binary = args[0]?.split('/').pop()
  const index = binary === 'wt-create' ? 0 : binary === 'wt' && args[1] === 'switch'
    ? args.findIndex(arg => arg === '--create' || arg === '-c') : -1
  if (index < 0) return
  const branch = args.slice(index + 1).find((arg, i) =>
    !arg.startsWith('-') && !['--base', '-b'].includes(args[index + i]!))?.split(/[;&|]/)[0]
  if (branch) return { branch, scratch: args.includes('--scratch') }
}

export class PrWriter {
  queue = Promise.resolve()
  scratch = new Set<string>()
}

function enqueue($: EngineInterface, writer: PrWriter, root: string, write: (session: string, at: number) => Promise<void>) {
  const event = Promise.all([$.session.id(), $.clock.now()]).catch(() => undefined)
  writer.queue = writer.queue.then(async () => {
    const info = await event
    if (info && await $.fs.exists(root)) await write(...info)
  }).catch(() => {})
  return writer.queue
}

async function readRecord($: EngineInterface, path: string) {
  if (!await $.fs.exists(path)) return { version: 0 }
  const { version } = await $.fs.stat(path)
  const text = await $.fs.read(path)
  try {
    const data = JSON.parse(text)
    return { version, record: validRecord(data) ? data : undefined, at: validWork(data) ? data.at : undefined }
  } catch {
    return { version }
  }
}

export async function readPaneWork($: EngineInterface, root: string, pane: string) {
  const { record } = await readRecord($, recordPath(root, 'prs', pane))
  if (record?.pane === pane) return record
}

async function writeReady($: EngineInterface, root: string, directory: string, number: number, at: number) {
  let repo: string | undefined
  let head: string | undefined
  try {
    // フォークからの PR でも、PR 自身の URL から対象のリポジトリを決める。
    const result = await $.process.run(['gh', 'pr', 'view', String(number), '--json', 'headRefOid,url'],
      { cwd: directory, timeoutMs: 15000 })
    if (result.exitCode === 0 && !result.isStdoutTruncated) {
      const { headRefOid, url } = JSON.parse(result.stdout)
      if (typeof headRefOid === 'string' && headRefOid) head = headRefOid
      const match = typeof url === 'string' ? url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/) : undefined
      if (match && Number(match[2]) === number) repo = match[1]
    }
  } catch {
    // HEAD を取得できなくても通知は記録する。
  }
  repo ??= await origin($, directory)
  if (!repo) return
  const path = recordPath(root, 'prs', readyName(repo, number))
  const text = JSON.stringify({ repo, number, at, head })
  for (let attempt = 0; attempt < 3; attempt++) {
    const { version, at: savedAt } = await readRecord($, path)
    // HEAD の取得中に届いた新しい通知を優先する。
    if (savedAt !== undefined && savedAt > at) return
    if (version === undefined || (await $.fs.write(path, text, { ifVersion: version })).isSet) return
  }
}

export function reset(
  $: EngineInterface, writer: PrWriter, root: string, pane: string | Promise<string | undefined>, clear = false,
) {
  writer.scratch.clear()
  return enqueue($, writer, root, async session => {
    const id = await pane
    if (!id) return
    const path = recordPath(root, 'prs', id)
    const { record, version } = await readRecord($, path)
    if (version !== undefined && record && (clear || record.session !== session)) {
      await $.fs.remove(path, { ifVersion: version })
    }
  })
}

export function prompt(
  $: EngineInterface, writer: PrWriter, root: string, worker: Promise<{ pane: string } | undefined>, text: string,
  answering: boolean,
) {
  const reply = answering ? (/マージ|merge/i.test(text) ? 'merge' : 'answer') : undefined
  enqueue($, writer, root, async (session, askedAt) => {
    const current = await worker
    if (!current) return
    const path = recordPath(root, 'prs', current.pane)
    const { record, version } = await readRecord($, path)
    if (record?.session !== session || version === undefined) return
    const mentions = [...text.matchAll(/#(\d+)/g)].map(match => Number(match[1])).filter(Number.isSafeInteger)
    // 別の依頼の途中の返事では、前の PR の続きに戻さない。
    if (reply && !mentions.length && record.askedAt !== undefined && (!record.reply || record.mentions?.length)) return
    await $.fs.write(path, JSON.stringify({ ...record, askedAt, mentions, reply }), { ifVersion: version })
  })
}

export function bash(
  $: EngineInterface, writer: PrWriter, root: string, actor: () => Promise<{ pane: string; worker?: Agent } | undefined>,
  command: string, operation: Operation, subagent: boolean,
) {
  const ready = command.includes('agent prompt') && command.match(/PR #(\d+) is ready to merge/)
  const created = creation(command)
  const pr = operation?.pr
  const url = pr?.action === 'created'
    ? pr.url?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/) : undefined
  let branch = created?.branch ?? operation?.push?.branch ?? operation?.commit?.branch
  if (created?.scratch) {
    writer.scratch.add(created.branch)
    return
  }
  if (created) writer.scratch.delete(created.branch)
  if (branch && writer.scratch.has(branch)) return
  if (!ready && !url && !branch) return
  if (!url && branch && ['main', 'master', 'develop', 'detached', 'HEAD'].includes(branch)) return
  // 次の Bash が cd する前に作業ディレクトリを取得する。
  const cwd = $.session.cwd().catch(() => undefined)
  const currentAgent = actor().catch(() => undefined)
  enqueue($, writer, root, async (session, at) => {
    const directory = await cwd
    const currentPane = await currentAgent
    if (!directory || !currentPane || currentPane.worker?.name === 'chief-of-staff') return
    const { pane, worker } = currentPane
    if (worker?.name?.startsWith('babysit-')) {
      if (!ready) return
      const number = Number(ready[1])
      if (positive(number)) await writeReady($, root, directory, number, at)
      return
    }
    if (!branch && !url) return
    if (branch && await git($, directory, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + branch) === undefined) {
      if (!url) return
      branch = undefined
    }
    let repo = url?.[1] ?? await origin($, directory)
    if (!repo) return
    const path = recordPath(root, 'prs', pane)
    const { record, version } = await readRecord($, path)
    if (version === undefined) return
    // フォークの origin から見たコミットや push でも、作成した PR の本家のリポジトリを保つ。
    if (!url && record?.session === session && record.number && record.branch === branch) repo = record.repo
    const previous = record?.session === session && record.repo === repo ? record : undefined
    let number: number | undefined
    let current = branch
    if (url) {
      number = Number(url[2])
      if (!positive(number)) return
      current = branch ?? (subagent ? undefined : previous?.branch) ??
        (await git($, directory, 'branch', '--show-current') || undefined)
    } else {
      if (!branch) return
      if (previous?.branch === branch) number = previous.number
    }
    if (subagent && (!current || previous?.branch !== current)) return
    await $.fs.write(path, JSON.stringify({ pane, session, at, repo, branch: current, number }), { ifVersion: version })
  })
}

export async function readPrs($: EngineInterface, root: string) {
  const works = new Map<string, Work>()
  const ready = new Map<string, { at: number; head?: string }>()
  const directory = root + '/prs'
  const now = await $.clock.now()
  if (await $.fs.exists(directory)) {
    for (const file of await $.fs.list(directory)) {
      if (file.kind !== 'file' || !file.name.endsWith('.json')) continue
      const path = directory + '/' + file.name
      try {
        const { version } = await $.fs.stat(path)
        const data = JSON.parse(await $.fs.read(path))
        if (!validWork(data)) continue
        const head = 'head' in data ? data.head : undefined
        if (head !== undefined && (typeof head !== 'string' || !head)) continue
        const worker = validRecord(data) ? data : undefined
        if (!worker && (!data.number || data.branch !== undefined || data.askedAt !== undefined ||
            data.mentions !== undefined || data.reply !== undefined || 'pane' in data || 'session' in data)) continue
        const name = worker ? worker.pane : readyName(data.repo, data.number!)
        if (path !== recordPath(root, 'prs', name)) continue
        if (now - data.at > lifetime) {
          if (version !== undefined) await $.fs.remove(path, { ifVersion: version })
        } else if (worker) works.set(worker.pane, worker)
        else ready.set(prId(data.repo, data.number!), { at: data.at, head })
      } catch {
        // 更新中のファイルは次の更新で読み直す。
      }
    }
  }
  return { works, ready }
}

type Pull = {
  number: number
  state: string
  isDraft: boolean
  createdAt: string
  mergedAt?: string
  closedAt?: string
  mergeable?: string
  headRefOid?: string
  headRepositoryOwner?: { login: string }
  author?: { login: string }
  commits?: { nodes: { commit: { committedDate: string; statusCheckRollup?: { state: string } } }[] }
  latestOpinionatedReviews?: { nodes: { state: string; submittedAt: string }[] }
  reviewThreads?: { nodes: {
    isResolved: boolean
    comments: { totalCount: number; nodes: { createdAt: string; author?: { login: string } }[] }
  }[] }
}

type Repository = {
  isFork: boolean
  owner: { login: string }
  byNumber?: Pull | null
  byBranch?: { nodes: Pull[] }
}
type Result = { at: number; repo: Repository }
type Records = Awaited<ReturnType<typeof readPrs>>

const fields = `number state isDraft createdAt mergedAt closedAt mergeable headRefOid
  headRepositoryOwner { login } author { login }
  commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
  latestOpinionatedReviews(last: 20) { nodes { state submittedAt } }
  reviewThreads(last: 100) { nodes { isResolved comments(last: 1) { totalCount nodes { createdAt author { login } } } } }`

function target(work: Work) {
  return JSON.stringify([work.repo, work.branch, work.number])
}

function query(works: Work[]) {
  const repositories = works.map(({ repo, branch, number }, i) => {
    const [owner, name] = repo.split('/').map(value => JSON.stringify(value))
    const byNumber = number ? `byNumber: pullRequest(number: ${number}) { ${fields} }` : ''
    const byBranch = branch ? `byBranch: pullRequests(headRefName: ${JSON.stringify(branch)}, first: 5,
      orderBy: { field: CREATED_AT, direction: DESC }) { nodes { ${fields} } }` : ''
    return `r${i}: repository(owner: ${owner}, name: ${name}) { isFork owner { login } ${byNumber} ${byBranch} }`
  })
  return 'query { ' + repositories.join('\n') + ' }'
}

function select(work: Work, repo?: Repository) {
  if (!repo) return
  const owner = repo.owner?.login?.toLowerCase()
  const candidates = (repo.byBranch?.nodes ?? []).filter(pr =>
    typeof pr?.headRepositoryOwner?.login === 'string' && pr.headRepositoryOwner.login.toLowerCase() === owner)
  if (repo.byNumber) candidates.push(repo.byNumber)
  const eligible = candidates.filter(pr => positive(pr.number) &&
    !(pr.mergedAt && Date.parse(pr.mergedAt) < work.at) &&
    !(pr.closedAt && Date.parse(pr.closedAt) < work.at))
  const recorded = repo.byNumber
  if (work.number && recorded?.number === work.number && recorded.state === 'OPEN' && eligible.includes(recorded)) {
    return recorded
  }
  return eligible.sort((a, b) => b.number - a.number)[0]
}

function createdTime(created: number, now: number) {
  const date = new Date(created)
  const today = date.toDateString() === new Date(now).toDateString()
  const day = today ? '' : `${date.getMonth() + 1}/${date.getDate()} `
  return day + date.getHours() + ':' + String(date.getMinutes()).padStart(2, '0')
}

function watching(agent: Agent, repo: string, number: number) {
  const name = repo.split('/')[1]!.toLowerCase().replace(/[^a-z0-9_-]/g, '-')
  const suffix = '-' + number
  if (agent.name === 'babysit-' + name + suffix) return true
  if (!agent.name || agent.name.length < 28 || !agent.name.endsWith(suffix)) return false
  return name.startsWith(agent.name.slice('babysit-'.length, -suffix.length))
}

function unrelated(work: Work, pr: Pull | undefined, number: number | undefined) {
  const { askedAt, mentions, reply } = work
  if (askedAt === undefined || work.at >= askedAt || (pr && Date.parse(pr.createdAt) >= askedAt)) return false
  if (mentions?.length) return !number || !mentions.includes(number)
  if (reply === 'merge') return false
  return !reply || (pr?.state === 'MERGED' && !(Date.parse(pr.mergedAt ?? '') > askedAt))
}

function stage(
  work: Work, pr: Pull | undefined, number: number | undefined, result: Result | undefined,
  ready: Records['ready'], watched: Set<string>, now: number,
) {
  const fresh = result && now - result.at <= 300000
  const other = unrelated(work, pr, number)
  if (!number) {
    if (fresh && !result.repo.isFork && !other) return { text: 'PR まだ', id: undefined, unrelated: false }
    return
  }
  const id = prId(work.repo, number)
  const label = 'PR #' + number
  const created = Date.parse(pr?.createdAt ?? '')
  const show = (suffix = '') => ({ id, text: label + suffix, unrelated: other })
  if (!pr) return show()
  if (pr.state === 'MERGED') return show(' マージ済み')
  if (!fresh || pr.state === 'CLOSED' || pr.isDraft || !Number.isFinite(created)) return show()

  const commit = pr.commits?.nodes?.[0]?.commit
  const committed = Date.parse(commit?.committedDate ?? '')
  const comments = (pr.reviewThreads?.nodes ?? []).flatMap(thread => {
    const last = thread?.comments?.nodes?.[0]
    if (thread?.isResolved || !last?.author ||
        (last.author.login === pr.author?.login && thread.comments.totalCount !== 1)) return []
    return [Date.parse(last.createdAt)]
  })
  const changes = (pr.latestOpinionatedReviews?.nodes ?? [])
    .filter(review => review?.state === 'CHANGES_REQUESTED').map(review => Date.parse(review.submittedAt))
  const pending = [...comments, ...changes].filter(at => at > committed)
  const notice = ready.get(id)
  if (notice && !notice.head) return show()
  if (notice && notice.head === pr.headRefOid) {
    const ci = commit?.statusCheckRollup?.state
    if (pr.mergeable === 'CONFLICTING' || (commit?.statusCheckRollup && ci !== 'SUCCESS') ||
        pending.some(at => at > notice.at)) return show()
    return show(' マージできる')
  }
  const time = `（${createdTime(created, now)} に作成）`
  if (watched.has(id)) {
    return show(pending.length ? ' 指摘を修正中' : ' レビュー中' + time)
  }
  return show(time)
}

export class PrPanel {
  records: Records = { works: new Map(), ready: new Map() }
  cache = new Map<string, Result>()
  last = new Map<string, number>()
  lastAt = -Infinity
  running = false
}

function activeWorks(panel: PrPanel, items: { work?: Work }[], now: number) {
  return [...panel.records.works.values(), ...items.map(item => item.work)]
    .filter((work): work is Work => validWork(work) && now - work.at <= lifetime)
}

export async function updatePanel(
  $: EngineInterface, panel: PrPanel, items: { work?: Work }[], closed: () => boolean, redraw: () => Promise<void>,
) {
  if (panel.running || closed()) return
  panel.running = true
  try {
    const now = await $.clock.now()
    if (closed() || now - panel.lastAt < 10000) return
    const targets = new Map<string, Work>()
    for (const work of activeWorks(panel, items, now)) {
      const id = target(work)
      if (select(work, panel.cache.get(id)?.repo)?.state === 'MERGED') continue
      if (work.at > (targets.get(id)?.at ?? -Infinity)) targets.set(id, work)
    }
    const works = [...targets.values()]
    if (!works.length || (now - panel.lastAt < 60000 &&
        !works.some(work => work.at > (panel.last.get(target(work)) ?? -Infinity)))) return
    panel.lastAt = now
    panel.last = new Map(works.map(work => [target(work), work.at]))
    try {
      const result = await $.process.run(['gh', 'api', 'graphql', '-f', 'query=' + query(works)], { timeoutMs: 15000 })
      if (result.isStdoutTruncated) throw new Error()
      const { data, errors } = JSON.parse(result.stdout)
      if (result.exitCode !== 0 && !errors?.length) throw new Error()
      const failed = new Set(errors?.map((error: { path?: string[] }) => error.path?.[0]))
      const at = await $.clock.now()
      works.forEach((work, i) => {
        const alias = 'r' + i
        const repo = failed.has(alias) ? undefined : data?.[alias]
        if (repo && typeof repo.isFork === 'boolean' && (!work.branch || Array.isArray(repo.byBranch?.nodes)) &&
            (!work.number || repo.byNumber === null || positive(repo.byNumber?.number))) {
          panel.cache.set(target(work), { at, repo })
        }
      })
    } catch {
      // 前の結果は、古くなるまで表示に使う。
    }
    await redraw()
  } finally {
    panel.running = false
  }
}

export function stages(
  panel: PrPanel, items: { work?: Work }[], agents: Agent[], now: number,
) {
  const works = activeWorks(panel, items, now).map(work => {
    const result = panel.cache.get(target(work))
    const pr = select(work, result?.repo)
    // 番号で取得できたPRが作業開始前に終了していれば、古い番号を表示しない。
    const number = pr?.number ?? (result?.repo.byNumber ? undefined : work.number)
    return { work, result, pr, number }
  })
  const matches = new Map<Agent, string>()
  for (const agent of agents) {
    if (!agent.name?.startsWith('babysit-')) continue
    const ids = new Set<string>()
    for (const { work, number } of works) {
      if (number && watching(agent, work.repo, number)) ids.add(prId(work.repo, number))
    }
    // 同名のリポジトリや省略された名前で複数のPRに一致したら、見張り役の行を残す。
    if (ids.size === 1) matches.set(agent, [...ids][0]!)
  }
  const watched = new Set(matches.values())
  const byWork = new Map(works.map(({ work, pr, number, result }) => [
    work, stage(work, pr, number, result, panel.records.ready, watched, now),
  ]))
  return { matches, byWork }
}
