import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const root = '/home/user/works/documents/cos'
const inboxPath = root + '/inbox.json'
const backup = inboxPath + '.bak'
const replied = root + '/replied/wC_p1.json'
const finished = root + '/finished/'
const cleared = root + '/cleared'
const marker = cleared + '/wC_p1.json'
const now = 1798104000000
const chief = 'wC:chief'
const first = 'wC:p1'
const second = 'wC:p2'

function worker(pane_id: string, completion_seq: number, agent_status = 'done') {
  return {
    pane_id, completion_seq, agent_status, agent: 'claude', tab_id: 'main',
    cwd: '/works/app.feature-topic', terminal_title_stripped: '図の確認',
  }
}

function item(n: number, pane: string, seq: number, reply = false) {
  return { n, pane, seq, reply, repo: 'app', text: '図を作成', at: now - 10000 }
}

function saved() {
  return {
    next: 3, seen: { [first]: 10, [second]: 20 },
    items: [item(1, first, 10), item(2, second, 20)],
  }
}

type Inbox = {
  next: number
  seen: Record<string, number>
  items: (ReturnType<typeof item> & { done?: boolean })[]
  clears?: Record<string, number>
}

function setup($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], initial?: Inbox | string) {
  const clock = mock.clock(on, { now })
  mock.env(on, { HERDR_ENV: '1', HOME: '/home/user', HERDR_BIN_PATH: '/bin/herdr' })
  const agents = [worker(first, 10), worker(second, 20, 'idle')]
  const tabs: { tab_id: string; label: string }[] = []
  const screens = new Map<string, string>()
  const reads: string[] = []
  const files = new Map<string, string>()
  if (initial !== undefined) files.set(inboxPath, typeof initial === 'string' ? initial : JSON.stringify(initial))
  const writes: string[] = []
  const commands: string[] = []
  const recorded: (Record<string, number> | undefined)[] = []
  const versions = new Map<string, number>()
  const failures = new Set<string>()
  const delays = new Map<string, number>()
  const drafts = new Map<string, string>()
  const turns: string[] = []
  const filesAtTurn: string[][] = []
  const prompts: string[] = []
  const ends: string[] = []
  const checks: number[] = []
  const lists: number[] = []
  const renames: string[][] = []
  const fileReads: string[] = []
  const inbox = (): Inbox | undefined => {
    const text = files.get(inboxPath)
    return text === undefined ? undefined : JSON.parse(text)
  }
  const result = (stdout: string, exitCode = 0) => ({ value: {
    stdout, exitCode, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
  } })
  const json = (data: unknown) => result(JSON.stringify({ result: data }))
  let current = chief
  on('process.run', async (_, e) => {
    const [, noun, verb, pane] = e.argv
    if (noun === 'pane' && verb === 'current' && pane === '--current') {
      checks.push(clock.now())
      const delay = delays.get('current')
      if (delay) await clock.sleep(delay)
      if (failures.delete('current')) return result('', 1)
      return json({ pane: { pane_id: current } })
    }
    if (noun === 'tab' && verb === 'list') {
      return failures.has('tabs') ? result('', 1) : json({ type: 'tab_list', tabs })
    }
    if (noun === 'agent' && verb === 'list') {
      lists.push(clock.now())
      const delay = delays.get('list')
      if (delay) await clock.sleep(delay)
      return json({ agents: [
        { ...worker(chief, 30, 'working'), name: 'chief-of-staff' },
        ...agents,
      ] })
    }
    if (noun === 'agent' && verb === 'get') {
      return json({ agent: agents.find(a => a.pane_id === pane) })
    }
    if (noun === 'agent' && verb === 'read' && pane && e.argv[4] === '--lines' && e.argv[5] === '40') {
      reads.push(pane)
      const delay = delays.get(pane)
      if (delay) await clock.sleep(delay)
      const answer = screens.get(pane)
      if (answer === undefined) return result('', 1)
      const draft = drafts.get(pane) ?? '作業中: 続ける'
      return result(answer + '\n\n✻ Worked for 1m\n───\n❯ ' + draft + '\n───')
    }
    throw new Error(e.argv.join(' '))
  })
  const version = (path: string) => versions.get(path) ?? (files.has(path) ? 7 : 0)
  on('fs.exists', (_, e) => ({ value: files.has(e.path) ||
    [...files.keys()].some(path => path.startsWith(e.path + '/')) }))
  on('fs.list', (_, e) => ({ value: [...files.keys()]
    .filter(path => path.startsWith(e.path + '/'))
    .map(path => ({ name: path.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: now, isLink: false })) }))
  on('fs.stat', (_, e) => {
    if (e.path === inboxPath && failures.has('stat')) throw new Error('stat失敗')
    if (!files.has(e.path)) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 1, mtimeMs: now, isLink: false, version: version(e.path) } }
  })
  on('fs.read', (_, e) => {
    fileReads.push(e.path)
    if (e.path === inboxPath && failures.has('read')) throw new Error('読み取り失敗')
    const text = files.get(e.path)
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', async (_, e) => {
    writes.push(e.path)
    const delay = delays.get(e.path)
    if (delay) await clock.sleep(delay)
    if (failures.has(e.path)) throw new Error('書き込み失敗')
    const before = version(e.path)
    if ((e.path === inboxPath || e.ifVersion !== undefined) && e.ifVersion !== before) {
      return { value: { isSet: false, version: before } }
    }
    files.set(e.path, e.text)
    versions.set(e.path, before + 1)
    return { value: { isSet: true, version: before + 1 } }
  })
  on('fs.rename', (_, e) => {
    const text = files.get(e.from)
    if (text === undefined) throw new Error('ENOENT')
    renames.push([e.from, e.to])
    files.set(e.to, text)
    versions.set(e.to, version(e.to) + 1)
    files.delete(e.from)
    return { value: undefined }
  })
  on('fs.remove', (_, e) => {
    if (failures.has('remove')) throw new Error('削除失敗')
    if (e.ifVersion !== undefined && e.ifVersion !== version(e.path)) {
      return { value: { isDeleted: false, version: version(e.path) } }
    }
    return { value: { isDeleted: files.delete(e.path), version: 0 } }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surface', () => ({ value: failures.has('surface') ? null : 'terminal' }))
  on('session.end', (_, e) => {
    ends.push(e.sessionId)
    return { sessionId: e.sessionId }
  })
  on('tool.call', { tool: 'Bash' }, async (_, e) => {
    commands.push(e.command)
    recorded.push(inbox()?.clears)
    const delay = delays.get(e.command)
    if (delay) await clock.sleep(delay)
    if (!e.command.startsWith('grep ') && !files.has(marker)) {
      files.set(marker, JSON.stringify({ pane: first, seq: 10, at: clock.now() + 60000 }))
    }
    return { result: {} }
  })
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    return { text: e.text, context: e.context }
  })
  on('turn.complete', (_, e) => {
    turns.push(e.answer)
    filesAtTurn.push([...files.keys()])
    return { text: e.answer }
  })
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))

  const move = (pane: string) => { current = pane }
  const start = async (pane = chief) => {
    current = pane
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await clock.settle()
  }
  const clear = () => $.session.end({ reason: 'clear', sessionId: 'session', resume: { id: 'session' } })
  const submit = async (text: string) => {
    const result = await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    expect(result.text).toBe(text)
    return result.context ?? []
  }
  const mount = (placement: 'dock' | 'inline' = 'dock') => $.ui.mount({
    plugin: 'herdr', component: 'Pane', requestId: 'cos-status', surface: 'terminal',
    props: {
      title: '作業状況', isFocused: false, bodyColumns: 44, placement,
      scroll: { offset: 0, bodyRows: 20 }, view: {},
    },
  })
  const draw = async (placement: 'dock' | 'inline' = 'dock') => {
    const ui = await mount(placement)
    const text = (await ui.findAll({ type: 'Text' })).map(row => row.text).join('')
    await ui.unmount()
    return text.replace(/\s+/g, '')
  }
  return {
    delays, drafts, turns, filesAtTurn, prompts, ends, checks, lists, renames, versions,
    agents, tabs, clock, screens, reads, files, fileReads, writes, commands, recorded,
    failures, inbox, start, move, clear, submit, mount, draw, toasts,
  }
}

test('タブ名でワーカーを見分け、改名とタブの終了後もペインごとに応答の全文を残す', async ($, on) => {
  const h = setup($, on)
  const third = 'wC:p3'
  h.tabs.push({ tab_id: 't1', label: 'タブ1' }, { tab_id: 't2', label: 'タブ2' })
  h.agents[0]!.tab_id = 't1'
  h.agents[1]!.tab_id = 't2'
  h.agents.push({ ...worker(third, 30), tab_id: 't1' })
  h.screens.set(first, '⏺ 図を作成')
  h.screens.set(second, '⏺ 図を更新')
  h.screens.set(third, '⏺ すべての図を確認して\n  説明文を修正しました。')
  const full = 'すべての図を確認して説明文を修正しました。'
  await h.start()
  expect(await h.draw()).toContain('あなたの番31タブ1図を作成2タブ2図を更新3タブ1' + full)
  expect(h.inbox()?.items).toMatchObject([
    { pane: first, tab: { id: 't1', label: 'タブ1' } },
    { pane: second, tab: { id: 't2', label: 'タブ2' } },
    { pane: third, tab: { id: 't1', label: 'タブ1' }, text: full },
  ])
  await h.clock.advance(10000)
  expect(h.writes).toEqual([inboxPath, backup])
  await h.submit('1 見た')
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second, third])
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('あなたの番22タブ2図を更新3タブ1' + full)

  h.tabs[0]!.label = 'タブ3'
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('3タブ3' + full)
  expect(h.inbox()?.items[1]).toMatchObject({ tab: { id: 't1', label: 'タブ3' } })
  h.agents.splice(0)
  h.tabs.splice(0)
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('あなたの番22タブ2図を更新3タブ3' + full)

  h.tabs.push({ tab_id: 't4', label: 'タブ4' })
  h.agents.push({ ...worker('wC:p4', 0, 'idle'), tab_id: 't4', cwd: '/works/repo-a' })
  h.screens.set('wC:p4', '▐▛███▜▌ Claude Code')
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('用事なしタブ4')
  h.agents[0]!.agent_status = 'working'
  h.failures.add('tabs')
  await h.clock.advance(5000)
  const panel = await h.draw()
  expect(panel).toContain('あなたの番22タブ2図を更新3タブ3' + full)
  expect(panel).toContain('作業中1repo-a図の確認')
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second, third])
})

test('宣言なしの完了を入力欄の作業中という返答案で取りこぼさない', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 図を3枚作成')
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([{ ...item(1, first, 10), text: '図を3枚作成', at: now }])
  expect(h.inbox()?.seen).toEqual({ [first]: 10 })
  expect(h.writes).toEqual([inboxPath, backup])
  expect(await h.draw()).toContain('あなたの番11app図を3枚作成')
})

test('宣言なしの応答は英語の折り返しに空白を補い、日本語はそのままつなぐ', async ($, on) => {
  const h = setup($, on)
  h.agents[1] = worker(second, 20)
  h.screens.set(first, '⏺ Fixed the bug and\n  updated the tests')
  h.screens.set(second, '⏺ 不具合を修正して\n  テストを更新しました')
  await h.start()
  expect(h.inbox()?.items.map(item => item.text)).toEqual([
    'Fixed the bug and updated the tests',
    '不具合を修正してテストを更新しました',
  ])
})

test('右寄せの残量表示と処理時間を飛ばして最後の応答の1行目を残す', async ($, on) => {
  const h = setup($, on)
  const firstLine = '/Users/me/works/app を最新の main（abc1234）に切り替えました。#38 と #39 はどちらも入っています。'
  h.screens.set(first, [
    '⏺ ' + firstLine,
    '  - 次の依頼は /clear のあとか新しい会話で始めてください。',
    '',
    '✻ Churned for 21s · done 18:59',
    ' '.repeat(85) + '5% until auto-compact',
  ].join('\n'))
  await h.start()
  expect(h.inbox()?.items.find(i => i.pane === first)?.text).toBe(firstLine)
})

test('複数行のrecapと右寄せの案内を飛ばして終わった宣言を読む', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, [
    '⏺ 図を作りました。',
    '',
    '  終わった: 図のページを作れるようになった',
    '',
    '✻ Cooked for 23s · done 18:44',
    '',
    '※ recap: html-doc と html-report を naruhodo で作るようにする作業は、PR #127 のマージと Codex 用 html-doc',
    '  の更新まで完了しています。次は、新しい版を取り込んでください。 (turn off',
    '  recaps in /config)',
    ' '.repeat(80) + 'new task? /clear to save 180.7k tokens',
  ].join('\n'))
  await h.start()
  expect(h.inbox()?.items.find(i => i.pane === first)).toMatchObject({
    done: true, text: '図のページを作れるようになった',
  })
})

test('/clear後にロゴだけならseenだけを進め、入力があればあなたの番に残す', async ($, on) => {
  const h = setup($, on)
  const logo = [
    ' ▐▛███▛█   Claude Code v2.1.352',
    '▝▜██████▀  Haiku 5.5 with medium effort · Claude Max',
    ' ▝▝   ▝▝   ~/works/site',
  ].join('\n')
  h.screens.set(first, logo)
  h.screens.set(second, logo + '\n\n❯ 図を作成')
  h.agents[1]!.terminal_title_stripped = ''
  h.agents[1]!.cwd = '/works/lib'
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.seen).toEqual({ [first]: 10, [second]: 20 })
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second])
  expect(h.reads).toEqual([first, second])
  expect(await h.draw()).toContain('用事なしapp')
  expect(await h.draw('inline')).toContain('あなたの番1終わった0')
})

