import type { EngineInterface } from 'claude-code'
import type { Work } from './pr'

export type Agent = {
  agent: string
  agent_status: string
  pane_id: string
  tab_id: string
  name?: string
  cwd: string
  foreground_cwd?: string
  terminal_title_stripped: string
  completion_seq?: number
  state_change_seq?: number
}

export type Entries = Record<string, { repo?: string; task?: string; ask?: string; seq?: number }>

type Item = {
  n?: number
  pane: string
  seq: number
  repo: string
  tab?: { id: string; label: string }
  text: string
  reply: boolean
  done?: boolean
  at: number
  stoppedAt?: number
  work?: Work
}

type Inbox = {
  next: number
  seen: Record<string, number>
  compacted?: Record<string, number>
  items: Item[]
  clears?: Record<string, number>
  clearEnds?: Record<string, number>
}

type Marker = { pane: string; seq?: number; at: number }
type ClearWindow = { start: number; end?: number }
type Answer = {
  text: string
  reply: boolean
  done?: boolean
  paused: boolean
  declared: boolean
  question?: boolean
  empty?: boolean
  commandOnly?: boolean
  compacted?: boolean
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function numbers(value: unknown) {
  return isRecord(value) && Object.values(value).every(Number.isSafeInteger)
}

function validInbox(value: unknown): value is Inbox {
  if (!isRecord(value) || typeof value.next !== 'number' || !Number.isInteger(value.next) ||
      value.next < 1 || value.next > 999 || !numbers(value.seen) ||
      (value.compacted !== undefined && !numbers(value.compacted)) ||
      (value.clearEnds !== undefined && !numbers(value.clearEnds)) ||
      (value.clears !== undefined && !numbers(value.clears)) || !Array.isArray(value.items)) return false
  const rows = new Map<string, number | undefined>()
  const numbersInUse = new Map<number, string>()
  for (const item of value.items) {
    if (!isRecord(item) || typeof item.pane !== 'string' || !item.pane ||
        (item.n !== undefined && (typeof item.n !== 'number' || !Number.isInteger(item.n) || item.n < 1 || item.n > 999)) ||
        !Number.isSafeInteger(item.seq) || !Number.isSafeInteger(item.at) ||
        (item.stoppedAt !== undefined && !Number.isSafeInteger(item.stoppedAt)) ||
        (item.tab !== undefined && (!isRecord(item.tab) || typeof item.tab.id !== 'string' ||
          typeof item.tab.label !== 'string')) ||
        typeof item.repo !== 'string' || typeof item.text !== 'string' || typeof item.reply !== 'boolean' ||
        (item.done !== undefined && typeof item.done !== 'boolean') || (item.reply && item.done)) return false
    const row = rowKey(item.pane, item.done)
    if ((rows.has(row) && rows.get(row) !== item.n) ||
        (item.n !== undefined && numbersInUse.has(item.n) && numbersInUse.get(item.n) !== row)) return false
    rows.set(row, item.n)
    if (item.n !== undefined) numbersInUse.set(item.n, row)
  }
  return true
}

export function rowKey(pane: string, done?: boolean) {
  return (done ? 'done:' : 'ask:') + pane
}

export function repoName(agent: Agent, entries: Entries) {
  const folder = (agent.foreground_cwd || agent.cwd || '').replace(/\/+$/, '').split('/').pop()
  return entries[agent.pane_id]?.repo || folder?.split('.feature-')[0] || ''
}

export function itemName(item: Item) {
  return item.tab?.label ?? item.repo
}

export function itemText(item: Item, entries: Entries) {
  const entry = entries[item.pane]
  const ask = entry?.seq === item.seq && entry.ask?.trim()
  if (!ask) return item.text
  return item.text.startsWith('止まったまま: ') ? '止まったまま: ' + ask : ask
}

function plainLine(line: string) {
  if (line.startsWith('```')) return line
  return line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
}

function stripBold(paragraph: string[]) {
  return paragraph.join('\n').split(/(^```.*$)/m)
    .map(part => part.startsWith('```') ? part : part.replace(/\*\*(?![*/\s])(.+?)\*\*/gs, '$1'))
    .join('').split('\n')
}

function joinLines(lines: string[]) {
  return lines.reduce((text, line) => {
    const space = /[!-~]$/.test(text) && /^[!-~]/.test(line) ? ' ' : ''
    return text + space + line
  }, '')
}

function stripIdleCompaction(lines: string[]) {
  let last = lines.findLastIndex(line => line.trim() && !/^ {30}/.test(line))
  while (last >= 0 && /^\s+[^⏺❯\s]/.test(lines[last]!)) last--
  if (last < 0 || !/^(?![⏺❯])[\p{S}\p{P}]\s+Compacted while idle\b/u.test(lines[last]!)) return false
  lines.length = last
  const boundary = lines.findLastIndex(line => /^\s*[⏺❯✻※]/.test(line))
  const restored = lines.findIndex((line, index) => index > boundary && /^\s*⎿/.test(line))
  if (restored >= 0) lines.length = restored
  return true
}

export function parseAnswer(screen: string, fromScreen = true): Answer {
  const lines = screen.split(/\r?\n/)
  if (fromScreen) {
    const rule = /^\s*─{3,}/
    const lower = lines.findLastIndex(line => rule.test(line))
    const upper = lines.slice(0, lower).findLastIndex(line => rule.test(line))
    if (upper >= 0 && /^\s*❯/.test(lines[upper + 1]!)) lines.length = upper
    if (stripIdleCompaction(lines)) return { ...parseLines(lines, true), compacted: true }
  }
  return parseLines(lines, fromScreen)
}

function parseLines(lines: string[], fromScreen: boolean): Answer {
  if (fromScreen) {
    const prompt = lines.findLastIndex(line => /^❯/.test(line))
    const commandOnly = prompt >= 0 && /^❯\s*\//.test(lines[prompt]!) &&
      !lines.slice(prompt + 1).some(line => /^\s*⏺/.test(line))
    const clear = commandOnly && /^❯\s*\/clear(?:\s|$)/.test(lines[prompt]!)
    if (commandOnly && !clear) return { commandOnly: true, declared: false, reply: false, paused: false, text: '' }
    const hasLogo = lines.some(line => /▐▛|▝▝/.test(line))
    if (clear || (hasLogo && !lines.some(line => /^\s*[⏺❯]/.test(line)))) {
      return { empty: true, declared: false, reply: false, paused: false, text: '' }
    }
  }
  const raw: string[] = []
  while (lines.length) {
    const line = lines.pop()!
    if (!line.trim() || (fromScreen && /^\s*✻|^ {30}/.test(line))) {
      if (raw.length) break
      continue
    }
    if (fromScreen && /^\s*※ recap:/.test(line)) {
      raw.length = 0
      continue
    }
    raw.unshift(line)
  }
  let paragraph = raw.map(line => {
    const plain = fromScreen ? line : plainLine(line)
    return plain.replace(/^(?:[⏺\s-]|\*(?!\*))+(?!\*)/, '').trimEnd()
  })
  if (!paragraph.length || (fromScreen && /^[▐▝][▛▜█▀▝]/.test(paragraph[0]!))) {
    // 応答がないときも画面の読み取り失敗と同じく、完了を保留しない。
    return { declared: true, reply: false, paused: false, text: '' }
  }
  if (!fromScreen) paragraph = stripBold(paragraph)
  const declarations = paragraph.flatMap((line, index) => {
    const match = line.match(/^(返事待ち|確認待ち|完了|作業中|終わった)[:：]/)
    return match ? [{ index, kind: match[1], length: match[0].length }] : []
  })
  for (const kind of ['返事待ち', '確認待ち', '完了', '作業中', '終わった']) {
    const position = declarations.findLastIndex(d => d.kind === kind)
    if (position < 0) continue
    const declaration = declarations[position]!
    const fence = fromScreen ? -1 : paragraph.findIndex((line, i) => i > declaration.index && line.startsWith('```'))
    const end = Math.min(declarations[position + 1]?.index ?? paragraph.length, fence < 0 ? paragraph.length : fence)
    const text = paragraph.slice(declaration.index, end).join('').slice(declaration.length).trim()
    return {
      done: kind === '終わった' && text ? true : undefined,
      declared: true, reply: kind === '返事待ち', paused: kind === '作業中', question: kind === '確認待ち',
      text: text || paragraph[0] || '',
    }
  }
  const text = joinLines(paragraph).replace(/[。）」』】〉》〕］)\]]+$/, '')
  const question = /[?？]/.test(text)
  const start = fromScreen ? 0 : paragraph.findIndex(line => !line.startsWith('```'))
  const end = raw.findIndex((line, i) => i > start &&
    (/^\s*(?:[-*]|\d+\.)\s/.test(line) || paragraph[i]!.startsWith('```')))
  const summary = start < 0 ? '' : joinLines(paragraph.slice(start, end < 0 ? undefined : end))
  return {
    declared: false, reply: false, text: summary, question,
    paused: !question &&
      (/^(作業中|完了待ち)(?:$|[（(。:：])/.test(text) || /完了待ち(?:です)?$/.test(text)),
  }
}

function numberFor(inbox: Inbox, pane: string, done?: boolean) {
  const existing = inbox.items.find(item => item.pane === pane && Boolean(item.done) === Boolean(done))
  if (existing) return existing.n
  const used = new Set(inbox.items.map(item => item.n))
  for (let i = 0; i < 999; i++) {
    const n = inbox.next
    inbox.next = n % 999 + 1
    if (!used.has(n)) return n
  }
  return undefined
}

type FileRecord = Marker & { path: string }
type Finished = FileRecord & { cwd: string; title: string; answer: string; aborted?: boolean; work?: Work }

export function recordPath(root: string, kind: string, pane: string, at?: number) {
  const suffix = at === undefined ? '' : '-' + at
  return root + '/' + kind + '/' + pane.replaceAll(':', '_') + suffix + '.json'
}

export async function recordClear($: EngineInterface, root: string, pane: string, seq: number | undefined, at: number) {
  await $.fs.write(recordPath(root, 'cleared', pane), JSON.stringify({ pane, seq, at }))
}

export async function recordReply($: EngineInterface, root: string, pane: string, at: number) {
  await $.fs.write(recordPath(root, 'replied', pane), JSON.stringify({ pane, at }))
}

export async function recordFinish(
  $: EngineInterface, root: string, pane: string, cwd: string, title: string, answer: string,
  aborted: boolean, signal: AbortSignal, pendingWork: Promise<Work | undefined>,
) {
  let at = await $.clock.now()
  const work = workAt(await pendingWork, at)
  const tail = [...answer].slice(-4000).join('')
  while (!signal.aborted) {
    const path = recordPath(root, 'finished', pane, at)
    const data = { pane, at, cwd, title, answer: tail, aborted: aborted || undefined, work }
    if ((await $.fs.write(path, JSON.stringify(data), { ifVersion: 0 })).isSet) return { path, data }
    at++
  }
}

export async function attachSequence(
  $: EngineInterface, record: { path: string; data: Marker }, seq: number, signal: AbortSignal,
) {
  const { path, data } = record
  if (!await $.fs.exists(path) || signal.aborted) return
  const temp = path + '.tmp'
  let renamed = false
  try {
    await $.fs.write(temp, JSON.stringify({ ...data, seq }))
    if (!await $.fs.exists(path) || signal.aborted) return
    await $.fs.rename(temp, path)
    renamed = true
  } finally {
    if (!renamed) await $.fs.remove(temp).catch(() => {})
  }
}

async function records($: EngineInterface, root: string, kind: 'cleared' | 'replied' | 'finished') {
  const directory = root + '/' + kind
  const files: FileRecord[] = []
  let invalid = false
  if (!await $.fs.exists(directory)) return { files, invalid }
  for (const file of await $.fs.list(directory)) {
    if (file.kind !== 'file' || !file.name.endsWith('.json')) continue
    const path = directory + '/' + file.name
    try {
      const data = JSON.parse(await $.fs.read(path))
      const finished = kind === 'finished'
      if (typeof data?.pane !== 'string' || !data.pane ||
          !Number.isSafeInteger(data.at) || recordPath(root, kind, data.pane, finished ? data.at : undefined) !== path ||
          (kind !== 'replied' && data.seq !== undefined && !Number.isSafeInteger(data.seq)) ||
          (finished && data.aborted !== undefined && typeof data.aborted !== 'boolean') ||
          (finished && [data.cwd, data.title, data.answer].some(value => typeof value !== 'string'))) {
        throw new Error()
      }
      files.push({ ...data, path })
    } catch {
      invalid = true
    }
  }
  return { files, invalid }
}

function applyClears(inbox: Inbox, files: FileRecord[], now: number) {
  const clears = inbox.clears ?? {}
  const ends = inbox.clearEnds ?? {}
  const cleared = new Map<string, number>()
  for (const { pane, seq, at } of files) {
    const sent = [pane, '*'].find(target => {
      const time = clears[target]
      return time !== undefined && time <= at && at <= (ends[target] ?? time) + 60000
    })
    if (sent) continue
    inbox.items = inbox.items.filter(item => item.pane !== pane || ((item.stoppedAt ?? item.at) > at && item.seq !== seq))
    if (seq !== undefined) inbox.seen[pane] = seq
    cleared.set(pane, at)
  }
  for (const [target, time] of Object.entries(clears)) {
    if (now > (ends[target] ?? time) + 60000) {
      delete clears[target]
      delete ends[target]
    }
  }
  return cleared
}

const noChange = 'パネルからは何も消していない。消すときは「1 見た」のように番号で送ると利用者に伝える'

function normalizeName(name: string) {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
}

function acknowledged(items: Item[], text: string, now: number) {
  const match = text.match(/^(.*?)(?:の?[はをも]|の)?\s*(?:もう)?(?:見た|見ました|確認した|確認しました)よ?$/)
  if (!match) return []
  const target = match[1]!.trim()
  const numbers = new Set(items.map(item => item.n))
  const rows = new Set(items.map(item => rowKey(item.pane, item.done)))
  let selected: Item[]
  if ((!target && rows.size === 1) || /^(全部|すべて)$/.test(target)) {
    selected = items
  } else if (/^\d+番?(?:(?:と|、|\s+)\d+番?)*$/.test(target)) {
    const requested = target.match(/\d+/g)!.map(Number)
    if (!requested.every(n => numbers.has(n))) return []
    selected = items.filter(item => item.n !== undefined && requested.includes(item.n))
  } else if (target) {
    const name = normalizeName(target)
    if (items.some(item => item.tab && normalizeName(item.tab.label) === name && normalizeName(item.repo) !== name)) {
      return []
    }
    selected = items.filter(item => normalizeName(item.repo) === name)
  } else return []
  return selected.filter(item => now - item.at >= 10000)
}

export const DISMISS_DELAY = 2000

function contains(items: Item[], item: Item) {
  return items.some(old => item.pane === old.pane && item.seq === old.seq && item.at === old.at)
}

export class InboxStore {
  queue = Promise.resolve()
  pending: Item[] = []
  dismissing: Item[] = []
  lastDismissAt = -Infinity
  failedDismissals: Item[] = []
  pendingClears = new Map<string, ClearWindow>()
  activeClears = 0
  backupPending = false
  stopped = new Map<string, { seq: number; since: number; answer: Answer; path?: string }>()
  unsaved: Item[] = []
  unsavedAdditions: Item[] = []
  processedMarkers = new Map<string, number>()
  answers = new Map<string, { seq: number; answer: Answer }>()
  items: Item[] = []
  paused = new Set<string>()
  warning = ''
  damaged = false

  constructor(readonly root: string, readonly binary: string) {}

  isDismissing(item: Item) {
    return contains(this.dismissing, item)
  }

  get dismissalWarning() {
    this.failedDismissals = this.failedDismissals.filter(item => contains(this.items, item))
    return this.failedDismissals.length ? '済を保存できませんでした。もう一度押してください' : ''
  }

  restoreUnsaved() {
    this.items = [...this.items, ...this.unsavedAdditions.filter(item => !contains(this.items, item))]
  }
}

function parseInbox(text: string): Inbox | undefined {
  try {
    const data = JSON.parse(text)
    if (validInbox(data)) return data
  } catch {
    // JSON が壊れている場合はバックアップを確認する。
  }
  return undefined
}

async function readInbox($: EngineInterface, path: string) {
  let version: number
  let text: string
  try {
    if (!await $.fs.exists(path)) {
      return { version: 0, inbox: { next: 1, seen: {}, items: [] } as Inbox }
    }
    const stat = await $.fs.stat(path)
    if (stat.version === undefined) return null
    version = stat.version
    text = await $.fs.read(path)
  } catch {
    // 一時的な読み取り失敗で、正常な本体を古いバックアップに戻さない。
    return null
  }
  const inbox = parseInbox(text)
  if (inbox) return { version, inbox, text }
  const backup = await $.fs.read(path + '.bak').catch(() => undefined)
  const restored = backup === undefined ? undefined : parseInbox(backup)
  if (restored) return { version, inbox: restored }
  return undefined
}

function mergeClear(previous: ClearWindow | undefined, next: ClearWindow): ClearWindow {
  if (!previous || next.start > (previous.end ?? previous.start) + 60000) return next
  return {
    start: Math.min(previous.start, next.start),
    end: Math.max(previous.end ?? previous.start, next.end ?? next.start),
  }
}

function applyPendingClears(inbox: Inbox, pending: Map<string, ClearWindow>) {
  inbox.clears ??= {}
  inbox.clearEnds ??= {}
  for (const [target, next] of pending) {
    const start = inbox.clears[target]
    const previous = start === undefined ? undefined : { start, end: inbox.clearEnds[target] }
    const merged = mergeClear(previous, next)
    inbox.clears[target] = merged.start
    if (merged.end === undefined) delete inbox.clearEnds[target]
    else inbox.clearEnds[target] = merged.end
  }
}

async function change(
  $: EngineInterface, store: InboxStore, edit: (inbox: Inbox) => void, committed?: () => void,
) {
  const path = store.root + '/inbox.json'
  const run = async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const data = await readInbox($, path)
      if (!data) {
        store.damaged = data === undefined
        store.warning = 'inbox.json を読めません'
        return false
      }
      store.damaged = false
      store.warning = ''
      const { version, inbox, text } = data
      store.items = inbox.items
      const before = JSON.stringify(inbox)
      inbox.items = inbox.items.filter(item => !contains(store.pending, item))
      const pendingClears = new Map(store.pendingClears)
      if (pendingClears.size) applyPendingClears(inbox, pendingClears)
      edit(inbox)
      const after = JSON.stringify(inbox)
      if (before !== after || (version !== 0 && text === undefined)) {
        if (!(await $.fs.write(path, after, { ifVersion: version })).isSet) continue
        store.backupPending = true
      }
      store.items = inbox.items
      store.pending = []
      for (const [target, times] of pendingClears) {
        if (store.pendingClears.get(target) === times) store.pendingClears.delete(target)
      }
      committed?.()
      if (store.backupPending) {
        try {
          await $.fs.write(path + '.bak', after)
          store.backupPending = false
        } catch {
          return 'backupFailed'
        }
      }
      return true
    }
    return false
  }
  const result = store.queue.then(run).catch(() => false)
  store.queue = result.then(() => {})
  return result
}

