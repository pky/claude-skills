import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'
import {
  acknowledge, attachSequence, dismiss, DISMISS_DELAY, InboxStore, isRecord, itemName, itemText, recordClear, recordFinish, recordReply,
  parseAnswer, refresh as refreshInbox, repoName, rowKey, sentClear,
} from './inbox'
import type { Agent, Entries } from './inbox'
import { PrPanel, PrWriter, readPaneWork, readPrs, updatePanel, stages, reset, prompt, bash } from './pr'
import type { Work } from './pr'
import type { StatusPanel, StatusRow } from '../types'

const CHIEF = 'chief-of-staff'
const PANE = { id: 'cos-status', title: '作業状況', columns: 56 }
const status = atom({ plugin: 'herdr', key: 'status' }, {
  asks: [], done: [], working: [], reviews: [], idle: [], warning: '',
})

async function herdr($: EngineInterface, binary: string, timeoutMs: number, ...args: string[]) {
  const run = await $.process.run([binary, ...args], { timeoutMs })
  if (run.exitCode !== 0 || run.isStdoutTruncated) throw new Error()
  return JSON.parse(run.stdout).result
}

async function currentPane($: EngineInterface, binary: string, timeoutMs = 5000): Promise<string> {
  const { pane } = await herdr($, binary, timeoutMs, 'pane', 'current', '--current')
  const id = pane.pane_id
  if (typeof id !== 'string' || !id || id.includes('/')) throw new Error()
  return id
}

async function readAgents($: EngineInterface, binary: string, timeoutMs = 5000): Promise<Agent[]> {
  const { agents } = await herdr($, binary, timeoutMs, 'agent', 'list')
  if (!Array.isArray(agents) || !agents.every(a =>
    isRecord(a) && typeof a.agent === 'string' && typeof a.agent_status === 'string' &&
    typeof a.pane_id === 'string' && a.pane_id &&
    [a.name, a.cwd, a.foreground_cwd, a.tab_id, a.terminal_title_stripped].every(
      value => value == null || typeof value === 'string',
    ) && [a.state_change_seq, a.completion_seq].every(
      value => value == null || typeof value === 'number',
    )
  )) throw new Error()
  return agents
}

async function readTabs($: EngineInterface, binary: string) {
  const labels = new Map<string, string>()
  try {
    const { tabs } = await herdr($, binary, 5000, 'tab', 'list')
    if (Array.isArray(tabs)) {
      for (const tab of tabs) {
        if (isRecord(tab) && typeof tab.tab_id === 'string' && typeof tab.label === 'string' && tab.label.trim()) {
          labels.set(tab.tab_id, tab.label)
        }
      }
    }
  } catch {
    // タブ一覧を取得できないときは保存済みの名前かリポジトリ名を使う。
  }
  return labels
}

async function readEntries($: EngineInterface, path: string): Promise<Entries> {
  if (!await $.fs.exists(path)) return {}
  const entries = JSON.parse(await $.fs.read(path))
  if (!isRecord(entries) || !Object.values(entries).every(entry =>
    isRecord(entry) && [entry.repo, entry.task, entry.ask].every(
      value => value === undefined || typeof value === 'string',
    ) && (entry.seq === undefined || typeof entry.seq === 'number')
  )) throw new Error()
  return entries as Entries
}

type PanelData = {
  agents: Agent[]
  current: string
  entries: Entries
  tabs: Map<string, string>
  warning: string
}

