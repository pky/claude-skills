import { expect, mock, test } from 'claude-code/testing'
import { PrPanel, stages } from './pr'

test('同じブランチに複数のPRがあるときは記録済みのOPENのPRを優先する', () => {
  const panel = new PrPanel()
  const work = { repo: 'example/app', branch: 'feature/demo', number: 12, at: 1000 }
  const pr = {
    number: 12, state: 'OPEN', isDraft: false, createdAt: new Date(work.at).toISOString(),
    headRepositoryOwner: { login: 'example' },
  }
  panel.cache.set(JSON.stringify([work.repo, work.branch, work.number]), {
    at: work.at, repo: {
      isFork: false, owner: { login: 'example' }, byNumber: pr, byBranch: { nodes: [pr, { ...pr, number: 13 }] },
    },
  })
  const selected = () => stages(panel, [{ work }], [], work.at).byWork.get(work)?.id
  expect(selected()).toBe('example/app#12')
  pr.state = 'CLOSED'
  expect(selected()).toBe('example/app#13')
})

test('次の作業でペインのPR記録が更新されても完了時のPR情報を引き継ぐ', async ($, on) => {
  const now = 1700000000000
  const clock = mock.clock(on, { now })
  mock.env(on, { HERDR_ENV: '1', HOME: '/home/user' })
  const root = '/home/user/Documents/cos'
  const path = root + '/prs/w_1.json'
  const work = {
    repo: 'example/app', branch: 'feature/demo', number: 12, at: now - 2,
    askedAt: now - 1, mentions: [12], reply: 'merge',
  }
  const record = { ...work, pane: 'w:1', session: 'session-a' }
  const files = new Map([[path, JSON.stringify(record)]])
  const worker = {
    pane_id: record.pane, agent: 'claude', tab_id: 'a', cwd: '/works/app', agent_status: 'working',
    terminal_title_stripped: 'サンプル', completion_seq: 1,
  }
  let current = worker.pane_id
  on('process.run', (_, e) => {
    const noun = e.argv[1]
    const result = noun === 'agent' ? { agents: [worker, { ...worker, pane_id: 'w:2', name: 'chief-of-staff' }] }
      : noun === 'tab' ? { tabs: [] } : { pane: { pane_id: current } }
    return { value: { stdout: JSON.stringify({ result }), exitCode: 0, stderr: '',
      isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || [...files.keys()].some(p => p.startsWith(e.path + '/')) }))
  on('fs.list', (_, e) => ({ value: [...files.keys()].filter(p => p.startsWith(e.path + '/'))
    .map(p => ({ name: p.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: now, isLink: false })) }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: now, isLink: false, version: 1 } }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: { isSet: true, version: 1 } }
  })
  on('fs.remove', (_, e) => ({ value: { isDeleted: files.delete(e.path), version: 0 } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surface', () => ({ value: 'terminal' }))
  on('session.id', () => ({ value: record.session }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const start = async () => {
    await $.session.start({ cwd: worker.cwd, surface: 'terminal', isInteractive: true })
    await clock.settle()
  }
  await start()
  await $.turn.complete({ answer: '完了: サンプルを更新', turnId: 'one', durationMs: 1000, isAborted: false, reason: 'answer' })
  await clock.advance(1)
  files.set(path, JSON.stringify({ ...record, branch: 'feature/next', number: 13, at: now + 1 }))
  const inboxPath = root + '/inbox.json'
  files.set(inboxPath, '{')
  worker.agent_status = 'done'
  current = 'w:2'
  await start()
  const ui = await $.ui.mount({
    plugin: 'herdr', component: 'Pane', requestId: 'cos-status', surface: 'terminal',
    props: {
      title: '作業状況', isFocused: false, bodyColumns: 56, placement: 'dock',
      scroll: { offset: 0, bodyRows: 20 }, view: {},
    },
  })
  expect((await ui.findAll({ type: 'Text' })).map(row => row.text).join('')).toContain('PR #12')
  await ui.unmount()
  files.delete(inboxPath)
  await clock.advance(10000)
  const inbox = JSON.parse(files.get(inboxPath)!)
  expect(inbox.items[0].work).toEqual(work)
})

test('作業状況でPRの作成からマージまでを追い、次の依頼でも済を押せる', async ($, on) => {
  const now = new Date(2026, 11, 24, 9, 1).getTime()
  const clock = mock.clock(on, { now })
  mock.env(on, { HERDR_ENV: '1', HOME: '/home/user' })
  const root = '/home/user/Documents/cos'
  const files = new Map<string, string>()
  const versions = new Map<string, number>()
  const worker = {
    pane_id: 'w:1', agent: 'claude', tab_id: 'a', cwd: '/works/app', agent_status: 'working',
    terminal_title_stripped: '一覧を直す', completion_seq: undefined as number | undefined, state_change_seq: 1,
  }
  const agents = [worker, { ...worker, pane_id: 'w:2', name: 'chief-of-staff' }]
  let current = worker.pane_id
  let calls = 0
  let failed = false
  let created = false
  const pr = {
    number: 12, state: 'OPEN', isDraft: false, createdAt: new Date(now).toISOString(),
    headRefOid: 'a'.repeat(40), mergedAt: undefined as string | undefined,
    headRepositoryOwner: { login: 'example' }, author: { login: 'author' },
    commits: { nodes: [{ commit: { committedDate: new Date(now - 1000).toISOString() } }] },
    latestOpinionatedReviews: { nodes: [] as { state: string; submittedAt: string }[] },
    reviewThreads: { nodes: [] },
  }
  const result = (stdout: string, exitCode = 0) => ({ value: {
    stdout, exitCode, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
  } })
  on('process.run', (_, e) => {
    const [binary, noun, verb] = e.argv
    if (binary === 'git') {
      if (noun === 'config') return result('git@github.com:example/app.git\n')
      if (noun === 'rev-parse') return result('a'.repeat(40))
      return result('feature/list\n')
    }
    if (binary === 'gh') {
      if (noun === 'pr') {
        if (e.argv.join(' ') !== 'gh pr view 12 --json headRefOid,url') return result('', 1)
        return result(JSON.stringify({ headRefOid: pr.headRefOid, url: 'https://github.com/example/app/pull/12' }))
      }
      calls++
      const query = e.argv.join(' ')
      const alias = query.match(/(\w+)\s*:\s*repository\s*\(/)?.[1]
      if (!alias || !query.includes('headRefName:') || !query.includes('owner: "example"')) return result('', 1)
      if (query.includes('"feature/settings"')) {
        if (failed) return result('', 1)
        return result(JSON.stringify({ data: { [alias]: { isFork: false, byBranch: { nodes: [] } } } }))
      }
      if (!query.includes('"feature/list"')) return result('', 1)
      if (created && !query.includes('pullRequest(number: 12)')) return result('', 1)
      const data = { [alias]: {
        isFork: false, owner: { login: 'example' }, byBranch: { nodes: created ? [pr] : [] }, byNumber: created ? pr : null,
      } }
      return result(JSON.stringify({ data }))
    }
    if (verb === 'read') return result('⏺ 完了: 一覧を更新\n\n✻ Worked for 1m\n───\n❯\n───')
    const value = noun === 'agent' ? { agents } : noun === 'tab' ? { tabs: [{ tab_id: 'a', label: 'タブA' }] }
      : { pane: { pane_id: current } }
    return result(JSON.stringify({ result: value }))
  })
  on('fs.exists', (_, e) => ({ value: e.path === root || files.has(e.path) ||
    [...files.keys()].some(path => path.startsWith(e.path + '/')) }))
  on('fs.list', (_, e) => ({ value: [...files.keys()].filter(path => path.startsWith(e.path + '/'))
    .map(path => ({ name: path.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: now, isLink: false })) }))
  on('fs.stat', (_, e) => ({ value: {
    kind: 'file', size: 1, mtimeMs: now, isLink: false, version: versions.get(e.path) ?? 0,
  } }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => {
    const version = versions.get(e.path) ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    files.set(e.path, e.text)
    versions.set(e.path, version + 1)
    return { value: { isSet: true, version: version + 1 } }
  })
  on('fs.remove', (_, e) => ({ value: { isDeleted: files.delete(e.path), version: 0 } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surface', () => ({ value: 'terminal' }))
  on('session.cwd', () => ({ value: worker.cwd }))
  on('session.id', () => ({ value: 'session-' + current }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    if (e.command === 'git commit') {
      return { result: { gitOperation: { commit: { branch: 'feature/other', sha: 'b', kind: 'committed' } } } }
    }
    if (e.command === 'gh pr create') {
      return { result: { gitOperation: {
        pr: { action: 'created', number: 12, url: 'https://github.com/example/app/pull/12' },
      } } }
    }
    return { result: {} }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))

  const bash = async (command: string, agentId?: string) => {
    await $.tool.call({ tool: 'Bash', command, agentId })
    await clock.settle()
  }
  const submit = async (text: string) => {
    await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
    await clock.settle()
  }
  const draw = async (dismiss = false) => {
    const ui = await $.ui.mount({
      plugin: 'herdr', component: 'Pane', requestId: 'cos-status', surface: 'terminal',
      props: {
        title: '作業状況', isFocused: false, bodyColumns: 56, placement: 'dock',
        scroll: { offset: 0, bodyRows: 20 }, view: {},
      },
    })
    if (dismiss) {
      const button = await ui.find({ type: 'Button', text: '済' })
      await ui.press({ key: button!.key! })
      await ui.redraw()
      await clock.settle()
    }
    const text = (await ui.findAll({ type: 'Text' })).map(row => row.text).join('')
    await ui.unmount()
    return text
  }
  const start = async (pane: string) => {
    current = pane
    await $.session.start({ cwd: worker.cwd, surface: 'terminal', isInteractive: true })
    await clock.settle()
  }
  const show = async (ms = 5000) => {
    if (current !== 'w:2') await start('w:2')
    await clock.advance(ms)
    return draw()
  }

  await start(worker.pane_id)
  await bash('wt-create --base main feature/list')
  await start('w:2')
  expect(await draw()).toContain('PR まだ')
  expect(await show()).toContain('PR まだ')
  expect(calls).toBe(1)

  await start(worker.pane_id)
  created = true
  await bash('gh pr create')
  await bash('git commit', 'child')
  agents.push({ ...worker, pane_id: 'w:3', name: 'babysit-app-12' })
  const reviewing = await show()
  expect(reviewing).toContain('PR #12 レビュー中（9:01 に作成）')
  expect(reviewing).toContain('レビュー待ち 0')
  expect(calls).toBe(2)
  worker.agent_status = 'idle'
  expect(await show()).toContain('レビュー待ち 1タブA#12 レビュー中（9:01 に作成）')
  agents.push({ ...worker, pane_id: 'w:4', agent_status: 'blocked', state_change_seq: 1 })
  files.set(root + '/panel.json', JSON.stringify({ 'w:4': { seq: 1, ask: '#12 を確認する' } }))
  const asking = await show()
  expect(asking).toContain('#12 を確認する')
  expect(asking).toContain('レビュー待ち 0')
  agents.pop()
  files.delete(root + '/panel.json')
  worker.agent_status = 'working'
  await start(worker.pane_id)
  await $.turn.complete({ answer: '返事待ち: 続けますか？', turnId: 'one', durationMs: 1000, isAborted: false, reason: 'answer' })
  await submit('はい、お願いします')
  expect(await show()).toContain('PR #12 レビュー中（9:01 に作成）')
  await start(worker.pane_id)
  await $.turn.start({ turnId: 'next', text: 'prompt の仕組みを調べて' })
  await submit('prompt の仕組みを調べて')
  expect(await show()).not.toContain('PR #12')
  await start(worker.pane_id)
  await $.turn.complete({ answer: '返事待ち: A と B のどちらですか', turnId: 'next', durationMs: 1000, isAborted: false, reason: 'answer' })
  await submit('A で')
  expect(await show()).not.toContain('PR #12')
  await start(worker.pane_id)
  await submit('#12 を確認して')
  expect(await show()).toContain('PR #12 レビュー中（9:01 に作成）')
  pr.latestOpinionatedReviews.nodes.push({ state: 'CHANGES_REQUESTED', submittedAt: new Date(clock.now()).toISOString() })
  expect(await show(25000)).toContain('レビュー中')
  expect(calls).toBe(2)
  expect(await show()).toContain('PR #12 指摘を修正中')

  await start('w:3')
  await bash('herdr agent prompt w:1 "PR #12 is ready to merge. 確認してください"')
  expect(await show()).toContain('PR #12 マージできる')
  pr.headRefOid = 'b'.repeat(40)
  expect(await show(55000)).toContain('PR #12 指摘を修正中')
  pr.state = 'MERGED'
  pr.mergedAt = new Date(clock.now()).toISOString()
  agents.pop()
  expect(await show(60000)).toContain('PR #12 マージ済み')
  expect(await show(60000)).toContain('PR #12 マージ済み')
  expect(calls).toBe(5)

  await start(worker.pane_id)
  await $.turn.start({ turnId: 'two', text: 'prompt の仕組みを調べて' })
  await submit('prompt の仕組みを調べて')
  expect(await show()).not.toContain('#12')
  await start(worker.pane_id)
  await bash('wt switch -c -b main feature/settings')
  worker.agent_status = 'done'
  worker.completion_seq = 1
  expect(await show(10000)).toContain('PR まだ')
  expect(calls).toBe(6)
  failed = true
  const done = await show(60000)
  expect(calls).toBe(7)
  expect(done).toContain('一覧を更新')
  expect(done).toContain('PR まだ')
  const stale = await show(300000)
  expect(calls).toBe(12)
  expect(stale).toContain('一覧を更新')
  expect(stale).not.toContain('PR まだ')
  expect(stale).not.toContain('読めません')
  expect(await draw(true)).not.toContain('一覧を更新')
})