export async function acknowledge($: EngineInterface, store: InboxStore, text: string) {
  const normalized = text.normalize('NFKC').trim().replace(/[。!\s]+$/, '')
  if (!/見た(?!目)|見ました|確認した|確認しました/.test(normalized) || /見たい|まだ見てない/.test(normalized)) return
  if (normalized.includes('herdr:chief-of-staff の知らせ:') || normalized.includes('見たけど直して')) {
    return noChange
  }
  const now = await $.clock.now().catch(() => undefined)
  if (now === undefined) return noChange
  let removed: Item[] | undefined
  const saved = await change($, store, inbox => {
    if (removed) return
    removed = acknowledged(inbox.items, normalized, now)
    store.pending.push(...removed)
    const selected = new Set(removed)
    inbox.items = inbox.items.filter(item => !selected.has(item))
  })
  if (!removed?.length) return noChange
  if (!saved) return '保存に失敗した。次の更新でやり直す'
  const labels = new Set(removed.map(item => (item.n === undefined ? '' : item.n + '番 ') + itemName(item)))
  return 'パネルから' + [...labels].join('、') + 'を消した。'
}

export async function dismiss(
  $: EngineInterface, store: InboxStore, pane: string, sequences: number[], redraw: () => Promise<void>,
) {
  const now = await $.clock.now().catch(() => undefined)
  if (now === undefined) return
  store.restoreUnsaved()
  const pressed = store.items.filter(item => item.pane === pane && sequences.includes(item.seq))
  const ready = pressed.filter(item => now - item.at >= DISMISS_DELAY)
  if (ready.length < pressed.length) {
    $.ui.toast('出たばかりの項目です。2秒たってから押してください')
  }
  const repeated = now - store.lastDismissAt < 400
  if (repeated || ready.length) store.lastDismissAt = now
  if (repeated) return
  const selected = ready.filter(item => !store.isDismissing(item))
  if (!selected.length) return
  store.failedDismissals = store.failedDismissals.filter(item => !contains(selected, item))
  store.dismissing.push(...selected)
  await redraw()
  const saved = await change($, store, inbox => {
    inbox.items = inbox.items.filter(item => !contains(selected, item))
  })
  store.dismissing = store.dismissing.filter(item => !contains(selected, item))
  store.restoreUnsaved()
  store.failedDismissals.push(...selected.filter(item => saved === false || contains(store.unsavedAdditions, item)))
  await redraw()
}