function classify({ agents, current, entries, tabs, warning }: PanelData, inbox: InboxStore, prs: PrPanel, now: number) {
  const asks: StatusRow[] = []
  const done: StatusRow[] = []
  const working: StatusRow[] = []
  const watchers: Agent[] = []
  const idle: { repo: string; name: string }[] = []
  const { matches, byWork } = stages(prs, [...inbox.items, ...inbox.unsaved], agents, now)
  const visible = new Set<string>()
  const stage = (work?: Work) => {
    const result = work && byWork.get(work)
    if (!result || result.unrelated) return
    if (result.id) visible.add(result.id)
    return result.text
  }
  for (const a of agents) {
    if (a.agent !== 'claude' || a.pane_id === current) continue
    const { task, ask, seq } = entries[a.pane_id] ?? {}
    const repo = repoName(a, entries)
    const name = tabs.get(a.tab_id) ?? repo
    const blocked = a.agent_status === 'blocked'

    if (a.name?.startsWith('babysit-')) {
      if (blocked) asks.push({ repo, name, text: '権限の確認に答える' })
      else watchers.push(a)
    } else if (blocked) {
      const text = seq !== undefined && seq === a.state_change_seq && ask
      asks.push({ repo, name, text: text || '確認か質問に答える', pr: stage(prs.records.works.get(a.pane_id)) })
    } else if (a.agent_status === 'working' || inbox.paused.has(a.pane_id)) {
      working.push({ repo, name, text: task || a.terminal_title_stripped || '', pr: stage(prs.records.works.get(a.pane_id)) })
    } else {
      idle.push({ repo, name })
    }
  }

  for (const item of inbox.unsaved) {
    const section = item.done ? done : asks
    section.push({ repo: item.repo, name: itemName(item), text: itemText(item, entries), pr: stage(item.work) })
  }
  const rows = new Map<string, { row: StatusRow; work?: Work; done?: boolean; readyAt: number }>()
  for (const item of inbox.items) {
    if (inbox.isDismissing(item)) continue
    const key = rowKey(item.pane, item.done)
    const previous = rows.get(key)
    const sequences = previous?.row.inbox?.sequences ?? []
    sequences.push(item.seq)
    const readyAt = Math.max(previous?.readyAt ?? 0, item.at + DISMISS_DELAY)
    const row = {
      repo: item.repo, name: itemName(item), text: itemText(item, entries),
      inbox: { key, n: item.n, pane: item.pane, sequences, dim: readyAt > now },
    }
    rows.set(key, { row, work: item.work, done: item.done, readyAt })
  }
  let nextReady = Infinity
  for (const group of rows.values()) {
    if (group.readyAt > now) nextReady = Math.min(nextReady, group.readyAt)
    const section = group.done ? done : asks
    group.row.pr = stage(group.work)
    section.push(group.row)
  }
  const reviews: StatusRow[] = []
  for (const agent of watchers) {
    const id = matches.get(agent)
    if (id && visible.has(id)) continue
    const repo = repoName(agent, entries)
    const name = tabs.get(agent.tab_id) ?? repo
    const known = id && [...byWork.values()].find(result => result?.id === id)
    const text = known ? known.text.slice(3) : '#' + (agent.name?.match(/\d+$/)?.[0] ?? '')
    reviews.push({ repo, name, text })
  }
  const busy = new Set([...asks, ...done, ...working, ...reviews].map(row => row.repo))
  const idleNames = new Set(idle.filter(row => !busy.has(row.repo)).map(row => row.name))
  const panel: StatusPanel = {
    asks, done, working, idle: [...idleNames],
    warning: [warning, inbox.warning, inbox.dismissalWarning].filter(Boolean).join('\n'),
    reviews: reviews.filter(review => !asks.some(ask =>
      ask.repo === review.repo && ask.text.match(/#\d+/g)?.includes(review.text.match(/^#\d+/)?.[0] ?? '')
    )),
  }
  return { panel, nextReady }
}

function redraw($: EngineInterface, runtime: Runtime) {
  const write = runtime.drawQueue.then(async () => {
    const previous = await read($, status)
    const now = await $.clock.now()
    if (!runtime.timer || !runtime.panelData) return
    const { panel, nextReady } = classify(runtime.panelData, runtime.inbox, runtime.prs, now)
    runtime.readyTimer?.cancel()
    runtime.readyTimer = undefined
    if (!runtime.closed && nextReady < Infinity) {
      runtime.readyTimer = $.clock.after(nextReady - now, () => redraw($, runtime))
    }
    if (JSON.stringify(previous) !== JSON.stringify(panel)) {
      await update($, status, () => panel)
    }
  })
  runtime.drawQueue = write.catch(() => {})
  return runtime.drawQueue
}

type Runtime = {
  binary: string
  path: string
  root: string
  cwd: string
  inbox: InboxStore
  prs: PrPanel
  writer: PrWriter
  agents: Agent[]
  panelData?: PanelData
  drawQueue: Promise<void>
  readyTimer?: Timer
  paneId?: string
  resetPending: boolean
  turn: 'finished' | 'running' | 'asking'
  startingText?: string
  poll?: AbortController
  closed: boolean
  opening: boolean
  refreshing: boolean
  timer?: Timer
  retry?: Timer
  retries: number
  pendingRenames?: Set<string>
}

function renameTarget(command: string, binary: string) {
  const args = command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  const [executable, noun, verb, pane, name, ...extra] = args
    .map(arg => arg.replace(/^(['"])(.*)\1$/, '$2'))
  const variable = !args[0]?.startsWith("'") &&
    (executable === '$HERDR_BIN_PATH' || executable === '${HERDR_BIN_PATH}')
  const filename = (variable ? binary : executable)?.split('/').pop()
  if ((filename === 'herdr' || filename === binary.split('/').pop()) &&
      noun === 'agent' && verb === 'rename' &&
      name === CHIEF && extra.length === 0) return pane
}

function clearTarget(command: string, agents: Agent[]) {
  if (!command.includes('/clear')) return
  const calls = [...command.matchAll(
    /(?:^|[\s(;&|])["']?(?:[^\s"']*\/)?(?:herdr|\$HERDR_BIN_PATH|\$\{HERDR_BIN_PATH\})["']?\s+(?:agent\s+(?:prompt|send)|pane\s+(?:run|send-text))\s+("[^"]*"|'[^']*'|[^\s;&|)]+)/g,
  )]
  if (!calls.length) return
  if (calls.length !== 1) return '*'
  const target = calls[0]![1]!.replace(/^(['"])(.*)\1$/, '$2')
  if (!target || /[\s$\x60;|&*?]/.test(target) || target.startsWith('-')) return '*'
  if (target.includes(':')) return target
  const matches = agents.filter(a => a.name === target || a.pane_id === target)
  return matches.length === 1 ? matches[0]!.pane_id : '*'
}

async function open($: EngineInterface, runtime: Runtime, checkPlacement: boolean) {
  if (!runtime.timer || runtime.closed || runtime.opening) return
  runtime.opening = true
  try {
    if (checkPlacement && (await $.ui.panes()).some(p => p.id === PANE.id && p.isPlaced)) return
    if (runtime.timer && !runtime.closed) await $.ui.open(PANE)
  } catch {
    // 次の送信で再試行する。
  } finally {
    runtime.opening = false
  }
}

async function refresh($: EngineInterface, runtime: Runtime, command?: string) {
  if (command !== undefined) {
    // 同時に完了した Bash のうち、名前を付け直したペインをすべて確認する。
    runtime.pendingRenames ??= new Set()
    const target = renameTarget(command, runtime.binary)
    if (target) runtime.pendingRenames.add(target)
  }
  if (runtime.refreshing) return
  runtime.refreshing = true
  try {
    do {
      const renames = runtime.pendingRenames
      runtime.pendingRenames = undefined
      let agents: Agent[]
      let current: string
      try {
        current = await currentPane($, runtime.binary)
        runtime.paneId = current
        if (runtime.resetPending) {
          runtime.resetPending = false
          void reset($, runtime.writer, runtime.root, current)
        }
        agents = await readAgents($, runtime.binary)
      } catch {
        if (runtime.timer && runtime.panelData) {
          runtime.panelData.warning = 'herdr を読めません。表示は古い可能性があります'
          await redraw($, runtime)
        } else if (!runtime.retry && runtime.retries < 3) {
          runtime.retries++
          runtime.retry = $.clock.after(5000, () => {
            runtime.retry = undefined
            return refresh($, runtime)
          })
        }
        continue
      }

      runtime.retry?.cancel()
      runtime.retry = undefined
      runtime.retries = 0
      runtime.agents = agents
      if (!agents.some(a => a.name === CHIEF && a.pane_id === current)) {
        if (runtime.timer) {
          runtime.timer.cancel()
          runtime.timer = undefined
          runtime.readyTimer?.cancel()
          runtime.readyTimer = undefined
          runtime.panelData = undefined
          await $.ui.close({ id: PANE.id })
        }
        continue
      }

      const shouldOpen = !runtime.timer || (runtime.closed && renames?.has(current))
      if (shouldOpen) runtime.closed = false
      let entries: Entries = {}
      let warning = ''
      try {
        entries = await readEntries($, runtime.path)
      } catch {
        warning = 'panel.json を読めません'
      }
      const workers = agents.filter(a => a.agent === 'claude' && a.pane_id !== current &&
        !a.name?.startsWith('babysit-'))
      runtime.timer ??= $.clock.every(5000, () => refresh($, runtime))
      const inbox = runtime.inbox
      const tabs = await readTabs($, runtime.binary)
      const records = await readPrs($, runtime.root).catch(() => runtime.prs.records)
      await refreshInbox($, inbox, agents, workers, entries, tabs, records.works)
      const panes = new Set(agents.map(agent => agent.pane_id))
      for (const pane of records.works.keys()) {
        if (!panes.has(pane)) records.works.delete(pane)
      }
      runtime.prs.records = records
      runtime.panelData = { agents, current, entries, tabs, warning }
      void updatePanel($, runtime.prs, [...inbox.items, ...inbox.unsaved], () => runtime.closed || !runtime.timer,
        () => redraw($, runtime)).catch(() => {})
      await redraw($, runtime)
      if (shouldOpen) await open($, runtime, false)
    } while (runtime.pendingRenames)
  } catch {
    // パネルの更新に失敗してもセッションを続行する。
  } finally {
    runtime.refreshing = false
  }
}

async function currentAgent($: EngineInterface, runtime: Runtime, timeoutMs = 500) {
  if (await $.session.surface() === null || !await $.fs.exists(runtime.root)) return
  const [pane, agents] = await Promise.all([
    currentPane($, runtime.binary, timeoutMs).catch(() => runtime.paneId),
    readAgents($, runtime.binary, timeoutMs).catch(() => runtime.agents),
  ])
  if (!pane) return
  return { pane, worker: agents.find(a => a.pane_id === pane) }
}

async function currentWorker($: EngineInterface, runtime: Runtime) {
  const current = await currentAgent($, runtime)
  const worker = current?.worker
  if (worker?.name === CHIEF) return
  return current
}

async function recordWorkerFinish(
  $: EngineInterface, runtime: Runtime, answer: string, aborted: boolean, signal: AbortSignal,
) {
  const current = await currentWorker($, runtime)
  if (!current) return
  const { pane, worker } = current
  if (worker?.name?.startsWith('babysit-') && !parseAnswer(answer, false).reply) return
  const cwd = worker?.foreground_cwd || worker?.cwd || runtime.cwd
  // PRの書き込みが遅れても、完了記録の保存時間を確保する。
  const work = Promise.race([
    runtime.writer.queue.then(() => readPaneWork($, runtime.root, pane)).catch(() => undefined),
    $.clock.sleep(250, { signal }).then(() => undefined),
  ])
  return recordFinish($, runtime.root, pane, cwd, worker?.terminal_title_stripped || '', answer, aborted, signal, work)
}

async function recordWorkerReply(
  $: EngineInterface, runtime: Runtime, worker: ReturnType<typeof currentWorker>,
) {
  const at = await $.clock.now()
  const current = await worker
  if (current) await recordReply($, runtime.root, current.pane, at)
}

async function pollSequence(
  $: EngineInterface, binary: string, record: { path: string; data: { pane: string; at: number } }, signal: AbortSignal,
) {
  const deadline = record.data.at + 5000
  while (!signal.aborted) {
    await $.clock.sleep(300, { signal })
    if (signal.aborted || await $.clock.now() >= deadline) return
    const agents = await readAgents($, binary, 500).catch(() => [])
    if (signal.aborted || await $.clock.now() >= deadline) return
    const agent = agents.find(a => a.pane_id === record.data.pane)
    const seq = agent?.completion_seq
    if (seq == null || !Number.isSafeInteger(seq) || (agent?.agent_status !== 'idle' && agent?.agent_status !== 'done')) {
      continue
    }
    await attachSequence($, record, seq, signal)
    return
  }
}

async function recordWorkerClear($: EngineInterface, runtime: Runtime, pane: Promise<string | undefined>) {
  const at = await $.clock.now()
  if (await $.session.surface() === null || !await $.fs.exists(runtime.root)) return
  const [id, agents] = await Promise.all([
    pane,
    readAgents($, runtime.binary, 800).catch(() => []),
  ])
  if (!id) return
  const agent = agents.find(a => a.pane_id === id)
  if (agent?.name === CHIEF || runtime.agents.some(a => a.pane_id === id && a.name === CHIEF)) return
  const seq = agent?.completion_seq
  await recordClear($, runtime.root, id, Number.isSafeInteger(seq) ? seq : undefined, at)
}

export const register: Register = on => {
  const runtime: Runtime = {
    binary: 'herdr', root: '', path: '', cwd: '', inbox: new InboxStore('', 'herdr'),
    prs: new PrPanel(), writer: new PrWriter(),
    turn: 'finished', resetPending: false,
    agents: [], retries: 0, closed: false, opening: false, refreshing: false, drawQueue: Promise.resolve(),
  }

  on('session.start', async ($, e, next) => {
    runtime.turn = 'finished'
    runtime.startingText = undefined
    const result = await next(e)
    if (e.isInteractive) {
      try {
        if (await $.env.get('HERDR_ENV') === '1') {
          runtime.binary = await $.env.get('HERDR_BIN_PATH') || 'herdr'
          runtime.cwd = e.cwd
          runtime.root = `${await $.env.get('HOME')}/works/documents/cos`
          runtime.path = runtime.root + '/panel.json'
          if (runtime.inbox.root !== runtime.root || runtime.inbox.binary !== runtime.binary) {
            runtime.inbox = new InboxStore(runtime.root, runtime.binary)
          }
          runtime.retries = 0
          runtime.resetPending = true
          await refresh($, runtime)
        }
      } catch {
        // 環境変数を取得できない場合はパネルを無効にする。
      }
    }
    return result
  })

  on('turn.start', (_, e, next) => {
    if (e.agentId === undefined) {
      runtime.poll?.abort()
      runtime.startingText = runtime.turn === 'finished' ? e.text : undefined
      runtime.turn = 'running'
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!runtime.root || runtime.timer || e.agentId !== undefined) return next(e)
    const answer = parseAnswer(e.answer, false)
    runtime.turn = e.isAborted || e.reason === 'aborted' || e.reason === 'error' ||
      answer.reply || answer.question || answer.paused ? 'asking' : 'finished'
    runtime.startingText = undefined
    runtime.poll?.abort()
    const poll = new AbortController()
    runtime.poll = poll
    const timeout = new AbortController()
    let record: Awaited<ReturnType<typeof recordWorkerFinish>>
    try {
      record = await Promise.race([
        recordWorkerFinish($, runtime, e.answer, e.reason === 'aborted', timeout.signal),
        $.clock.sleep(1000, { signal: timeout.signal }).then(() => undefined),
      ])
    } catch {
      // 完了の記録に失敗しても応答を返す。
    } finally {
      timeout.abort()
    }
    const result = await next(e)
    if (record && !poll.signal.aborted) {
      void pollSequence($, runtime.binary, record, poll.signal).catch(() => {})
    }
    return result
  })

  on('session.end', async ($, e, next) => {
    if (!runtime.root || runtime.timer || e.reason !== 'clear') return next(e)
    const pane = currentPane($, runtime.binary, 800).catch(() => runtime.paneId)
    const cleared = reset($, runtime.writer, runtime.root, pane, true)
    const recording = recordWorkerClear($, runtime, pane).catch(() => {})
    const result = await next(e)
    await Promise.all([recording, cleared])
    return result
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const target = runtime.timer && clearTarget(e.command, runtime.agents)
    let start: number | undefined
    if (target) {
      runtime.inbox.activeClears++
      try {
        start = await $.clock.now()
        await sentClear($, runtime.inbox, target, start)
      } catch {
        // 記録に失敗してもコマンドを実行する。
      }
    }
    try {
      const result = await next(e)
      if (runtime.root && !result.deny && !result.isError && !result.result?.interrupted &&
          !result.result?.backgroundTaskId) {
        bash($, runtime.writer, runtime.root, () => currentAgent($, runtime, 5000),
          e.command, result.result?.gitOperation, e.agentId !== undefined)
      }
      if (runtime.path && e.command.includes(CHIEF)) {
        await refresh($, runtime, result.deny || result.isError ? '' : e.command)
      }
      return result
    } finally {
      if (target) {
        try {
          if (start !== undefined) await sentClear($, runtime.inbox, target, start, await $.clock.now())
        } catch {
          // コマンドの実行結果を維持する。
        } finally {
          runtime.inbox.activeClears--
        }
      }
    }
  })

  on('prompt.submit', async ($, e, next) => {
    runtime.poll?.abort()
    if (!runtime.timer) {
      if (runtime.root && e.origin.kind === 'composer' && !e.command && !e.text.startsWith('/')) {
        const worker = currentWorker($, runtime).catch(() => undefined)
        void recordWorkerReply($, runtime, worker).catch(() => {})
        // 同じ送信の turn.start が先に届いた場合は、開始前の状態を使う。
        const answering = runtime.turn !== 'finished' && (e.turnId !== undefined || runtime.startingText !== e.text)
        runtime.startingText = undefined
        prompt($, runtime.writer, runtime.root, worker, e.text, answering)
      }
      return next(e)
    }
    await open($, runtime, true)
    if (e.origin.kind === 'composer') {
      const message = await acknowledge($, runtime.inbox, e.text).catch(() => undefined)
      if (message) return next({ ...e, context: [...(e.context ?? []), message] })
    }
    return next(e)
  })

  on('ui.close', { id: PANE.id }, (_, e, next) => {
    runtime.readyTimer?.cancel()
    runtime.readyTimer = undefined
    if (e.origin.kind === 'person') runtime.closed = true
    return next(e)
  })

  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    const { tool, input, isRunning, isErrored, isInterrupted, isExpanded, output } = e.props
    if (runtime.timer && ['Read', 'Write', 'Edit'].includes(tool) &&
      isRecord(input) && input.file_path === runtime.path && output !== undefined &&
      !isRunning && !isErrored && !isInterrupted && !isExpanded) {
      const { Box } = $.ui.resolve(e)
      return <Box />
    }
    return next(e)
  })

  on('ui.render', { component: 'ToolResult' }, ($, e, next) => {
    const { tool, output, isErrored, isExpanded } = e.props
    if (runtime.timer && (tool === 'Write' || tool === 'Edit') &&
      isRecord(output) && output.filePath === runtime.path && !isErrored && !isExpanded) {
      const { Box } = $.ui.resolve(e)
      return <Box />
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE.id }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { asks, done, working, reviews, idle, warning } = await read($, status)
    const groups = [
      { title: 'あなたの番', color: 'warning', rows: asks },
      { title: '終わった', color: 'success', rows: done },
      { title: '作業中', color: '#4a9eff', rows: working },
      { title: 'レビュー待ち', color: 'inactive', rows: reviews },
    ]
    if (e.props.placement === 'inline') {
      return (
        <Box flexDirection="row">
          {groups.map(({ title, color, rows }, i) =>
            <Box flexShrink={0}>
              <Text color={color} weight={color === 'success' ? undefined : 'bold'} wrap="truncate-end">
                {i ? '  ' : ''}{title} {rows.length}
              </Text>
            </Box>
          )}
          {warning && <Box flexShrink={1}><Text color="warning" wrap="truncate-end">  {warning}</Text></Box>}
        </Box>
      )
    }
    const nameWidth = Math.floor(e.props.bodyColumns / 3)
    return (
      <Box flexDirection="column" gap={1}>
        {groups.map(({ title, color, rows }) =>
          <Box flexDirection="column">
            <Text color={color} weight={color === 'success' ? undefined : 'bold'} wrap="truncate-end">
              {title} {rows.length}
            </Text>
            {rows.map(({ name, text, inbox, pr }, i) =>
              <Box flexDirection="row" alignItems="flex-start" marginTop={i ? 1 : 0} paddingLeft={2} gap={2}>
                {inbox?.n !== undefined && <Box width={3} flexShrink={0}><Text>{inbox.n}</Text></Box>}
                <Box width={nameWidth} flexShrink={0}>
                  <Text wrap="wrap">{name.replace(/\s+/g, ' ')}</Text>
                </Box>
                <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                  <Text wrap="wrap">{text.replace(/\s+/g, ' ')}</Text>
                  {pr && <Text color="subtle" wrap="wrap">{pr}</Text>}
                </Box>
                {inbox && inbox.sequences.length > 1 &&
                  <Box flexShrink={0}><Text>ほか{inbox.sequences.length - 1}件</Text></Box>}
                {inbox && <Box flexShrink={0}>
                  <Button key={inbox.key} plain label="済" dimColor={inbox.dim} onPress={async () => {
                    if (runtime.timer) {
                      await dismiss($, runtime.inbox, inbox.pane, inbox.sequences, () => redraw($, runtime))
                    }
                  }} />
                </Box>}
              </Box>
            )}
          </Box>
        )}
        {idle.length > 0 && <Text color="subtle" wrap="wrap">用事なし  {idle.join(', ')}</Text>}
        {warning && warning.split('\n').map(line =>
          <Text color="warning" wrap="wrap">{line}</Text>
        )}
      </Box>
    )
  })
}