test('画面の読み取り失敗と判定不能な応答でも完了を残す', async ($, on) => {
  const h = setup($, on)
  h.screens.set(second, '⏺ …')
  h.agents.push({ ...worker('wC:p3', 30), terminal_title_stripped: '' })
  await h.start()
  const items = h.inbox()?.items
  expect(items?.find(i => i.pane === first)?.text).toBe('図の確認')
  expect(items?.find(i => i.pane === second)?.text).toBe('…')
  expect(items?.find(i => i.pane === 'wC:p3')?.text).toBe('結果を確かめる')
})

test('作業中の宣言は保留し、同じタブのCodexが停止したら宣言なしの完了だけを拾う', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 作業中: 確認を続ける')
  h.screens.set(second, '⏺ 図を作成')
  const codex = { ...worker('wC:codex', 30, 'working'), agent: 'codex' }
  h.agents.push(codex)
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items ?? []).toEqual([])
  expect(h.inbox()?.seen ?? {}).toEqual({})
  expect(await h.draw()).toContain('作業中2')
  codex.agent_status = 'idle'
  await h.clock.advance(5000)
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second])
  expect(h.inbox()?.seen).toEqual({ [second]: 20 })
  expect(h.reads.sort()).toEqual([first, second])
})

test('文のある終わった宣言だけを終わったに入れ、ほかの完了はあなたの番に入れる', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 終わった: 図を\n  作成')
  h.screens.set(second, '⏺ 完了: 図を更新')
  h.agents.push(worker('wC:p3', 30), worker('wC:p4', 40), worker('wC:p5', 50), worker('wC:p6', 60))
  h.screens.set('wC:p3', '⏺ 確認待ち：実機で確認')
  h.screens.set('wC:p4', '⏺ 図を追加')
  h.screens.set('wC:p6', '⏺ 終わった:   ')
  await h.start()
  const items = h.inbox()?.items ?? []
  expect(items).toHaveLength(6)
  expect(items.filter(i => i.done)).toHaveLength(1)
  expect(items.find(i => i.pane === first)).toMatchObject({ done: true, text: '図を作成' })
  expect(items.find(i => i.pane === 'wC:p3')?.text).toBe('実機で確認')
  const panel = await h.draw()
  expect(panel).toContain('あなたの番5')
  expect(panel).toMatch(/終わった1\d+app図を作成/)
})

test('途中停止は終わったにもあなたの番にも入れず作業中に出す', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 作業中: 図を修正')
  h.screens.set(second, '⏺ 完了待ち')
  await h.start()
  expect(h.inbox()?.items ?? []).toEqual([])
  expect(h.inbox()?.seen ?? {}).toEqual({})
  expect(await h.draw()).toContain('あなたの番0終わった0作業中2')
})

test('同じペインでも区分が違えば別の番号を付けて別の行に出す', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 確認待ち: 実機で確認')
  await h.start()
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 終わった：図を作成')
  await h.clock.advance(5000)
  const panel = await h.draw()
  expect(panel).toContain('あなたの番11app実機で確認')
  expect(panel).toContain('終わった12app図を作成')
})

for (const action of ['見た', '済', '/clear']) {
  test(`同じペインの2区分から${action}で${action === '/clear' ? '両方' : '対象の行だけ'}を消す`, async ($, on) => {
    const h = setup($, on, {
      next: 3, seen: { [first]: 11 },
      items: [item(1, first, 10), { ...item(2, first, 11), done: true, text: '図を更新' }],
    })
    h.agents.splice(1)
    h.agents[0] = worker(first, 11)
    await h.start()
    if (action === '見た') {
      await h.submit('2 見た')
    } else if (action === '済') {
      const ui = await h.mount()
      const buttons = await ui.findAll({ type: 'Button', text: '済' })
      expect(buttons).toHaveLength(2)
      expect(buttons[0]?.key).not.toBe(buttons[1]?.key)
      const key = buttons[0]?.key
      if (!key) throw new Error('あなたの番の済ボタンにキーがない')
      await ui.press({ key })
      await ui.unmount()
    } else {
      h.files.set(marker, JSON.stringify({ pane: first, seq: 11, at: h.clock.now() }))
      await h.clock.advance(5000)
    }
    const remaining = action === '/clear' ? [] : [action === '見た' ? 10 : 11]
    expect(h.inbox()?.items.map(i => i.seq)).toEqual(remaining)
    expect(h.inbox()?.seen).toEqual({ [first]: 11 })
  })
}

test('終わったは再開後も開き直した後も残り、通常表示とinlineで作業中の前に出る', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 終わった: 図を作成')
  h.screens.set(second, '⏺ 完了: 図を確認')
  await h.start()
  h.agents[0] = worker(first, 10, 'working')
  await h.clock.advance(5000)
  expect(await h.draw()).toMatch(/終わった1\d+app図を作成/)
  await h.start()
  const panel = await h.draw()
  expect(panel).toMatch(/あなたの番1.*終わった1\d+app図を作成.*作業中1/)
  expect(await h.draw('inline')).toBe('あなたの番1終わった1作業中1レビュー待ち0')
})

test('セッションを開始し直しても未確認の行だけを復元し、確認済みの停止を再登録しない', async ($, on) => {
  const initial = saved()
  initial.items.shift()
  const h = setup($, on, initial)
  await h.start()
  await h.start()
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('あなたの番12app図を作成')
  expect(h.inbox()).toEqual(initial)
  expect(h.reads).toEqual([])
})

test('返事不要の完了は再開、次の完了、ペイン消滅を経ても同じ番号で残る', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 10, 'working')
  await h.start()
  const panel = await h.draw()
  expect(panel).toContain('あなたの番2')
  expect(panel).toContain('作業中1')
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 完了：図を修正')
  await h.clock.advance(5000)
  expect(await h.draw()).toContain('図を修正ほか1件')
  h.agents.shift()
  await h.clock.advance(5000)
  expect(h.inbox()?.items.filter(i => i.pane === first).sort((a, b) => a.seq - b.seq)).toEqual([
    item(1, first, 10), { ...item(1, first, 11), text: '図を修正', at: now + 5000 },
  ])
  expect(await h.draw()).toContain('あなたの番2')
})

test('再開しても返事待ちを残し、次の停止で新しい返事待ちも登録する', async ($, on) => {
  const initial = saved()
  initial.items[0] = item(1, first, 10, true)
  const h = setup($, on, initial)
  h.agents[0] = worker(first, 10, 'working')
  await h.start()
  expect(h.inbox()?.items).toEqual(initial.items)
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 返事待ち: 図を\n  確認する')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toContainEqual(initial.items[0])
  expect(h.inbox()?.items.find(i => i.pane === first && i.seq === 11)).toMatchObject({ reply: true, text: '図を確認する' })
})

test('1 見たで1だけを消し、再起動しても同じ停止を戻さない', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  const context = await h.submit('1 見た')
  expect(h.writes).toEqual([inboxPath, backup])
  expect(h.files.get(backup)).toBe(h.files.get(inboxPath))
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
  expect(context.join('')).toMatch(/1.*app|app.*1/)
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
  expect(h.inbox()?.seen).toEqual(saved().seen)
})

test('タブ名と別のリポジトリ名が重なるときは番号でだけ消し、返事にタブ名を出す', async ($, on) => {
  const initial = {
    ...saved(),
    items: [
      { ...item(1, first, 10), repo: 'repo-a', tab: { id: 't1', label: 'repo-b' } },
      { ...item(2, second, 20), repo: 'repo-b', tab: { id: 't2', label: 'タブ2' } },
    ],
  }
  const h = setup($, on, initial)
  await h.start()
  expect(await h.draw()).toContain('あなたの番21repo-b図を作成2タブ2図を作成')
  const byName = await h.submit('repo-b 見た')
  const afterName = h.inbox()?.items
  const byNumber = await h.submit('1 見た')
  expect(afterName).toEqual(initial.items)
  expect(byName.join('')).toContain('パネルからは何も消していない')
  expect(h.inbox()?.items).toEqual([initial.items[1]])
  expect(byNumber.join('')).toContain('1番 repo-b')
})

test('末尾に空白のあるタブ名が別のリポジトリ名と重なるときは見たで消さない', async ($, on) => {
  const initial = {
    ...saved(),
    items: [
      { ...item(1, first, 10), repo: 'repo-a', tab: { id: 't1', label: 'repo-b ' } },
      { ...item(2, second, 20), repo: 'repo-b' },
    ],
  }
  const h = setup($, on, initial)
  await h.start()
  const context = await h.submit('repo-b 見た')
  expect(h.inbox()?.items).toEqual(initial.items)
  expect(context.join('')).toContain('パネルからは何も消していない')
})

test('存在しない番号や修正依頼では消さず、見たいと未確認の文には説明を付けない', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  for (const text of ['1 見たい', '1 まだ見てない', '見た目を直して']) {
    expect(await h.submit(text)).toEqual([])
    expect(h.inbox()).toEqual(saved())
  }
  for (const text of ['1と9 見た', '1 見たけど直して', 'herdr:chief-of-staff の知らせ: 1 見た']) {
    const context = await h.submit(text)
    expect(h.inbox()).toEqual(saved())
    expect(context.join('')).toContain('パネルからは何も消していない')
  }
  expect(h.writes).toEqual([])
})

test('同じ番号でも登録から10秒未満の項目は見たと送っても消さない', async ($, on) => {
  const initial = saved()
  initial.items.push({ ...item(1, first, 11), at: now - 9999 })
  initial.seen[first] = 11
  const h = setup($, on, initial)
  h.agents[0] = worker(first, 11)
  await h.start()
  await h.submit('1 見た')
  expect(h.inbox()?.items).toHaveLength(2)
  expect(h.inbox()?.items).toContainEqual(item(2, second, 20))
  expect(h.inbox()?.items).toContainEqual(initial.items[2])
})

async function donePanel($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], at = now - 10000, extra?: ReturnType<typeof item>) {
  const initial: Inbox = saved()
  initial.items[0]!.at = at
  initial.items[1]!.text = '図を更新'
  if (extra) {
    initial.items.push(extra)
    initial.next++
    initial.seen[extra.pane] = extra.seq
  }
  const h = setup($, on, initial)
  await h.start()
  const ui = await h.mount()
  const buttons = await ui.findAll({ type: 'Button', text: '済' })
  const firstKey = buttons[0]?.key
  const secondKey = buttons[1]?.key
  if (!firstKey || !secondKey) throw new Error('2行分の済ボタンがない')
  const draw = async () => {
    await ui.redraw()
    return (await ui.findAll({ type: 'Text' })).map(row => row.text).join('').replace(/\s+/g, '')
  }
  return { h, ui, initial, firstKey, secondKey, draw }
}

test('済を押すと保存中に対象の行だけが消え、保存後も戻らない', async ($, on) => {
  const { h, ui, initial, firstKey, draw } = await donePanel($, on)
  try {
    h.delays.set(inboxPath, 1000)
    const pending = ui.press({ key: firstKey })
    await h.clock.settle()
    expect(h.writes).toContain(inboxPath)
    const saving = await draw()
    const before = h.inbox()
    await h.clock.advance(1000)
    await pending
    expect(before).toEqual(initial)
    expect(h.inbox()).toEqual({ ...initial, items: [initial.items[1]] })
    const savedPanel = await draw()
    for (const panel of [saving, savedPanel]) {
      expect(panel).toContain('あなたの番12app図を更新')
      expect(panel).not.toContain('図を作成')
    }
  } finally {
    await ui.unmount()
  }
})

test('済の保存に失敗した行と警告は次の更新でも残り、再試行に成功すると消える', async ($, on) => {
  const { h, ui, initial, firstKey, draw } = await donePanel($, on)
  const warning = '済を保存できませんでした。もう一度押してください'
  try {
    h.failures.add(inboxPath)
    await ui.press({ key: firstKey })
    expect(h.writes).toContain(inboxPath)
    const failed = await draw()
    expect(h.inbox()).toEqual(initial)
    h.failures.delete(inboxPath)
    await h.clock.advance(5000)
    const refreshed = await draw()
    expect(h.inbox()).toEqual(initial)
    for (const panel of [failed, refreshed]) {
      expect(panel).toContain('あなたの番21app図を作成2app図を更新')
      expect(panel).toContain(warning)
    }
    await ui.press({ key: firstKey })
    expect(h.inbox()).toEqual({ ...initial, items: [initial.items[1]] })
    const retried = await draw()
    expect(retried).toContain('あなたの番12app図を更新')
    expect(retried).not.toContain('図を作成')
    expect(retried).not.toContain(warning)
  } finally {
    await ui.unmount()
  }
})