export async function sentClear($: EngineInterface, store: InboxStore, target: string, start: number, end?: number) {
  store.pendingClears.set(target, mergeClear(store.pendingClears.get(target), { start, end }))
  await change($, store, () => {})
}

async function readAnswer($: EngineInterface, store: InboxStore, agent: Agent): Promise<Answer> {
  const pane = agent.pane_id
  const cached = store.answers.get(pane)
  if (cached && cached.seq === agent.completion_seq) return cached.answer
  try {
    const result = await $.process.run([store.binary, 'agent', 'read', pane, '--lines', '40'], { timeoutMs: 5000 })
    if (result.exitCode === 0 && !result.isStdoutTruncated) {
      const answer = parseAnswer(result.stdout)
      store.answers.set(pane, { seq: agent.completion_seq!, answer })
      return answer
    }
  } catch {
    // 画面を取得できない停止も一覧に残す。
  }
  return { text: '', declared: true, paused: false, reply: false }
}

function stopped(agent: Agent) {
  return agent.completion_seq != null && (agent.agent_status === 'idle' || agent.agent_status === 'done')
}

function isPaused(answer: Answer, agent: Agent, codexTabs: Set<string>) {
  return answer.paused || (!answer.declared && !answer.question && Boolean(agent.tab_id) && codexTabs.has(agent.tab_id))
}

function waiting(store: InboxStore, pane: string, seq: number, answer: Answer, now: number, path?: string) {
  const previous = store.stopped.get(pane)
  const since = previous && (previous.seq === seq || (path && previous.path === path)) ? previous.since : now
  store.stopped.set(pane, { seq, since, answer, path })
  if (now - since >= 3600000) return false
  store.paused.add(pane)
  return true
}

function waitingForList(file: Finished, worker: Agent | undefined, now: number) {
  if (now - file.at >= 10000) return false
  return file.seq === undefined || worker?.agent_status === 'working' ||
    (worker?.completion_seq != null && worker.completion_seq < file.seq)
}

function describesStop(file: Finished, agent: Agent) {
  return file.seq === undefined || file.seq === agent.completion_seq
}

function workAt(work: Work | undefined, stop: number) {
  if (!work || work.at > stop) return
  const { repo, branch, number, at, askedAt, mentions, reply } = work
  if (askedAt !== undefined && askedAt <= stop) return { repo, branch, number, at, askedAt, mentions, reply }
  return { repo, branch, number, at }
}

function addItem(
  inbox: Inbox, entries: Entries, agent: Agent, seq: number, answer: Answer, work: Work | undefined,
  now: number, stoppedAt?: number,
) {
  const pane = agent.pane_id
  const item: Item = {
    pane, seq, n: numberFor(inbox, pane, answer.done), repo: repoName(agent, entries),
    text: answer.text || agent.terminal_title_stripped?.trim() || '結果を確かめる',
    reply: answer.reply, done: answer.done, at: now, stoppedAt,
    work: workAt(work, stoppedAt ?? now),
  }
  item.text = itemText(item, entries)
  if (answer.paused && !item.text.startsWith('止まったまま: ')) item.text = '止まったまま: ' + item.text
  inbox.items.push(item)
  if (seq >= 0) inbox.seen[pane] = seq
}