test('未保存の完了に済を押すと2行と警告が残り、次の更新で2件を保存して警告を消す', async ($, on) => {
  const h = setup($, on)
  h.agents[1] = worker(second, 20)
  h.screens.set(first, '⏺ 図を作成')
  h.screens.set(second, '⏺ 図を更新')
  h.failures.add(inboxPath)
  await h.start()
  const rows = 'あなたの番21app図を作成2app図を更新'
  const warning = '済を保存できませんでした。もう一度押してください'
  expect(await h.draw()).toContain(rows)
  expect(h.inbox()).toBeUndefined()
  h.failures.delete(inboxPath)
  await h.clock.advance(2000)
  const ui = await h.mount()
  try {
    const buttons = await ui.findAll({ type: 'Button', text: '済' })
    expect(buttons).toHaveLength(2)
    const firstKey = buttons[0]?.key
    if (!firstKey) throw new Error('1行目の済ボタンがない')
    await ui.press({ key: firstKey })
    const draw = async () => {
      await ui.redraw()
      return (await ui.findAll({ type: 'Text' })).map(row => row.text).join('').replace(/\s+/g, '')
    }
    const afterPress = await draw()
    const beforeRefresh = h.inbox()
    await h.clock.advance(3000)
    const refreshed = await draw()
    expect(beforeRefresh).toBeUndefined()
    expect(h.inbox()?.items).toMatchObject([
      { n: 1, pane: first, seq: 10, text: '図を作成' },
      { n: 2, pane: second, seq: 20, text: '図を更新' },
    ])
    expect(refreshed).toContain(rows)
    expect(refreshed).not.toContain(warning)
    expect(afterPress).toContain(rows)
    expect(afterPress).toContain(warning)
  } finally {
    await ui.unmount()
  }
})

test('未保存の2行に1 見たを送って更新前に1行目の済を押すと2行と警告が残る', async ($, on) => {
  const h = setup($, on)
  h.agents[1] = worker(second, 20)
  h.screens.set(first, '⏺ 図を作成')
  h.screens.set(second, '⏺ 図を更新')
  h.failures.add(inboxPath)
  await h.start()
  const rows = 'あなたの番21app図を作成2app図を更新'
  expect(await h.draw()).toContain(rows)
  expect(h.inbox()).toBeUndefined()
  h.failures.delete(inboxPath)
  await h.clock.advance(2000)
  const ui = await h.mount()
  try {
    const buttons = await ui.findAll({ type: 'Button', text: '済' })
    expect(buttons).toHaveLength(2)
    const firstKey = buttons[0]?.key
    if (!firstKey) throw new Error('1行目の済ボタンがない')
    await h.submit('1 見た')
    await ui.press({ key: firstKey })
    await ui.redraw()
    const panel = (await ui.findAll({ type: 'Text' })).map(row => row.text).join('').replace(/\s+/g, '')
    expect(panel).toContain(rows)
    expect(panel).toContain('済を保存できませんでした。もう一度押してください')
  } finally {
    await ui.unmount()
  }
})

test('済を押す前に始まった更新の途中でも完了後でも消した行は戻らない', async ($, on) => {
  const { h, ui, initial, firstKey, draw } = await donePanel($, on)
  try {
    const third = 'wC:p3'
    h.agents.push(worker(third, 30))
    h.screens.set(third, '⏺ 図を追加')
    h.delays.set(third, 1000)
    await h.clock.advance(5000)
    expect(h.reads).toContain(third)
    await ui.press({ key: firstKey })
    const pressed = await draw()
    await h.clock.advance(999)
    const updating = await draw()
    expect(h.inbox()).toEqual({ ...initial, items: [initial.items[1]] })
    await h.clock.advance(1)
    const updated = await draw()
    expect(h.inbox()?.items).toEqual([
      initial.items[1], { ...item(3, third, 30), text: '図を追加', at: h.clock.now() },
    ])
    expect(updated).toContain('図を追加')
    for (const panel of [pressed, updating, updated]) {
      expect(panel).toContain('図を更新')
      expect(panel).not.toContain('図を作成')
    }
  } finally {
    await ui.unmount()
  }
})

test('1行目の済を保存中に2行目も押すと両方すぐ消え、保存後も残らない', async ($, on) => {
  const third = { ...item(3, 'wC:p3', 30), text: '図を追加' }
  const { h, ui, initial, firstKey, secondKey, draw } = await donePanel($, on, now - 10000, third)
  try {
    h.delays.set(inboxPath, 1000)
    const firstSave = ui.press({ key: firstKey })
    await h.clock.settle()
    expect(h.writes).toContain(inboxPath)
    expect(h.inbox()).toEqual(initial)
    const firstPanel = await draw()
    await h.clock.advance(400)
    const secondSave = ui.press({ key: secondKey })
    await h.clock.settle()
    const secondPanel = await draw()
    const before = h.inbox()
    await h.clock.advance(2000)
    await Promise.all([firstSave, secondSave])
    expect(before).toEqual(initial)
    expect(h.inbox()).toEqual({ ...initial, items: [third] })
    expect(firstPanel).toContain('図を更新')
    for (const panel of [firstPanel, secondPanel]) {
      expect(panel).toContain('図を追加')
      expect(panel).not.toContain('図を作成')
    }
    expect(secondPanel).not.toContain('図を更新')
  } finally {
    await ui.unmount()
  }
})

test('済の連打では次の行を残し、最後の押下から400ミリ秒後に消せる', async ($, on) => {
  const { h, ui, initial, firstKey, secondKey } = await donePanel($, on)
  try {
    await h.clock.advance(2000)
    await ui.press({ key: firstKey })
    const remaining = { ...initial, items: [initial.items[1]] }
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(200)
    await ui.press({ key: secondKey })
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(200)
    await ui.press({ key: secondKey })
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(400)
    await ui.press({ key: secondKey })
    expect(h.inbox()).toEqual({ ...initial, items: [] })
  } finally {
    await ui.unmount()
  }
})

test('済の連打でトーストが出た押下から400ミリ秒未満なら2行目を残す', async ($, on) => {
  const initial = saved()
  initial.items[1]!.at = now - 1600
  const h = setup($, on, initial)
  await h.start()
  const ui = await h.mount()
  try {
    const buttons = await ui.findAll({ type: 'Button', text: '済' })
    const firstKey = buttons[0]?.key
    const secondKey = buttons[1]?.key
    if (!firstKey || !secondKey) throw new Error('2行分の済ボタンがない')
    await ui.press({ key: firstKey })
    const remaining = { ...initial, items: [initial.items[1]] }
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(300)
    await ui.press({ key: secondKey })
    expect(h.toasts).toEqual(['出たばかりの項目です。2秒たってから押してください'])
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(150)
    await ui.press({ key: secondKey })
    expect(h.inbox()).toEqual(remaining)
    await h.clock.advance(400)
    await ui.press({ key: secondKey })
    expect(h.inbox()).toEqual({ ...initial, items: [] })
  } finally {
    await ui.unmount()
  }
})

test('済ボタンは2秒未満なら薄く押すとトーストが出て消えず、2秒で通常表示になり押すと消える', async ($, on) => {
  const { h, ui, initial, firstKey, draw } = await donePanel($, on, now)
  const message = '出たばかりの項目です。2秒たってから押してください'
  try {
    await h.clock.advance(1999)
    await ui.redraw()
    const early = await ui.findAll({ type: 'Button', text: '済' })
    expect(early).toHaveLength(2)
    expect(early.find(button => button.key === firstKey)?.props.dimColor).toBe(true)
    await ui.press({ key: firstKey })
    expect(h.inbox()).toEqual(initial)
    expect(h.toasts).toEqual([message])
    expect(await draw()).toContain('あなたの番21app図を作成2app図を更新')
    await h.clock.advance(1)
    await ui.redraw()
    const ready = await ui.findAll({ type: 'Button', text: '済' })
    expect(ready).toHaveLength(2)
    const button = ready.find(button => button.key === firstKey)
    if (!button) throw new Error('2秒後に済ボタンがない')
    expect(button.props.dimColor).not.toBe(true)
    await ui.press({ key: firstKey })
    expect(h.inbox()).toEqual({ ...initial, items: [initial.items[1]] })
    expect(h.toasts).toEqual([message])
    const panel = await draw()
    expect(panel).toContain('あなたの番12app図を更新')
    expect(panel).not.toContain('図を作成')
  } finally {
    await ui.unmount()
  }
})

test('済は描画時の項目だけを消し、同じペインの新しい完了を残す', async ($, on) => {
  const initial = saved()
  initial.items = [item(1, first, 10)]
  const h = setup($, on, initial)
  h.agents.splice(1)
  await h.start()
  const ui = await h.mount()
  const button = await ui.find({ type: 'Button', text: '済' })
  if (!button?.key) {
    await ui.unmount()
    throw new Error('済ボタンがない')
  }
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.clock.advance(5000)
  await ui.press({ key: button.key })
  await ui.unmount()
  expect(h.inbox()?.items.map(i => i.seq)).toEqual([11])
})

test('ほか1件の行で追加から2秒後に済を押すと両方消える', async ($, on) => {
  const h = setup($, on, saved())
  h.agents.splice(1)
  await h.start()
  const ui = await h.mount()
  try {
    h.agents[0] = worker(first, 11)
    h.screens.set(first, '⏺ 完了: 図を更新')
    await h.clock.advance(5000)
    expect(await ui.find({ type: 'Text', text: 'ほか1件' })).toBeDefined()
    const button = await ui.find({ type: 'Button', text: '済' })
    if (!button?.key) throw new Error('済ボタンがない')
    await h.clock.advance(2000)
    await ui.press({ key: button.key })
    expect(h.inbox()?.items.map(i => i.seq)).toEqual([20])
  } finally {
    await ui.unmount()
  }
})

for (const [kind, invalid] of [
  ['不正なJSON', '{'],
  ['型の違う項目', JSON.stringify({ ...saved(), items: [{ ...item(1, first, 10), reply: 'false' }] })],
]) {
  test(`inbox.jsonが${kind}なら書き込みを一度も試さず警告を表示する`, async ($, on) => {
    const h = setup($, on, invalid)
    await h.start()
    await h.submit('全部 見た')
    await h.clock.advance(5000)
    expect(h.writes).toEqual([])
    expect(h.files.get(inboxPath)).toBe(invalid)
    expect(await h.draw()).toContain('inbox.jsonを読めません')
  })
}

test('確認済みの保存に失敗したら行を残し、次の更新で再試行する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  h.failures.add(inboxPath)
  await h.submit('1 見た')
  expect(h.inbox()).toEqual(saved())
  expect(await h.draw()).toContain('あなたの番2')
  expect(h.writes).toContain(inboxPath)
  h.failures.delete(inboxPath)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
})

test('利用者の/clearは対象ペインの古い項目と同じ停止だけを消し、未登録の完了も抑止する', async ($, on) => {
  const initial = saved()
  initial.items.push({ ...item(1, first, 11, true), at: now - 1000 })
  initial.seen[first] = 11
  const h = setup($, on, initial)
  h.agents[0] = worker(first, 12)
  h.files.set(marker, JSON.stringify({ pane: first, seq: 12, at: now - 2000 }))
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([item(2, second, 20), initial.items[2]])
  expect(h.inbox()?.seen).toEqual({ [first]: 12, [second]: 20 })
  expect(h.files.has(marker)).toBe(false)
})

test('利用者の/clearより後の別の停止は同じペインでも残す', async ($, on) => {
  const h = setup($, on, saved())
  h.files.set(marker, JSON.stringify({ pane: first, at: now - 11000 }))
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual(saved().items)
  expect(h.files.has(marker)).toBe(false)
})

for (const [target, command] of [
  [first, 'herdr agent prompt wC:p1 /clear'],
  ['*', 'herdr agent prompt "$pane" /clear'],
] as const) {
  test(`窓口がherdrで送る/clearは宛先が${target === '*' ? '不明' : '指定済み'}でも実行前に記録し、項目を残す`, async ($, on) => {
    const h = setup($, on, saved())
    await h.start()
    await $.tool.call({ tool: 'Bash', command })
    await h.clock.advance(60000)
    expect(h.commands).toEqual([command])
    expect(h.recorded).toEqual([{ [target]: now }])
    expect(h.inbox()?.items).toEqual(saved().items)
    expect(h.files.has(marker)).toBe(false)
    expect(h.inbox()?.clears?.[target]).toBe(now)
    await h.clock.advance(5000)
    expect(h.inbox()?.clears?.[target]).toBeUndefined()
  })
}

test('壊れたclearedファイルは項目もファイルも消さない', async ($, on) => {
  const h = setup($, on, saved())
  h.files.set(marker, JSON.stringify({ pane: first, seq: 10, at: '不正な時刻' }))
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  expect(h.files.has(marker)).toBe(true)
  expect(await h.draw()).toContain('あなたの番2')
})

test('ワーカーのsession.endでclearを受けたら自分のペインと停止番号を記録する', async ($, on) => {
  const h = setup($, on, saved())
  h.files.set(root, '')
  await h.start(first)
  await h.clock.advance(5000)
  await h.clear()
  expect(h.fileReads).not.toContain(inboxPath)
  expect(h.writes).toEqual([marker])
  expect(JSON.parse(h.files.get(marker)!)).toEqual({ pane: first, seq: 10, at: now + 5000 })
  expect(h.inbox()).toEqual(saved())
})

test('複数の宣言から返事待ちを優先し、次の宣言の手前までを使う', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 完了: 図を作成\n返事待ち: 図を\n  公開しますか？\n終わった: 下書き')
  h.screens.set(second, '⏺ 確認待ち: 実機で確認\n作業中: 調整\n完了: 修正')
  await h.start()
  expect(h.inbox()?.items).toMatchObject([
    { pane: first, reply: true, text: '図を公開しますか？' },
    { pane: second, reply: false, text: '実機で確認' },
  ])
})

test('作業中で始まる質問と完了待ちで終わる質問をあなたの番に出す', async ($, on) => {
  const h = setup($, on)
  const question = '作業中のブランチに未コミットの変更があります。消してよいですか？'
  h.screens.set(first, '⏺ ' + question)
  h.screens.set(second, '⏺ 確認しますか? 現在は完了待ち')
  await h.start()
  expect(h.inbox()?.items.map(i => i.text)).toEqual([question, '確認しますか? 現在は完了待ち'])
  const panel = await h.draw()
  expect(panel).toContain('あなたの番2')
  expect(panel).toContain(question)
  expect(panel).toContain('確認しますか?現在は完了待ち')
  expect(panel).toContain('終わった0作業中0')
})

test('複数行の入力欄にある宣言を無視して直前の応答を読む', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 終わった: 図を作成')
  h.drafts.set(first, '続けてください\n返事待ち: 公開しますか？')
  await h.start()
  expect(h.inbox()?.items).toMatchObject([{ done: true, text: '図を作成' }])
})

test('同じ途中停止は59分まで作業中で、初回確認から60分であなたの番に出す', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 作業中: 図を修正')
  await h.start()
  await h.clock.advance(59 * 60000)
  expect(await h.draw()).toContain('あなたの番0終わった0作業中1')
  await h.clock.advance(55000)
  expect(h.inbox()?.items ?? []).toEqual([])
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toMatchObject([{ seq: 10, text: '止まったまま: 図を修正' }])
  expect(h.inbox()?.items[0]?.done).not.toBe(true)
  expect(await h.draw()).toContain('あなたの番1')
})

test('通知で再開して終わったと宣言しても返事待ちの質問を残す', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
  await h.start()
  h.agents[0] = worker(first, 10, 'working')
  await h.clock.advance(5000)
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 終わった: 通知を確認')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toMatchObject([
    { seq: 10, reply: true, text: '公開しますか？' },
    { seq: 11, done: true, text: '通知を確認' },
  ])
  expect(await h.draw()).toContain('あなたの番11app公開しますか？')
})

test('返事の記録で同じペインの返事時刻以前の質問だけを消す', async ($, on) => {
  const initial = saved()
  initial.items = [
    item(1, first, 7, true), item(1, first, 8),
    { ...item(1, first, 9, true), at: now - 5000 },
    { ...item(1, first, 10, true), at: now - 1000 },
    item(2, second, 20, true),
  ]
  const h = setup($, on, initial)
  await h.start()
  h.files.set(replied, JSON.stringify({ pane: first, at: now - 5000 }))
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([initial.items[1], initial.items[3], initial.items[4]])
  expect(h.files.has(replied)).toBe(false)
})

test('ワーカーは通知とスラッシュコマンドを除きcomposerの返事を記録する', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  await $.prompt.submit({ text: '通知', origin: { kind: 'task-notification' }, wait: false })
  await h.submit('/clear')
  await $.prompt.submit({
    text: '要約', command: { name: 'compact', args: '' }, origin: { kind: 'composer' }, wait: false,
  })
  await h.clock.settle()
  expect(h.writes).toEqual([])
  await h.submit('公開してください')
  await h.clock.settle()
  expect(h.writes).toEqual([replied])
  expect(JSON.parse(h.files.get(replied)!)).toEqual({ pane: first, at: now })
})

test('本体が壊れても正常なbakから復元して本体を書き直す', async ($, on) => {
  const h = setup($, on, '{')
  h.files.set(backup, JSON.stringify(saved()))
  await h.start()
  expect(h.files.get(backup)).toBe(JSON.stringify(saved()))
  expect(h.writes).toContain(inboxPath)
  expect(h.inbox()).toEqual(saved())
  expect(h.reads).toEqual([])
  expect(await h.draw()).toContain('あなたの番2')
})

test('本体とbakが壊れたら書き込まず質問と完了を番号なしで表示する', async ($, on) => {
  const h = setup($, on, '{')
  h.files.set(backup, '{"items":false}')
  h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
  h.screens.set(second, '⏺ 終わった: 図を作成')
  await h.start()
  await h.clock.advance(5000)
  expect(h.writes).toEqual([])
  const panel = await h.draw()
  expect(panel).toContain('inbox.jsonを読めません')
  expect(panel).toContain('あなたの番1app公開しますか？終わった1app図を作成')
  expect(panel).not.toContain('用事なし')
  const ui = await h.mount()
  expect(await ui.findAll({ type: 'Button', text: '済' })).toHaveLength(0)
  await ui.unmount()
})

test('権限確認で61秒待った/clearは終了の60秒後も窓口の操作として扱う', async ($, on) => {
  const h = setup($, on, saved())
  const command = 'herdr agent prompt wC:p1 /clear'
  h.delays.set(command, 61000)
  await h.start()
  const call = $.tool.call({ tool: 'Bash', command })
  await h.clock.advance(61000)
  await call
  expect(h.recorded).toEqual([{ [first]: now }])
  await h.clock.advance(64000)
  expect(h.inbox()?.items).toEqual(saved().items)
  expect(h.files.has(marker)).toBe(false)
  expect(h.inbox()?.clears?.[first]).toBeUndefined()
})

test('引用符付きHERDR_BIN_PATHの/clearを宛先のペインに記録する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  await $.tool.call({ tool: 'Bash', command: '"$HERDR_BIN_PATH" agent send wC:p1 /clear' })
  expect(h.recorded).toEqual([{ [first]: now }])
})

test('grepで/clearを検索しても窓口の操作として記録しない', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  const command = 'grep -rn "/clear" plugins/herdr'
  await $.tool.call({ tool: 'Bash', command })
  expect(h.commands).toEqual([command])
  expect(h.writes).toEqual([])
  expect(h.inbox()).toEqual(saved())
})

test('画面の読み取りを並行し、応答待ちの間も見たをすぐ処理する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  h.agents[0] = worker(first, 11)
  h.agents[1] = worker(second, 21)
  h.delays.set(first, 1000)
  h.screens.set(first, '⏺ 完了: 図を更新')
  h.screens.set(second, '⏺ 完了: 図を確認')
  await h.clock.advance(5000)
  let returned = false
  const pending = h.submit('1 見た').then(() => { returned = true })
  await h.clock.settle()
  const reads = [...h.reads]
  const items = h.inbox()?.items
  const immediate = returned
  await h.clock.advance(1000)
  await pending
  expect(immediate).toBe(true)
  expect(reads.sort()).toEqual([first, second])
  expect(items).toEqual([item(2, second, 20)])
  expect(h.inbox()?.items.map(i => i.seq).sort()).toEqual([11, 20, 21])
})

test('最初のherdrの失敗から5秒後に窓口の判定をやり直す', async ($, on) => {
  const h = setup($, on, saved())
  h.failures.add('current')
  const start = h.start()
  await h.clock.advance(5000)
  await start
  expect(h.checks).toEqual([now, now + 5000])
  expect(await h.draw()).toContain('あなたの番2')
})

function record(pane: string, at: number, answer: string, seq?: number, aborted?: boolean) {
  const path = finished + pane.replaceAll(':', '_') + '-' + at + '.json'
  const text = JSON.stringify({ pane, at, cwd: '/works/app.feature-topic', title: '図の確認', answer, seq, aborted })
  return { path, text }
}

function turn(answer: string, turnId = 'turn') {
  return { answer, turnId, durationMs: 1000, isAborted: false, reason: 'answer' as const }
}

test('登録前に返事が届いた質問だけを10秒待たずに除外する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11, 'working')
  const completion = record(first, now - 1, '完了: 図を更新')
  const question = record(first, now, '返事待ち: 公開しますか？')
  h.files.set(completion.path, completion.text)
  h.files.set(question.path, question.text)
  h.files.set(replied, JSON.stringify({ pane: first, at: now }))
  await h.start()
  expect(h.files.has(question.path)).toBe(false)
  expect(h.files.has(replied)).toBe(false)
  await h.clock.advance(10000)
  expect(h.inbox()?.items.map(i => i.text)).toEqual(['図を作成', '図を作成', '図を更新'])
})

test('途中停止から再開したワーカーの記録は10秒後に消し、60分後も登録しない', async ($, on) => {
  const h = setup($, on, saved())
  const entry = record(first, now, '作業中: 図を修正')
  h.files.set(entry.path, entry.text)
  await h.start()
  h.agents[0] = worker(first, 10, 'working')
  await h.clock.advance(5000)
  expect(h.files.has(entry.path)).toBe(true)
  await h.clock.advance(5000)
  expect(h.files.has(entry.path)).toBe(false)
  await h.clock.advance(3600000)
  expect(h.inbox()).toEqual(saved())
})

test('同じタブでCodexが作業中なら記録と画面の両方で段落全体の質問を判定する', async ($, on) => {
  const h = setup($, on)
  h.agents.push(worker('wC:p3', 30), worker('wC:p4', 40),
    { ...worker('wC:codex', 50, 'working'), agent: 'codex' })
  const completion = record(first, now, '図を作成', 10)
  const question = record(second, now, '公開の確認\n続けますか？', 20)
  h.files.set(completion.path, completion.text)
  h.files.set(question.path, question.text)
  h.screens.set(first, '⏺ 図を作成')
  h.screens.set(second, '⏺ 公開の確認\n続けますか？')
  h.screens.set('wC:p3', '⏺ 動画を作成')
  h.screens.set('wC:p4', '⏺ 動画の確認\n公開しますか?')
  await h.start()
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second, 'wC:p4'])
  expect(h.files.has(completion.path)).toBe(true)
  expect(await h.draw()).toContain('作業中2')
  h.agents[4]!.agent_status = 'idle'
  await h.clock.advance(5000)
  expect(h.inbox()?.items.map(i => i.pane)).toEqual([second, 'wC:p4', first, 'wC:p3'])
  expect(h.reads.sort()).toEqual(['wC:p3', 'wC:p4'])
})

test('ループ、環境変数、括弧、コマンド置換、timeout内のherdrも実行前に記録する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  const commands = [
    'for pane in wC:p1; do herdr agent prompt wC:p1 /clear; done',
    'HERDR_ENV=1 herdr agent send wC:p1 /clear',
    '(herdr pane run wC:p1 /clear)',
    '$(herdr pane send-text wC:p1 /clear)',
    'timeout 5 herdr agent prompt wC:p1 /clear',
  ]
  for (const command of commands) {
    await $.tool.call({ tool: 'Bash', command })
    expect(h.recorded.at(-1)).toEqual({ [first]: now })
    await h.clock.advance(60000)
    expect(h.inbox()?.items).toEqual(saved().items)
  }
})

test('完了時の一覧からcwdとタイトルを更新し、改名された見張り役と窓口の完了は記録しない', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  h.agents[0] = { ...worker(first, 11), cwd: '/works/new', terminal_title_stripped: '新しい作業' }
  await $.turn.complete(turn('図を作成'))
  const entry = record(first, now, '図を作成')
  expect(JSON.parse(h.files.get(entry.path)!)).toMatchObject({ cwd: '/works/new', title: '新しい作業' })
  for (const name of ['babysit-126', 'chief-of-staff']) {
    const renamed = { ...worker(first, 12), name }
    h.agents[0] = renamed
    await $.turn.complete(turn('通知', name))
  }
  expect(h.writes).toEqual([entry.path])
})

test('見張り役の返事待ちは次の確認後もあなたの番に残り、利用者が返事を送ると消える', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  const watcher = { ...worker(first, 10), name: 'babysit-42' }
  h.agents.splice(0, 2, watcher)
  h.tabs.push({ tab_id: 'main', label: '開発' })
  await h.start(first)
  await $.turn.complete(turn('返事待ち: #42 公開を確認してください'))
  await h.clock.advance(300)
  await h.start()
  expect(await h.draw()).toContain('あなたの番1')
  expect(h.inbox()?.items).toMatchObject([{
    pane: first, seq: 10, reply: true, tab: { id: 'main', label: '開発' },
  }])

  await h.start(first)
  watcher.completion_seq = 11
  await $.turn.complete(turn('変化なし', 'next'))
  await h.clock.advance(300)
  await h.start()
  expect(await h.draw()).toContain('あなたの番1')
  expect(h.inbox()?.items).toHaveLength(1)
  expect(h.reads).toEqual([])

  await h.start(first)
  await h.submit('公開してください')
  await h.clock.settle()
  await h.start()
  expect(h.inbox()?.items).toEqual([])
  expect(await h.draw()).not.toContain('あなたの番1')
})

test('取り直しの間に返事待ちから再開した完了を10秒後に負のseqで登録する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  h.agents[0] = worker(first, 11, 'working')
  const entry = record(first, now, '返事待ち: 公開しますか？')
  h.files.set(entry.path, entry.text)
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  expect(h.files.has(entry.path)).toBe(true)
  await h.clock.advance(5000)
  expect(h.inbox()?.items[2]).toMatchObject({
    pane: first, reply: true, text: '公開しますか？', at: now + 10000,
  })
  expect(h.inbox()!.items[2]!.seq).toBeLessThan(0)
  expect(h.inbox()?.seen).toEqual(saved().seen)
  expect(h.files.has(entry.path)).toBe(false)
})

test('窓口を閉じていた間の2回の完了を時刻順に登録し、最後だけ停止番号を使う', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  const older = record(first, now - 30000, '返事待ち: 公開しますか？')
  const newer = record(first, now - 20000, '終わった: 図を作成', 10)
  h.files.set(newer.path, newer.text)
  h.files.set(older.path, older.text)
  h.screens.set(first, '⏺ 終わった: 図を作成')
  await h.start()
  expect(h.inbox()?.items).toMatchObject([
    { pane: first, reply: true, text: '公開しますか？', at: now },
    { pane: first, seq: 10, done: true, text: '図を作成', at: now },
  ])
  expect(h.inbox()!.items[0]!.seq).toBeLessThan(0)
  expect(h.inbox()?.seen).toEqual({ [first]: 10 })
  expect(h.reads).toEqual([])
  expect(h.files.has(older.path)).toBe(false)
  expect(h.files.has(newer.path)).toBe(false)
})