function historicalSeq(inbox: Inbox, at: number) {
  const used = new Set(inbox.items.map(item => item.seq))
  let seq = -Math.max(1, at)
  while (used.has(seq)) seq--
  return seq
}

async function cleanup($: EngineInterface, store: InboxStore, files: FileRecord[]) {
  for (const { path, at } of files) {
    try {
      const { version } = await $.fs.stat(path)
      if (version === undefined || JSON.parse(await $.fs.read(path))?.at !== at) continue
      const result = await $.fs.remove(path, { ifVersion: version })
      if (result.isDeleted) store.processedMarkers.delete(path)
    } catch {
      // 次の取り直しで、同じ記録の削除だけをやり直す。
    }
  }
}

export async function refresh(
  $: EngineInterface, store: InboxStore, agents: Agent[], workers: Agent[], entries: Entries, tabs: Map<string, string>,
  works: Map<string, Work>,
) {
  const [snapshot, clears, replies, finishes] = await Promise.all([
    readInbox($, store.root + '/inbox.json'),
    records($, store.root, 'cleared').catch(() => ({ files: [], invalid: true })),
    records($, store.root, 'replied').catch(() => ({ files: [], invalid: true })),
    records($, store.root, 'finished').catch(() => ({ files: [], invalid: true })),
  ])
  if (snapshot === null) {
    store.warning = 'inbox.json を読めません'
    return
  }
  const codexTabs = new Set(agents.filter(a => a.agent === 'codex' && a.agent_status === 'working').map(a => a.tab_id))
  const byPane = new Map(workers.map(a => [a.pane_id, a]))
  const watchers = new Map(agents.filter(a => a.agent === 'claude' && a.name?.startsWith('babysit-'))
    .map(a => [a.pane_id, a]))
  const updateTab = (item: Item) => {
    const id = (byPane.get(item.pane) ?? watchers.get(item.pane))?.tab_id ?? item.tab?.id
    if (id === undefined) return
    const label = tabs.get(id)
    if (label && (item.tab?.id !== id || item.tab.label !== label)) item.tab = { id, label }
  }
  const excluded = new Set(agents.filter(a => a.agent === 'claude' && !byPane.has(a.pane_id) &&
    !watchers.has(a.pane_id)).map(a => a.pane_id))
  const processed = (file: FileRecord) => store.processedMarkers.get(file.path) === file.at
  const finished = (finishes.files as Finished[]).filter(file => !processed(file)).sort((a, b) => a.at - b.at)
  const latest = new Map<string, Finished>()
  for (const file of finished) {
    const previous = store.stopped.get(file.pane)
    const prior = latest.get(file.pane)
    // 中断記録に保留中の停止番号が付いても、その停止の記録を優先する。
    if (file.aborted && prior && !prior.aborted && file.seq !== undefined && prior.seq === file.seq &&
        ((previous?.path === prior.path && previous.seq === file.seq) || parseAnswer(prior.answer, false).paused)) continue
    latest.set(file.pane, file)
  }
  const observedAt = await $.clock.now()
  const screens = new Map<string, Answer>()
  await Promise.all(workers.map(async agent => {
    const pane = agent.pane_id
    if (!stopped(agent)) return
    if (snapshot?.inbox.seen[pane] === agent.completion_seq) return
    const file = latest.get(pane)
    if (file && (snapshot
      ? file.seq === agent.completion_seq || waitingForList(file, agent, observedAt)
      : describesStop(file, agent))) return
    screens.set(pane, await readAnswer($, store, agent))
  }))

  const now = await $.clock.now()
  const consumed: FileRecord[] = []
  const additions: Item[] = []
  const saved = await change($, store, inbox => {
    consumed.length = 0
    additions.length = 0
    store.paused.clear()
    const active = store.activeClears > 0
    const clearFiles = active ? [] : clears.files
    const cleared = active ? new Map<string, number>() : applyClears(inbox, clearFiles.filter(file => !processed(file)), now)
    consumed.push(...clearFiles, ...replies.files, ...finishes.files.filter(processed))
    const replied = new Map<string, number>()
    for (const file of replies.files) {
      if (processed(file)) continue
      replied.set(file.pane, file.at)
      inbox.items = inbox.items.filter(item => item.pane !== file.pane || !item.reply || (item.stoppedAt ?? item.at) > file.at)
    }
    const start = inbox.items.length
    for (const file of finished) {
      const { pane, at } = file
      const worker = byPane.get(pane)
      const last = latest.get(pane) === file
      const previous = store.stopped.get(pane)
      const screen = screens.get(pane)
      const commandWait = screen?.commandOnly && previous?.path === file.path
      const current = last && worker && stopped(worker) && worker.completion_seq !== inbox.seen[pane] &&
        (file.seq === worker.completion_seq || screen?.compacted || commandWait)
      if (excluded.has(pane) || at <= (cleared.get(pane) ?? -Infinity)) {
        consumed.push(file)
        continue
      }
      const answer = parseAnswer(file.answer, false)
      if (watchers.has(pane) && !answer.reply) {
        consumed.push(file)
        continue
      }
      const duplicate = inbox.items.some(item => item.pane === pane && item.stoppedAt === at)
      if (duplicate || (answer.reply && at <= (replied.get(pane) ?? -Infinity))) {
        if (current) inbox.seen[pane] = worker.completion_seq!
        consumed.push(file)
        continue
      }
      if (active && clears.files.some(clear => clear.pane === pane)) continue
      if (last && waitingForList(file, worker, observedAt)) continue
      if (file.aborted) {
        if (current) inbox.seen[pane] = worker.completion_seq!
        consumed.push(file)
        continue
      }
      if (!current && (answer.paused || previous?.path === file.path)) {
        consumed.push(file)
        continue
      }
      if (current && isPaused(answer, worker, codexTabs)) {
        if (waiting(store, pane, file.seq ?? worker.completion_seq!, answer, now, file.path)) continue
        answer.paused = true
      }
      const recordedSeq = watchers.has(pane) ? file.seq : undefined
      const seq = current ? worker.completion_seq! : recordedSeq ?? historicalSeq(inbox, at)
      const agent: Agent = {
        agent: 'claude', agent_status: 'done', pane_id: pane, tab_id: '',
        cwd: file.cwd, terminal_title_stripped: file.title,
      }
      addItem(inbox, entries, agent, seq, answer, file.work ?? works.get(pane), now, at)
      consumed.push(file)
    }
    for (const agent of workers) {
      const { pane_id: pane, completion_seq: seq } = agent
      let answer = screens.get(pane)
      if (!answer || seq == null) continue
      if (answer.compacted) {
        inbox.compacted ??= {}
        inbox.compacted[pane] = seq
      }
      if (inbox.seen[pane] === seq) continue
      const previous = store.stopped.get(pane)
      const carried = answer.commandOnly || answer.compacted
      if (carried && store.paused.has(pane)) continue
      const continued = carried && previous && !previous.path
      if (continued) {
        answer = previous.answer
      } else if (answer.empty || answer.commandOnly || (answer.compacted && inbox.seen[pane] !== undefined)) {
        inbox.seen[pane] = seq
        continue
      }
      const paused = isPaused(answer, agent, codexTabs)
      if (paused && waiting(store, pane, continued ? previous.seq : seq, answer, now)) continue
      addItem(inbox, entries, agent, seq, { ...answer, paused }, works.get(pane), now)
    }
    inbox.items.forEach(updateTab)
    additions.push(...inbox.items.slice(start))
  }, () => {
    // 本体の保存後にバックアップや記録の削除が失敗しても二重登録しない。
    for (const file of consumed) {
      store.processedMarkers.set(file.path, file.at)
    }
    // 一覧が追いつくまで保留した記録は、次の更新でも途中停止として扱う。
    const remaining = new Set(finished.map(file => file.path))
    for (const file of consumed) remaining.delete(file.path)
    for (const [pane, stop] of store.stopped) {
      if (!store.paused.has(pane) && !(stop.path && remaining.has(stop.path))) store.stopped.delete(pane)
    }
  })
  store.unsaved = []
  if (store.damaged) {
    store.items = []
    store.paused.clear()
    for (const agent of workers) {
      if (!stopped(agent)) continue
      const file = latest.get(agent.pane_id)
      const useRecord = file && describesStop(file, agent)
      if (useRecord && file.aborted) continue
      const answer = useRecord ? parseAnswer(file.answer, false) : screens.get(agent.pane_id)
      if (!answer || answer.empty || answer.commandOnly) continue
      if (isPaused(answer, agent, codexTabs)) {
        store.paused.add(agent.pane_id)
        continue
      }
      const text = answer.text || agent.terminal_title_stripped?.trim() || '結果を確かめる'
      const item: Item = {
        pane: agent.pane_id, seq: agent.completion_seq!, repo: repoName(agent, entries),
        text, done: answer.done, reply: answer.reply, at: now,
        work: workAt((useRecord ? file.work : undefined) ?? works.get(agent.pane_id), useRecord ? file.at : now),
      }
      updateTab(item)
      store.unsaved.push(item)
    }
  }
  if (finishes.invalid) store.warning = [store.warning, 'finished を読めません'].filter(Boolean).join('\n')
  if (saved !== true) {
    // 保存に失敗しても未確認の行は残し、新しい完了も表示する。
    store.unsavedAdditions = additions.filter(item =>
      !store.items.some(old => old.pane === item.pane && old.seq === item.seq)
    )
    store.items = [...store.items, ...store.unsavedAdditions]
    return
  }
  store.unsavedAdditions = []
  await cleanup($, store, consumed)
}