test('閉じたペインの完了も重複しない負のseqで登録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(0)
  for (const pane of [first, second]) {
    const entry = record(pane, now - 20000, '完了: 図を更新')
    h.files.set(entry.path, entry.text)
  }
  await h.start()
  expect(h.inbox()?.items).toHaveLength(2)
  const sequences = h.inbox()!.items.map(i => i.seq)
  expect(sequences[0]).toBeLessThan(0)
  expect(sequences[1]).toBeLessThan(0)
  expect(sequences[0]).not.toBe(sequences[1])
  expect(h.inbox()?.seen).toEqual({})
  expect(await h.draw()).toContain('あなたの番2')
})

test('記録の停止番号が一致したら画面を読まず記録の区分で1件だけ登録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  const entry = record(first, now, '返事待ち: 公開しますか？', 10)
  h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 終わった: **公開しますか**')
  await h.start()
  await h.clock.advance(15000)
  expect(h.inbox()?.items).toMatchObject([{ pane: first, seq: 10, reply: true, text: '公開しますか？' }])
  expect(h.inbox()?.seen).toEqual({ [first]: 10 })
  expect(h.reads).toEqual([])
  expect(h.files.has(entry.path)).toBe(false)
})

test('停止番号が一致する記録がない停止だけを画面から登録する', async ($, on) => {
  const h = setup($, on)
  const entry = record(first, now, '終わった: 図を作成', 10)
  h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 終わった: 図を作成')
  h.screens.set(second, '⏺ 確認待ち: 実機で確認')
  await h.start()
  expect(h.reads).toEqual([second])
  expect(h.inbox()?.items).toHaveLength(2)
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: second, seq: 20, text: '実機で確認' }))
})

test('保存に失敗したらfinishedを残し、再試行で1件だけ登録してから消す', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const entry = record(first, now, '終わった: 図を更新', 11)
  h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 終わった: 図を更新')
  h.failures.add(inboxPath)
  await h.start()
  expect(h.writes).toContain(inboxPath)
  expect(h.inbox()).toEqual(saved())
  expect(h.files.get(entry.path)).toBe(entry.text)
  h.failures.delete(inboxPath)
  await h.clock.advance(5000)
  expect(h.inbox()?.items.filter(i => i.seq === 11)).toMatchObject([{ done: true, text: '図を更新' }])
  expect(h.files.has(entry.path)).toBe(false)
})

test('99番号が使用中でも100件目を保存する', async ($, on) => {
  const items = Array.from({ length: 99 }, (_, i) => item(i + 1, 'wC:old' + i, i + 1))
  const initial = { next: 1, items, seen: Object.fromEntries(items.map(i => [i.pane, i.seq])) }
  const h = setup($, on, initial)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.start()
  expect(h.inbox()?.items).toHaveLength(100)
  expect(h.inbox()?.items[99]).toMatchObject({ n: 100, pane: first, text: '図を更新' })
  expect(h.inbox()?.seen[first]).toBe(10)
})

test('ワーカーは応答末尾4000字を次のhookより先に記録し同時刻の完了も上書きしない', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  const answer = '図'.repeat(4001) + '完了'
  expect(await $.turn.complete(turn(answer))).toMatchObject({ text: answer })
  await $.turn.complete(turn('返事待ち: 公開しますか？', 'turn2'))
  const older = record(first, now, answer.slice(-4000))
  const newer = record(first, now + 1, '返事待ち: 公開しますか？')
  expect(h.filesAtTurn[0]).toContain(older.path)
  expect(h.filesAtTurn[1]).toContain(newer.path)
  for (const entry of [older, newer]) {
    expect(JSON.parse(h.files.get(entry.path)!)).toMatchObject(JSON.parse(entry.text))
  }
})

test('cosがなければ子エージェントとabortedの完了は記録しない', async ($, on) => {
  const h = setup($, on)
  await h.start(first)
  await $.turn.complete({ ...turn('子の応答'), agentId: 'child' })
  await $.turn.complete({ ...turn('中断', 'turn2'), isAborted: true, reason: 'aborted' })
  await h.clock.settle()
  expect(h.turns).toEqual(['子の応答', '中断'])
  expect(h.writes).toEqual([])
})

test('画面のないセッションでは完了も返事もclearも記録しない', async ($, on) => {
  const h = setup($, on)
  h.failures.add('surface')
  h.files.set(root, '')
  await h.start(first)
  await $.turn.complete(turn('完了'))
  await h.submit('公開してください')
  await h.clear()
  await h.clock.settle()
  expect(h.writes).toEqual([])
})

test('窓口自身の完了と返事は記録しない', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  await $.turn.complete(turn('完了'))
  await h.submit('公開してください')
  await h.clock.settle()
  expect(h.writes).toEqual([])
})

test('ワーカーの書き込みが失敗してもturn.completeとprompt.submitの結果を返す', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  const entry = record(first, now, '図を作成')
  h.failures.add(entry.path)
  h.failures.add(replied)
  expect(await $.turn.complete(turn('図を作成'))).toMatchObject({ text: '図を作成' })
  expect(await $.prompt.submit({
    text: '公開してください', origin: { kind: 'composer' }, wait: false, context: ['補足'],
  })).toMatchObject({ text: '公開してください', context: ['補足'] })
  await h.clock.settle()
  expect(h.turns).toEqual(['図を作成'])
  expect(h.prompts).toEqual(['公開してください'])
  expect(h.writes).toEqual([entry.path, replied])
})

test('返事の保存を待たずにprompt.submitを続行する', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  h.delays.set(replied, 1000)
  const pending = h.submit('公開してください')
  await h.clock.settle()
  const sent = [...h.prompts]
  await h.clock.advance(1000)
  await pending
  expect(sent).toEqual(['公開してください'])
  expect(h.files.has(replied)).toBe(true)
})

test('session.endはclearの記録と並行して次のhookへ進む', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  h.delays.set(marker, 500)
  const pending = h.clear()
  await h.clock.settle()
  const ended = [...h.ends]
  await h.clock.advance(500)
  await pending
  expect(ended).toEqual(['session'])
  expect(h.files.has(marker)).toBe(true)
})

test('完了の保存が1秒で終わらなくても元の応答を渡す', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  const entry = record(first, now, '図を作成')
  h.delays.set(entry.path, 2000)
  const pending = $.turn.complete(turn('図を作成'))
  await h.clock.advance(1000)
  const forwarded = [...h.turns]
  await h.clock.advance(1000)
  expect(await pending).toMatchObject({ text: '図を作成' })
  expect(h.writes).toContain(entry.path)
  expect(forwarded).toEqual(['図を作成'])
})

test('実行中の/clearは終了までclearedを処理しない', async ($, on) => {
  const h = setup($, on, saved())
  const command = 'herdr agent prompt wC:p1 /clear'
  h.delays.set(command, 61000)
  await h.start()
  const pending = $.tool.call({ tool: 'Bash', command })
  await h.clock.advance(55000)
  h.files.set(marker, JSON.stringify({ pane: first, seq: 10, at: h.clock.now() }))
  await h.clock.advance(5000)
  const waiting = h.files.has(marker)
  await h.clock.advance(1000)
  await pending
  expect(waiting).toBe(true)
  expect(h.inbox()?.items).toEqual(saved().items)
})

test('返事の反映に失敗したらrepliedを残し、保存できたら消す', async ($, on) => {
  const initial = saved()
  initial.items[0] = item(1, first, 10, true)
  const h = setup($, on, initial)
  await h.start()
  h.files.set(replied, JSON.stringify({ pane: first, at: now }))
  h.failures.add(inboxPath)
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(initial)
  expect(h.files.has(replied)).toBe(true)
  h.failures.delete(inboxPath)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([initial.items[1]])
  expect(h.files.has(replied)).toBe(false)
})

test('壊れたfinishedは警告を出して残し、正常な記録は登録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(0)
  const invalid = record(first, now, '完了')
  const valid = record(second, now - 10000, '完了: 図を更新')
  h.files.set(invalid.path, '{')
  h.files.set(valid.path, valid.text)
  await h.start()
  expect(h.files.get(invalid.path)).toBe('{')
  expect(h.files.has(valid.path)).toBe(false)
  expect(h.inbox()?.items).toMatchObject([{ pane: second, text: '図を更新' }])
  expect(await h.draw()).toMatch(/finished|完了記録|完了の記録/)
})

test('利用者のclearより後の完了だけをfinishedから登録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(0)
  const older = record(first, now - 30000, '完了: 古い図')
  const newer = record(first, now - 20000, '完了: 新しい図')
  h.files.set(older.path, older.text)
  h.files.set(newer.path, newer.text)
  h.files.set(marker, JSON.stringify({ pane: first, at: now - 30000 }))
  await h.start()
  expect(h.inbox()?.items).toMatchObject([{ pane: first, text: '新しい図' }])
  expect(h.files.has(older.path)).toBe(false)
  expect(h.files.has(newer.path)).toBe(false)
})

test('999番号が使用中でも1000件目を番号なしで保存する', async ($, on) => {
  const items = Array.from({ length: 999 }, (_, i) => item(i + 1, 'wC:old' + i, i + 1))
  const initial = { next: 1, items, seen: Object.fromEntries(items.map(i => [i.pane, i.seq])) }
  const h = setup($, on, initial)
  h.agents.splice(1)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.start()
  expect(h.writes).toContain(inboxPath)
  expect(h.inbox()?.items).toHaveLength(1000)
  expect(h.inbox()?.items[999]).toMatchObject({ pane: first, text: '図を更新' })
  expect(h.inbox()?.items[999]?.n == null).toBe(true)
})

const clearRecord = (pane: string, at: number, seq: number) => JSON.stringify({ pane, seq, at })

test('宛先不明の/clearが2回続くと最初の開始から最後の終了の60秒後まで保護する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  await h.clock.advance(1000)
  h.files.set(marker, clearRecord(first, h.clock.now() + 500, 10))
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt "$a" /clear' })
  await h.clock.advance(2000)
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt "$b" /clear' })
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual(saved().items)
  expect(h.inbox()?.clears?.['*']).toBe(now + 1000)
  await h.clock.advance(54000)
  expect(h.inbox()?.clears?.['*']).toBe(now + 1000)
  await h.clock.advance(5000)
  expect(h.inbox()?.clears?.['*']).toBeUndefined()
})

test('宛先不明の/clearが1回でも項目と窓口の記録を残す', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  await h.clock.advance(1000)
  h.files.set(marker, clearRecord(first, h.clock.now() + 500, 10))
  await $.tool.call({ tool: 'Bash', command: 'herdr agent prompt "$a" /clear' })
  await h.clock.advance(7000)
  expect(h.inbox()?.items).toEqual(saved().items)
  expect(h.inbox()?.clears?.['*']).toBe(now + 1000)
})

test('Codex待ちと判定した宣言なしの停止はワーカーの再開後に登録しない', async ($, on) => {
  const h = setup($, on, saved())
  const codex = { ...worker('wC:codex', 50, 'working'), agent: 'codex' }
  h.agents.push(codex)
  h.agents[0] = worker(first, 11)
  const e = record(first, now, 'Codex に実装を頼みました。終わったら差分を確かめます。', 11)
  h.screens.set(first, '⏺ Codex に実装を頼みました。終わったら差分を確かめます。')
  h.files.set(e.path, e.text)
  await h.start()
  await h.clock.advance(20000)
  expect(h.inbox()?.items).toHaveLength(2)
  h.agents[0] = worker(first, 11, 'working')
  codex.agent_status = 'idle'
  await h.clock.advance(15000)
  expect(h.inbox()?.items).toEqual(saved().items)
  expect(h.files.has(e.path)).toBe(false)
})

test('別のペインの画面を読んでいる間に届いた返事を停止時刻で照合する', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  h.agents[0] = worker(first, 11)
  h.agents[1] = worker(second, 21)
  h.screens.set(second, '⏺ 完了: 図')
  h.delays.set(second, 3000)
  const e = record(first, now + 4000, '返事待ち: 公開しますか？', 11)
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
  await h.clock.advance(5000)
  await h.clock.advance(1000)
  h.files.set(replied, JSON.stringify({ pane: first, at: h.clock.now() }))
  h.agents[0] = worker(first, 11, 'working')
  await h.clock.advance(20000)
  expect(h.inbox()?.items.some(i => i.reply)).toBe(false)
  expect(h.inbox()?.seen[second]).toBe(21)
})

test('working中に登録した番号のない完了と後の停止は同じ文でも別々に残す', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 10, 'working')
  const e = record(first, now, '完了: 図を更新')
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.start()
  await h.clock.advance(15000)
  h.agents[0] = worker(first, 11)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(4)
  expect(h.inbox()?.items[2]).toMatchObject({ stoppedAt: now, text: '図を更新' })
  expect(h.inbox()?.items[2]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[3]).toMatchObject({ seq: 11, text: '図を更新' })
  expect(h.inbox()?.seen[first]).toBe(11)
})

test('古い完了記録と画面にだけある新しい質問を別々に登録する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 12)
  const e = record(first, now - 60000, '終わった: 図を更新')
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 返事待ち: 本番に出しますか？')
  await h.start()
  await h.clock.advance(30000)
  expect(h.inbox()?.items).toHaveLength(4)
  expect(h.inbox()?.items[2]).toMatchObject({ done: true, text: '図を更新', stoppedAt: now - 60000 })
  expect(h.inbox()?.items[2]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[3]).toMatchObject({ seq: 12, reply: true, text: '本番に出しますか？' })
  expect(h.inbox()?.seen[first]).toBe(12)
})

test('返事済みの質問を除外しても別の質問の停止番号を先に進めない', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 12)
  const e = record(first, now - 60000, '返事待ち: 公開しますか？')
  h.files.set(e.path, e.text)
  h.files.set(replied, JSON.stringify({ pane: first, at: now - 50000 }))
  h.screens.set(first, '⏺ 返事待ち: 本番に出しますか？')
  await h.start()
  await h.clock.advance(30000)
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.inbox()?.items[2]).toMatchObject({ seq: 12, reply: true, text: '本番に出しますか？' })
})

test('保存中に終わった/clearの終了時刻を次の保存に引き継ぐ', async ($, on) => {
  const h = setup($, on, saved())
  const command = 'herdr agent prompt wC:p1 /clear'
  h.delays.set(command, 61500)
  h.files.set(marker, '{')
  await h.start()
  const pending = $.tool.call({ tool: 'Bash', command })
  await h.clock.advance(59000)
  h.delays.set(inboxPath, 2000)
  h.agents[1] = worker(second, 21)
  h.screens.set(second, '⏺ 完了: 図')
  await h.clock.advance(2400)
  h.files.set(marker, clearRecord(first, now + 61400, 10))
  await h.clock.advance(5000)
  await pending
  h.delays.delete(inboxPath)
  await h.clock.advance(10000)
  expect(h.inbox()?.items.some(i => i.pane === first)).toBe(true)
  expect(h.inbox()?.clears?.[first]).toBe(now)
  expect(h.files.has(marker)).toBe(false)
})

test('bakからの復元で稼働中に戻ったワーカーの完了も残す', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const e = record(first, now, '返事待ち: 公開しますか？', 11)
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
  await h.start()
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.files.get(backup)).toBe(h.files.get(inboxPath))
  h.agents[0] = worker(first, 11, 'working')
  h.files.set(inboxPath, '{')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(3)
})

test('一時的な読み取り失敗では正常なinboxを古いbakで上書きしない', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  await h.submit('1 見た')
  h.files.set(backup, JSON.stringify(saved()))
  h.writes.length = 0
  h.failures.add('read')
  await h.clock.advance(5000)
  expect(h.writes).toEqual([])
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
  h.failures.delete('read')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
})

test('途中停止のあとに別の停止が見えたら古い記録を捨てて質問を登録する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const e = record(first, now, '作業中: Codex の完了', 11)
  h.screens.set(first, '⏺ 作業中: Codex の完了')
  h.files.set(e.path, e.text)
  await h.start()
  await h.clock.advance(20000)
  h.agents[0] = worker(first, 12)
  h.screens.set(first, '⏺ 返事待ち: 本番に出しますか？')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.inbox()?.items[2]).toMatchObject({ seq: 12, reply: true, text: '本番に出しますか？' })
  expect(h.files.has(e.path)).toBe(false)
})

test('ペインを別のワークスペースへ移したあとの完了と返事は移動先に記録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.files.set(root, '')
  await h.start(first)
  h.move('wD:p9')
  h.agents[0] = worker('wD:p9', 11)
  await $.turn.complete(turn('返事待ち: 公開しますか？'))
  await h.submit('公開してください')
  await h.clock.settle()
  const entry = record('wD:p9', now, '返事待ち: 公開しますか？')
  expect(h.files.get(entry.path)).toBe(entry.text)
  expect(h.files.get(root + '/replied/wD_p9.json')).toBe(JSON.stringify({ pane: 'wD:p9', at: now }))
  expect(h.files.has(replied)).toBe(false)
})

test('移動前のペインへの返事は移動先の質問を消さない', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.agents[0] = worker('wD:p9', 11)
  h.screens.set('wD:p9', '⏺ 返事待ち: 公開しますか？')
  const e = record(first, now, '返事待ち: 公開しますか？')
  h.files.set(e.path, e.text)
  await h.start()
  h.files.set(replied, JSON.stringify({ pane: first, at: now + 1000 }))
  h.agents[0] = worker('wD:p9', 11, 'working')
  await h.clock.advance(10000)
  expect(h.inbox()?.items).toMatchObject([{ pane: 'wD:p9', seq: 11, reply: true }])
})

test('cosがあるときは中断したメインの完了を記録し、子エージェントは除く', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  await $.turn.complete({ ...turn('子の応答'), agentId: 'child' })
  await $.turn.complete({ ...turn('中断', 'turn2'), isAborted: true, reason: 'aborted' })
  const entry = record(first, now, '中断', undefined, true)
  expect(h.writes).toEqual([entry.path])
  expect(h.files.get(entry.path)).toBe(entry.text)
  await h.clock.advance(300)
  expect(JSON.parse(h.files.get(entry.path)!)).toEqual(JSON.parse(record(first, now, '中断', 10, true).text))
})

test('cosがなければワーカーの完了、返事、clearを記録しない', async ($, on) => {
  const h = setup($, on)
  await h.start(first)
  await $.turn.complete(turn('図を作成'))
  await h.submit('公開してください')
  await h.clear()
  await h.clock.settle()
  expect(h.writes).toEqual([])
})

test('statの失敗ではbakを使わず、次の取り直しで保存する', async ($, on) => {
  const h = setup($, on, saved())
  h.files.set(backup, JSON.stringify({ ...saved(), items: [] }))
  h.failures.add('stat')
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.start()
  expect(h.writes).toEqual([])
  expect(h.inbox()).toEqual(saved())
  h.failures.delete('stat')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.files.get(backup)).toBe(h.files.get(inboxPath))
})

test('bakの保存に失敗したら記録を残し、再試行で重複なく消す', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 完了: 図を更新')
  const entry = record(first, now, '完了: 図を更新', 11)
  h.files.set(entry.path, entry.text)
  h.failures.add(backup)
  await h.start()
  expect(h.inbox()?.seen[first]).toBe(11)
  expect(h.files.has(entry.path)).toBe(true)
  h.failures.delete(backup)
  await h.clock.advance(5000)
  expect(h.files.get(backup)).toBe(h.files.get(inboxPath))
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.files.has(entry.path)).toBe(false)
})

test('画面を読めない停止は過去の完了と分けて登録する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const entry = record(first, now, '終わった: 図を更新', 10)
  h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.inbox()?.items).toHaveLength(4)
  expect(h.inbox()?.items[2]).toMatchObject({ done: true, text: '図を更新', stoppedAt: now })
  expect(h.inbox()?.items[2]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[3]).toMatchObject({ seq: 11, text: '図の確認' })
  expect(h.inbox()?.items[3]).not.toHaveProperty('stoppedAt')
})

test('登録時刻より前の利用者のclearは停止時刻以前の完了だけを消す', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(0)
  for (const at of [now - 20000, now - 10000]) {
    const entry = record(first, at, '完了: 図を更新')
    h.files.set(entry.path, entry.text)
  }
  await h.start()
  expect(h.inbox()?.items.map(i => i.at)).toEqual([now, now])
  h.files.set(marker, clearRecord(first, now - 20000, 12))
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toMatchObject([{ stoppedAt: now - 10000 }])
  expect(h.files.has(marker)).toBe(false)
})

test('返事の時刻はペインの取得前に取り、送信後の質問を返事済みにしない', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  h.delays.set('current', 300)
  await h.submit('ついでに図も直して')
  await h.clock.advance(100)
  h.delays.set('current', 50)
  const done = $.turn.complete(turn('返事待ち: 本番に出しますか？'))
  await h.clock.advance(1000)
  await done
  const rep = JSON.parse(h.files.get(replied)!)
  const fin = [...h.files.keys()].filter(p => p.startsWith(finished))
  expect(rep.at).toBe(now)
  expect(fin).toEqual([record(first, now + 150, '返事待ち: 本番に出しますか？').path])
})

for (const [name, answer, screen] of [
  ['link', '終わった: [#126](https://github.com/a/b/pull/126) を直した', '⏺ 終わった: #126 を直した'],
  ['fence', '次を実行してください\n\n```bash\nnpm run dev\n```', '⏺ 次を実行してください\n\n  npm run dev'],
  ['table', '結果\n\n| 名前 | 値 |\n|---|---|\n| a | 1 |', '⏺ 結果\n\n  ┌──────┬────┐\n  │ 名前 │ 値 │\n  ├──────┼────┤\n  │ a    │ 1  │\n  └──────┴────┘'],
  ['esc', '図を作って', '⏺ 図を作って\n  ⎿  Interrupted · What should Claude do instead?'],
  ['esc-empty', '', '❯ 図を作って\n\n  ⎿  Interrupted · What should Claude do instead?'],
] as const) {
  test('停止番号が一致すれば画面の表記が違っても記録を使う ' + name, async ($, on) => {
    const h = setup($, on)
    h.agents.splice(1)
    const aborted = name.startsWith('esc')
    const e = record(first, now, answer, 10, aborted || undefined)
    h.files.set(e.path, e.text)
    h.screens.set(first, screen)
    await h.start()
    await h.clock.advance(20000)
    expect(h.inbox()?.seen).toEqual({ [first]: 10 })
    expect(h.reads).toEqual([])
    expect(h.files.has(e.path)).toBe(false)
    if (aborted) expect(h.inbox()?.items).toEqual([])
    else expect(h.inbox()?.items).toMatchObject([{ seq: 10, stoppedAt: now }])
  })
}

test('Codex待ちの記録が画面と表記違いでもあなたの番に入れない', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.agents.push({ ...worker('wC:codex', 50, 'working'), agent: 'codex' })
  const e = record(first, now, 'Codex に [#126](https://github.com/a/b/pull/126) の修正を頼みました。', 10)
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ Codex に #126 の修正を頼みました。')
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items ?? []).toEqual([])
  expect(h.reads).toEqual([])
  expect(h.files.has(e.path)).toBe(true)
  expect(await h.draw('inline')).toContain('作業中1')
})

test('折り返した長い文でも番号のない記録と画面の停止は別々に登録する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 10, 'working')
  const e = record(first, now, '一覧の図を更新し、動画の書き出しと公開の手順も直しました。実機で確かめてください。')
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 一覧の図を更新し、動画の書き出しと公開の\n  手順も直しました。実機で確かめてください。')
  await h.start()
  await h.clock.advance(15000)
  h.agents[0] = worker(first, 11)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(4)
  expect(h.inbox()?.items[2]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[3]?.seq).toBe(11)
})

test('古い完了の文で始まる新しい質問を残す', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.agents[0] = worker(first, 12)
  const e = record(first, now - 60000, '終わった: 図を更新', 11)
  h.files.set(e.path, e.text)
  h.screens.set(first, '⏺ 返事待ち: 図を更新した版を本番に出しますか？')
  await h.start()
  await h.clock.advance(30000)
  expect(h.inbox()?.items).toMatchObject([
    { done: true, text: '図を更新', stoppedAt: now - 60000 },
    { seq: 12, reply: true, text: '図を更新した版を本番に出しますか？' },
  ])
  expect(h.inbox()?.items[0]?.seq).toBeLessThan(0)
  expect(h.reads).toEqual([first])
})

test('窓口の開き直し後もCodex待ちの記録を登録しない', async ($, on) => {
  const h = setup($, on, saved())
  const codex = { ...worker('wC:codex', 50, 'working'), agent: 'codex' }
  h.agents.push(codex)
  h.agents[0] = worker(first, 11)
  const e = record(first, now, 'Codex に実装を頼みました。', 11)
  h.screens.set(first, '⏺ Codex に実装を頼みました。')
  h.files.set(e.path, e.text)
  await h.start()
  expect(h.inbox()?.items).toHaveLength(2)
  await h.start()
  await h.clock.advance(20000)
  expect(h.files.has(e.path)).toBe(true)
  expect(h.reads).toEqual([])
  expect(h.inbox()?.items).toEqual(saved().items)
})

test('番号がない最新の記録と画面は10秒待ち、同じ文でも別々に登録する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  const entry = record(first, now, '完了: 図を更新')
  h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 完了: 図を更新')
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()?.items ?? []).toEqual([])
  expect(h.reads).toEqual([])
  expect(h.files.has(entry.path)).toBe(true)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(2)
  expect(h.inbox()?.items[0]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[1]?.seq).toBe(10)
  expect(h.reads).toEqual([first])
})

test('応答を渡した後に300ミリ秒ごとに停止を確認し、一時ファイルをrenameする', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  h.agents[0] = worker(first, 10, 'working')
  await h.start(first)
  await $.turn.complete(turn('図を作成'))
  const entry = record(first, now, '図を作成')
  expect(h.filesAtTurn[0]).toContain(entry.path)
  expect(h.files.get(entry.path)).toBe(entry.text)
  await h.clock.advance(300)
  expect(h.files.get(entry.path)).toBe(entry.text)
  h.agents[0] = worker(first, 11)
  await h.clock.advance(300)
  expect(h.lists.slice(-2)).toEqual([now + 300, now + 600])
  expect(h.files.get(entry.path)).toBe(record(first, now, '図を作成', 11).text)
  expect(h.renames).toHaveLength(1)
  expect(h.renames[0]?.[0]).toMatch(/\/finished\/[^/]+\.tmp$/)
  expect(h.renames[0]?.[1]).toBe(entry.path)
  expect(h.files.has(h.renames[0]![0]!)).toBe(false)
})

for (const event of ['turn.start', 'prompt.submit'] as const) {
  test(event + 'の後に返った一覧から次の停止番号を付けない', async ($, on) => {
    const h = setup($, on)
    h.files.set(root, '')
    await h.start(first)
    await $.turn.complete(turn('図を作成'))
    const entry = record(first, now, '図を作成')
    h.delays.set('list', 400)
    await h.clock.advance(300)
    expect(h.lists.at(-1)).toBe(now + 300)
    if (event === 'turn.start') await $.turn.start({ turnId: 'next', text: '続き' })
    else await h.submit('続き')
    h.agents[0] = worker(first, 11)
    await h.clock.advance(1000)
    expect(h.files.get(entry.path)).toBe(entry.text)
    expect(h.renames).toEqual([])
  })
}

test('記録から5秒を過ぎた応答で番号を付けない', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  h.agents[0] = worker(first, 10, 'working')
  await h.start(first)
  await $.turn.complete(turn('図を作成'))
  await h.clock.advance(4500)
  h.delays.set('list', 400)
  await h.clock.advance(300)
  expect(h.lists.at(-1)).toBe(now + 4800)
  h.agents[0] = worker(first, 11)
  await h.clock.advance(1000)
  expect(h.renames).toEqual([])
  expect(h.lists.at(-1)).toBe(now + 4800)
})

test('削除済みの完了記録を番号の追記で復活させない', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  await h.start(first)
  await $.turn.complete(turn('図を作成'))
  const entry = record(first, now, '図を作成')
  h.files.delete(entry.path)
  await h.clock.advance(300)
  expect(h.lists.at(-1)).toBe(now + 300)
  expect(h.writes).toEqual([entry.path])
  expect(h.renames).toEqual([])
  expect(h.files.has(entry.path)).toBe(false)
})

test('削除失敗後にversionだけが変わった完了記録は再登録せずに削除する', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(0)
  const entry = record(first, now - 20000, '完了: 図を更新', 10)
  h.files.set(entry.path, entry.text)
  h.failures.add('remove')
  await h.start()
  expect(h.files.has(entry.path)).toBe(true)
  h.versions.set(entry.path, 8)
  h.failures.delete('remove')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(1)
  expect(h.files.has(entry.path)).toBe(false)
})

test('窓口を開き直しても同じペインと停止時刻の完了を重複登録しない', async ($, on) => {
  const initial = saved()
  const savedItem = { ...item(1, first, 10), stoppedAt: now - 20000 }
  initial.items[0] = savedItem
  const h = setup($, on, initial)
  const entry = record(first, now - 20000, '完了: 図を作成', 10)
  h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.inbox()?.items).toEqual(initial.items)
  expect(h.files.has(entry.path)).toBe(false)
})

test('最後の入力がスラッシュコマンドだけならseenだけを進める', async ($, on) => {
  const h = setup($, on)
  h.screens.set(first, '⏺ 以前の応答\n\n❯ /reload-plugins\n  Plugins reloaded')
  h.screens.set(second, '❯ /reload-plugins\n\n⏺ 完了: 図を作成')
  await h.start()
  expect(h.inbox()?.seen).toEqual({ [first]: 10, [second]: 20 })
  expect(h.inbox()?.items).toMatchObject([{ pane: second, text: '図を作成' }])
})

test('本体の保存に成功してbakだけ失敗したら見たの結果を消したと伝える', async ($, on) => {
  const h = setup($, on, saved())
  await h.start()
  h.failures.add(backup)
  const context = await h.submit('1 見た')
  expect(h.inbox()?.items).toEqual([item(2, second, 20)])
  expect(context.join('')).toContain('1番 appを消した')
  h.failures.delete(backup)
  await h.clock.advance(5000)
  expect(h.files.get(backup)).toBe(h.files.get(inboxPath))
})

test('番号を追記する前の中断記録を保留し、追記後は画面を読まずseenを進める', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  const entry = record(first, now, '', undefined, true)
  h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.files.has(entry.path)).toBe(true)
  expect(h.inbox()?.seen ?? {}).toEqual({})
  h.files.set(entry.path, record(first, now, '', 10, true).text)
  await h.clock.advance(5000)
  expect(h.inbox()?.seen).toEqual({ [first]: 10 })
  expect(h.inbox()?.items).toEqual([])
  expect(h.reads).toEqual([])
  expect(h.files.has(entry.path)).toBe(false)
})

test('保存中に同じパスの返事が更新されたら新しい時刻の記録を次の更新まで残す', async ($, on) => {
  const initial = saved()
  initial.items[0] = item(1, first, 10, true)
  initial.items.push({ ...item(1, first, 11, true), at: now + 500 })
  const h = setup($, on, initial)
  await h.start()
  h.files.set(replied, JSON.stringify({ pane: first, at: now }))
  h.delays.set(inboxPath, 1000)
  await h.clock.advance(5500)
  const newer = JSON.stringify({ pane: first, at: now + 5500 })
  h.files.set(replied, newer)
  await h.clock.advance(500)
  expect(h.files.get(replied)).toBe(newer)
  expect(h.inbox()?.items).toEqual([initial.items[1], initial.items[2]])
  await h.clock.advance(5000)
  expect(h.files.has(replied)).toBe(false)
  expect(h.inbox()?.items).toEqual([initial.items[1]])
})

test('子エージェントが開始しても停止番号の読み取りを続ける', async ($, on) => {
  const h = setup($, on)
  h.files.set(root, '')
  h.agents[0] = worker(first, 10, 'working')
  await h.start(first)
  await $.turn.complete(turn('図を作成'))
  const entry = record(first, now, '図を作成')
  h.delays.set('list', 100)
  await h.clock.advance(300)
  await $.turn.start({ turnId: 'child-turn', agentId: 'child', text: '確認する' })
  h.agents[0] = worker(first, 11)
  await h.clock.advance(100)
  expect(h.lists.at(-1)).toBe(now + 300)
  expect(h.files.get(entry.path)).toBe(record(first, now, '図を作成', 11).text)
  expect(h.renames).toHaveLength(1)
})

test('完了記録のMarkdownから返事待ちを判定し、装飾とリンクのURLを除いて表示する', async ($, on) => {
  const h = setup($, on)
  h.agents.push(worker('wC:p3', 30))
  const entries = [
    record(first, now, '**返事待ち:** 公開しますか？', 10),
    record(second, now, '[手順](https://example.com/a) を直しました', 20),
    record('wC:p3', now, '**終わった:** `npm run build` が成功', 30),
  ]
  for (const entry of entries) h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.inbox()?.items).toMatchObject([
    { reply: true, text: '公開しますか？' },
    { reply: false, text: '手順 を直しました' },
    { done: true, text: 'npm run build が成功' },
  ])
  const panel = await h.draw()
  expect(panel).toContain('公開しますか？')
  expect(panel).toContain('手順を直しました')
  expect(panel).toContain('npmrunbuildが成功')
  expect(panel).not.toMatch(/\*\*|`|https:\/\//)
})

test('本体とbakが壊れている間は最新の完了記録から番号なしの行と作業中を表示する', async ($, on) => {
  const h = setup($, on, '{')
  h.files.set(backup, '{"items":false}')
  h.agents.push(worker('wC:p3', 30), worker('wC:p4', 40))
  const entries = [
    record(first, now - 1000, '完了: 古い図', 9),
    record(first, now, '返事待ち: 公開しますか？', 10),
    record(second, now, '終わった: 図を作成'),
    record('wC:p3', now, '作業中: Codex の完了待ち', 30),
    record('wC:p4', now, '中断した応答', 40, true),
  ]
  for (const entry of entries) h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 完了: 画面の文')
  h.screens.set(second, '⏺ 完了: 画面の文')
  await h.start()
  await h.clock.advance(30000)
  const panel = await h.draw()
  expect(panel).toContain('あなたの番1app公開しますか？終わった1app図を作成作業中1')
  expect(panel).toContain('inbox.jsonを読めません')
  expect(panel).not.toMatch(/古い図|中断した応答|画面の文|用事なし/)
  expect(h.writes).toEqual([])
  for (const entry of entries) expect(h.files.get(entry.path)).toBe(entry.text)
  const ui = await h.mount()
  expect(await ui.findAll({ type: 'Button', text: '済' })).toHaveLength(0)
  await ui.unmount()
})

for (const status of ['working', 'idle'] as const) {
  for (const aborted of [false, true]) {
    test('一覧が停止番号に追いつくまで最新の記録を保留する ' + status + (aborted ? ' 中断' : ' 質問'), async ($, on) => {
      const h = setup($, on, saved())
      h.agents[0] = worker(first, 10, status)
      const entry = record(first, now, '返事待ち: 公開しますか？', 11, aborted || undefined)
      h.files.set(entry.path, entry.text)
      h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
      await h.start()
      await h.clock.advance(5000)
      expect(h.files.has(entry.path)).toBe(true)
      expect(h.inbox()).toEqual(saved())
      h.agents[0] = worker(first, 11)
      await h.clock.advance(5000)
      expect(h.inbox()?.seen[first]).toBe(11)
      expect(h.inbox()?.items.slice(2)).toMatchObject(aborted ? [] : [{ seq: 11, reply: true }])
      expect(h.reads).toEqual([])
      expect(h.files.has(entry.path)).toBe(false)
    })
  }
}

test('一覧が10秒後もworkingなら番号付きの完了を過去の停止として登録する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 10, 'working')
  const entry = record(first, now, '完了: 図を更新', 11)
  h.files.set(entry.path, entry.text)
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  await h.clock.advance(5000)
  expect(h.inbox()?.items[2]?.seq).toBeLessThan(0)
  expect(h.inbox()?.items[2]?.text).toBe('図を更新')
  expect(h.inbox()?.seen).toEqual(saved().seen)
  expect(h.files.has(entry.path)).toBe(false)
})

for (const source of ['記録', '画面'] as const) {
  test('途中停止中のコマンドでは最初の停止から60分の待機を続ける ' + source, async ($, on) => {
    const h = setup($, on, saved())
    h.agents[0] = worker(first, 11)
    const entry = record(first, now, '作業中: Codex の完了待ち', 11)
    if (source === '記録') h.files.set(entry.path, entry.text)
    h.screens.set(first, '⏺ 作業中: Codex の完了待ち')
    await h.start()
    await h.clock.advance(5000)
    expect(await h.draw('inline')).toContain('作業中1')
    h.agents[0] = worker(first, 12)
    h.screens.set(first, '⏺ 作業中: Codex の完了待ち\n\n❯ /reload-plugins\n  ⎿  Reloaded')
    await h.clock.advance(5000)
    expect(h.inbox()).toEqual(saved())
    expect(h.files.has(entry.path)).toBe(source === '記録')
    expect(await h.draw('inline')).toContain('作業中1')
    await h.clock.advance(3590000)
    expect(h.inbox()?.items).toHaveLength(3)
    expect(h.inbox()?.items[2]?.text).toBe('止まったまま: Codex の完了待ち')
    expect(h.files.has(entry.path)).toBe(false)
  })
}

test('Codex待ちの間にコマンドを打っても記録を保持し、Codexの停止後に登録する', async ($, on) => {
  const h = setup($, on, saved())
  const codex = { ...worker('wC:codex', 50, 'working'), agent: 'codex' }
  h.agents.push(codex)
  h.agents[0] = worker(first, 11)
  const entry = record(first, now, 'Codex に実装を依頼', 11)
  h.files.set(entry.path, entry.text)
  await h.start()
  h.agents[0] = worker(first, 12)
  h.screens.set(first, '❯ /reload-plugins')
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  expect(h.files.has(entry.path)).toBe(true)
  expect(await h.draw('inline')).toContain('作業中1')
  codex.agent_status = 'idle'
  await h.clock.advance(5000)
  expect(h.inbox()?.items[2]?.text).toBe('Codex に実装を依頼')
  expect(h.files.has(entry.path)).toBe(false)
})

test('宣言の直後にコードブロックがあっても本文と区分は宣言から読む', async ($, on) => {
  const h = setup($, on)
  const a = record(first, now, '返事待ち: 次を実行してよいですか？\n```\nnpm run deploy\n```', 10)
  const b = record(second, now, '作業中: Codex の完了待ち\n```\ncodex exec\n```', 20)
  h.files.set(a.path, a.text)
  h.files.set(b.path, b.text)
  await h.start()
  expect(h.inbox()?.items).toMatchObject([{ pane: first, reply: true, text: '次を実行してよいですか？' }])
  expect(await h.draw('inline')).toContain('作業中1')
  expect(h.files.has(b.path)).toBe(true)
})

test('Markdownの対になった装飾だけを除き、グロブと行をまたぐバッククォートは残す', async ($, on) => {
  const h = setup($, on)
  const a = record(first, now, '**完了:** **/*.ts を `確認` しました', 10)
  const b = record(second, now, '返事待ち: `前半\n後半` を使いますか？', 20)
  h.files.set(a.path, a.text)
  h.files.set(b.path, b.text)
  await h.start()
  expect(h.inbox()?.items.map(i => i.text)).toEqual(['**/*.ts を 確認 しました', '`前半後半` を使いますか？'])
})

test('応答内の字下げされたコマンド例で最後の質問を消さない', async ($, on) => {
  const h = setup($, on)
  h.agents.splice(1)
  h.screens.set(first, '❯ 直して\n\n⏺ 直しました。次を打ってください。\n\n  ❯ /reload-plugins\n\n  返事待ち: 打ったら教えてください')
  await h.start()
  expect(h.inbox()?.items).toMatchObject([{ pane: first, reply: true, text: '打ったら教えてください' }])
})

test('中断記録に保留中の停止と同じ番号が付いても元の途中停止を残す', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const entry = record(first, now, '作業中: Codex の完了待ち', 11)
  h.files.set(entry.path, entry.text)
  await h.start()
  const aborted = record(first, now + 3000, '', 11, true)
  h.files.set(aborted.path, aborted.text)
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  expect(h.files.has(entry.path)).toBe(true)
  expect(h.files.has(aborted.path)).toBe(false)
  expect(await h.draw('inline')).toContain('作業中1')
})

test('窓口の起動時に同じ番号の途中停止と中断を同時に読んでも作業中を保ち60分後に警告する', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  const entry = record(first, now - 3000, '作業中: Codex の完了待ち', 11)
  const aborted = record(first, now, '', 11, true)
  h.files.set(entry.path, entry.text)
  h.files.set(aborted.path, aborted.text)
  await h.start()
  expect(await h.draw('inline')).toContain('作業中1')
  expect(h.files.has(entry.path)).toBe(true)
  expect(h.files.has(aborted.path)).toBe(false)
  await h.clock.advance(3600000)
  expect(h.inbox()?.items.slice(2)).toMatchObject([{ pane: first, seq: 11, text: '止まったまま: Codex の完了待ち' }])
})

test('一覧の古い停止が未処理でも番号の新しい記録を待ち、画面から先に登録しない', async ($, on) => {
  const h = setup($, on, saved())
  h.agents[0] = worker(first, 11)
  h.screens.set(first, '⏺ 返事待ち: 公開しますか？')
  const entry = record(first, now, '返事待ち: 公開しますか？', 12)
  h.files.set(entry.path, entry.text)
  await h.start()
  await h.clock.advance(5000)
  expect(h.inbox()).toEqual(saved())
  expect(h.reads).toEqual([])
  h.agents[0] = worker(first, 12)
  await h.clock.advance(5000)
  expect(h.inbox()?.items.slice(2)).toMatchObject([{ seq: 12, reply: true }])
  expect(h.reads).toEqual([])
})

test('本体とbakが壊れていても番号の異なる記録より現在の画面を使う', async ($, on) => {
  const h = setup($, on, '{')
  h.files.set(backup, '{')
  h.agents.splice(1)
  const entry = record(first, now, '終わった: 別の図', 11)
  h.files.set(entry.path, entry.text)
  h.screens.set(first, '⏺ 返事待ち: 確認しますか？')
  await h.start()
  expect(await h.draw()).toContain('あなたの番1app確認しますか？終わった0')
  expect(h.files.get(entry.path)).toBe(entry.text)
  expect(h.writes).toEqual([])
})

for (const next of ['再開したまま', '次の停止', '同じ停止番号に戻る'] as const) {
  test('宣言なしのCodex待ちで10秒以内にworkingを取得したときの扱い ' + next, async ($, on) => {
    const h = setup($, on, saved())
    h.agents.push({ ...worker('wC:codex', 50, 'working'), agent: 'codex' })
    h.agents[0] = worker(first, 11)
    const entry = record(first, now, 'Codex に実装を頼みました。', 11)
    h.files.set(entry.path, entry.text)
    await h.start()
    expect(await h.draw('inline')).toContain('作業中1')
    h.agents[0] = worker(first, 11, 'working')
    await h.clock.advance(5000)
    expect(h.files.has(entry.path)).toBe(true)
    expect(h.inbox()).toEqual(saved())
    if (next === '次の停止') {
      h.agents[0] = worker(first, 12)
      const newer = record(first, now + 7000, '終わった: 図', 12)
      h.files.set(newer.path, newer.text)
    } else if (next === '同じ停止番号に戻る') {
      h.agents[0] = worker(first, 11)
    }
    await h.clock.advance(15000)
    if (next === '同じ停止番号に戻る') {
      expect(h.inbox()).toEqual(saved())
      expect(h.files.has(entry.path)).toBe(true)
      expect(await h.draw('inline')).toContain('作業中1')
    } else {
      expect(h.files.has(entry.path)).toBe(false)
      expect(h.inbox()?.items.slice(2)).toMatchObject(next === '次の停止' ? [{ seq: 12, text: '図', done: true }] : [])
    }
  })
}

for (const by of ['窓口', '利用者'] as const) {
  for (const source of ['記録', '画面'] as const) {
    test('途中停止のワーカーで/clearしたら待ちを終える ' + by + ' ' + source, async ($, on) => {
      const h = setup($, on, saved())
      h.agents[0] = worker(first, 11)
      const entry = record(first, now, '作業中: Codex の完了待ち', 11)
      if (source === '記録') h.files.set(entry.path, entry.text)
      h.screens.set(first, '⏺ 作業中: Codex の完了待ち')
      await h.start()
      await h.clock.advance(15000)
      expect(await h.draw('inline')).toContain('作業中1')
      if (by === '利用者') h.files.set(marker, clearRecord(first, now + 16000, 11))
      h.agents[0] = worker(first, 12)
      h.screens.set(first, ' ▐▛███▜▌ Claude Code\n\n❯ /clear\n  ⎿  (no content)')
      await h.clock.advance(5000)
      expect(await h.draw('inline')).toContain('作業中0')
      expect(h.inbox()?.seen[first]).toBe(12)
      expect(h.files.has(entry.path)).toBe(false)
      await h.clock.advance(3600000)
      expect(h.inbox()?.items).toEqual(by === '窓口' ? saved().items : [item(2, second, 20)])
    })
  }
}

test('行をまたぐ太字の宣言を読み、コードブロックだけの段落は最初のコードを表示する', async ($, on) => {
  const h = setup($, on)
  h.agents.push(worker('wC:p3', 30))
  const entries = [
    record(first, now, '**作業中: Codex の完了待ち\n終わったら差分を確かめる**', 10),
    record(second, now, '**返事待ち: 公開しますか？\n案Aを推奨**', 20),
    record('wC:p3', now, '次を実行してください\n\n```bash\nnpm run dev\n```', 30),
  ]
  for (const entry of entries) h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.inbox()?.items).toMatchObject([
    { pane: second, reply: true, text: '公開しますか？案Aを推奨' },
    { pane: 'wC:p3', reply: false, text: 'npm run dev' },
  ])
  expect(h.files.has(entries[0]!.path)).toBe(true)
  expect(await h.draw('inline')).toContain('作業中1')
})

test('太字の対は空行とコードフェンスをまたがず、行をまたぐ太字の中でもグロブを残す', async ($, on) => {
  const h = setup($, on)
  h.agents.push(worker('wC:p3', 30))
  const entries = [
    record(first, now, '**返事待ち: 前半\n後半** の **/*.ts', 10),
    record(second, now, '**前の段落\n\n**返事待ち: 続けますか？', 20),
    record('wC:p3', now, '**完了: 図を作成\n```\n後半**\n```', 30),
  ]
  for (const entry of entries) h.files.set(entry.path, entry.text)
  await h.start()
  expect(h.inbox()?.items).toMatchObject([
    { reply: true, text: '前半後半 の **/*.ts' },
    { reply: false, text: '**返事待ち: 続けますか？' },
    { reply: false, text: '**完了: 図を作成' },
  ])
})

const idleNotice = '∷ Compacted while idle, before the prompt cache expired · turn off with "idleCompaction": false in settings.json'

function setupIdle($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], initial?: Inbox) {
  // 画面の末尾に自動で付く作業時間を除き、要約の位置をテストごとに指定する。
  type Result = Awaited<ReturnType<import('claude-code').EngineInterface['process']['run']>>
  let binary = '/bin/herdr'
  const register = (name: string, handler: unknown, ...args: unknown[]) => {
    if (name === 'env.get') {
      const get = handler as (context: unknown, event: unknown) => { value: string | undefined }
      return on('env.get', (context, event) => {
        if (event.name === 'HERDR_BIN_PATH') return { value: binary }
        return get(context, event)
      })
    }
    if (name !== 'process.run') return Reflect.apply(on, undefined, [name, handler, ...args])
    const run = handler as (context: unknown, event: unknown) => Promise<{ value: Result }>
    return on('process.run', async (context, event) => {
      const { value } = await run(context, event)
      const stdout = value.stdout.replace('\n\n✻ Worked for 1m\n───\n❯ ', '\n───\n❯ ')
      return { value: { ...value, stdout } }
    })
  }
  const h = setup($, register as typeof on, initial)
  return { ...h, setBinary: (path: string) => { binary = path } }
}

test('確認済みの完了は待機中の要約や窓口の再起動で戻さず次の完了を登録する', async ($, on) => {
  const h = setupIdle($, on, { next: 2, seen: { [first]: 10, [second]: 20, 'wC:p3': 30 }, items: [item(1, first, 10)] })
  const third = 'wC:p3'
  h.agents.push(worker(third, 30))
  await h.start()
  await h.submit('1 見た')
  expect(h.inbox()?.items).toEqual([])
  const before = '⏺ 終わった: 図を作成\n\n✻ Worked for 1m\n\n'
  h.screens.set(first, before + '※ recap: 図を作成\n  ⎿  Referenced file a.md\n\n' + idleNotice)
  h.screens.set(second, before + idleNotice)
  h.screens.set(third, before + idleNotice.replace(' · ', '\n  · ') + '\n' + ' '.repeat(30) + '案内')
  h.agents[0] = worker(first, 11)
  h.agents[1] = worker(second, 21)
  h.agents[2] = worker(third, 31)
  await h.clock.advance(5000)
  const sequences = { [first]: 11, [second]: 21, [third]: 31 }
  expect(h.inbox()).toMatchObject({ next: 2, items: [], seen: sequences, compacted: sequences })
  const reads = h.reads.length
  const lists = h.lists.length
  h.setBinary('/bin/herdr-restarted')
  await h.start()
  expect(h.lists.length).toBeGreaterThan(lists)
  expect(h.reads).toHaveLength(reads)
  expect(h.inbox()?.items).toEqual([])
  h.agents[0] = worker(first, 12)
  h.screens.set(first, h.screens.get(first) + '\n\n❯ 続けて\n\n⏺ 終わった: 図を更新')
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toMatchObject([{ pane: first, seq: 12, text: '図を更新', done: true }])
})

test('待機中の要約で未確認の項目の番号と応答と登録時刻と区分を維持する', async ($, on) => {
  const h = setupIdle($, on)
  h.screens.set(first, '⏺ 終わった: 図を作成')
  h.screens.set(second, '⏺ 返事待ち: 確認しますか？')
  await h.start()
  const original = h.inbox()!.items
  expect(original).toMatchObject([{ done: true }, { reply: true }])
  h.agents[0] = worker(first, 11)
  h.agents[1] = worker(second, 21)
  h.screens.set(first, '⏺ 終わった: 図を作成\n\n' + idleNotice)
  h.screens.set(second, '⏺ 返事待ち: 確認しますか？\n\n' + idleNotice)
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toEqual(original)
  expect(h.inbox()?.seen).toEqual({ [first]: 11, [second]: 21 })
})

test('要約前の未登録の完了を拾い画面と記録の途中停止を初回確認から60分保留する', async ($, on) => {
  const h = setupIdle($, on)
  const third = 'wC:p3'
  const fourth = 'wC:p4'
  const fifth = 'wC:p5'
  h.agents.push(worker(third, 30), worker(fourth, 40), worker(fifth, 51))
  h.agents[0] = worker(first, 11)
  h.agents[1] = worker(second, 21)
  h.screens.set(first, '⏺ 終わった: 図を作成\n\n✻ Worked for 1m\n  ⎿  Referenced file a.md\n\n' + idleNotice)
  h.screens.set(second, '⏺ 終わった: 図を確認\n\n' + idleNotice)
  const complete = record(second, now - 1000, '返事待ち: 確認しますか？', 20)
  const pending = record(fourth, now, '作業中: 図を更新', 40)
  const unnumbered = record(fifth, now - 15000, '終わった: 図を保存')
  h.files.set(complete.path, complete.text)
  h.files.set(pending.path, pending.text)
  h.files.set(unnumbered.path, unnumbered.text)
  h.screens.set(fifth, '⏺ 終わった: 図を確認\n\n' + idleNotice)
  h.screens.set(third, '⏺ 作業中: 図を修正')
  await h.start()
  await h.clock.advance(60000)
  h.agents[2] = worker(third, 31)
  h.agents[3] = worker(fourth, 41)
  h.screens.set(third, '⏺ 作業中: 図を修正\n\n' + idleNotice)
  h.screens.set(fourth, '⏺ 作業中: 図を更新\n\n' + idleNotice)
  await h.clock.advance(3535000)
  expect(await h.draw('inline')).toContain('作業中2')
  expect(h.inbox()?.items).toHaveLength(3)
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: first, seq: 11, text: '図を作成', done: true }))
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: second, seq: 21, text: '確認しますか？', reply: true }))
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: fifth, seq: 51, text: '図を保存', done: true }))
  await h.clock.advance(5000)
  expect(h.inbox()?.items).toHaveLength(5)
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: third, seq: 31, text: '止まったまま: 図を修正' }))
  expect(h.inbox()?.items).toContainEqual(expect.objectContaining({ pane: fourth, seq: 41, text: '止まったまま: 図を更新' }))
  expect(h.inbox()?.seen).toEqual({ [first]: 11, [second]: 21, [third]: 31, [fourth]: 41, [fifth]: 51 })
})

test('応答の最後に待機中の要約と同じ文があっても本文として登録する', async ($, on) => {
  const h = setupIdle($, on)
  h.screens.set(first, '⏺ ' + idleNotice)
  h.screens.set(second, '⏺ 例\n\n  ' + idleNotice)
  await h.start()
  expect(h.inbox()?.items).toMatchObject([{ pane: first, text: idleNotice }, { pane: second, text: idleNotice }])
  expect(h.inbox()).not.toHaveProperty('compacted')
})
