import { expect, mock, test } from 'claude-code/testing'

test('窓口だけに作業状況を表示し、幅が狭いときは件数を1行で表示する', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { HERDR_ENV: '1', HOME: '/home/user', HERDR_BIN_PATH: '/bin/herdr' })
  const worker = {
    agent: 'claude', tab_id: 'main', cwd: '/works/app.feature-topic',
    terminal_title_stripped: '実装中',
  }
  const agents = [
    { ...worker, pane_id: 'p-chief', name: 'chief-of-staff', agent_status: 'working' },
    { ...worker, pane_id: 'p-watch', name: 'babysit-126', agent_status: 'working' },
    { ...worker, pane_id: 'p-review', name: 'babysit-12', agent_status: 'idle' },
    { ...worker, pane_id: 'p-ask', agent_status: 'done', completion_seq: 7964 },
    { ...worker, pane_id: 'p-check', agent_status: 'blocked', state_change_seq: 7965 },
    { ...worker, pane_id: 'p-watch2', name: 'babysit-9', agent_status: 'blocked' },
    { ...worker, pane_id: 'p-work', agent_status: 'working' },
    { ...worker, pane_id: 'p-pause', agent_status: 'idle', completion_seq: 7966 },
    { ...worker, pane_id: 'p-side', agent_status: 'done', tab_id: 'side' },
    { ...worker, pane_id: 'p-codex', agent: 'codex', agent_status: 'working', tab_id: 'side' },
    { ...worker, pane_id: 'p-rest', agent_status: 'idle', completion_seq: 7967, cwd: '/works/lib' },
    { ...worker, pane_id: 'p-rest2', agent_status: 'done', cwd: '/works/lib' },
    { ...worker, pane_id: 'p-rest3', agent_status: 'idle' },
  ]
  const panel = {
    'p-ask': { seq: 7964, ask: '#126 をマージする' },
    'p-check': { seq: 7965, ask: '確認する' },
    'p-work': { repo: 'movie', task: '動画を作る' },
    'p-pause': { seq: 7963, task: '仕上げ', ask: '古い依頼' },
    'p-side': { ask: '未確認の依頼' },
    'p-rest': { seq: 7967, task: '完了済み' },
  }
  let current = 'p-work'
  let opens = 0
  on('process.run', (_, e) => {
    expect(e.argv[0]).toBe('/bin/herdr')
    if (e.argv[1] === 'agent' && e.argv[2] === 'read') {
      return { value: {
        exitCode: 0, stdout: '⏺ 完了: 実装中\n\n✻ Worked for 1m\n───\n❯\n───', stderr: '',
        isStdoutTruncated: false, isStderrTruncated: false,
      } }
    }
    const result = e.argv[1] === 'agent' ? { agents } : { pane: { pane_id: current } }
    return { value: {
      exitCode: 0, stdout: JSON.stringify({ result }), stderr: '',
      isStdoutTruncated: false, isStderrTruncated: false,
    } }
  })
  const panelPath = '/home/user/works/documents/cos/panel.json'
  on('fs.exists', (_, e) => ({ value: e.path === panelPath }))
  on('fs.read', () => ({ value: JSON.stringify(panel) }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('ui.open', (_, e) => {
    expect(e.id).toBe('cos-status')
    expect(e.columns).toBe(56)
    opens++
    return { value: { isPlaced: true } }
  })

  on('ui.render', { component: 'ToolResult' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.isErrored ? '書き込み失敗' : '書き込み成功'}</Text>
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(5000)
  expect(opens).toBe(0)
  current = 'p-chief'
  await $.tool.call({ tool: 'Bash', command: `herdr agent rename ${current} chief-of-staff` })
  await clock.settle()
  expect(opens).toBe(1)

  const drawWrite = async (filePath: string, isErrored = false) => {
    const ui = await $.ui.mount({
      plugin: 'herdr', component: 'ToolResult', surface: 'terminal',
      props: {
        tool_use_id: 'write', tool: 'Write', isErrored, isExpanded: false,
        output: { filePath, type: 'create', content: '{}', structuredPatch: [], originalFile: null },
      },
    })
    const result = await ui.find({ type: 'Text' })
    await ui.unmount()
    return result?.text
  }
  expect(await drawWrite(panelPath)).toBeUndefined()
  expect(await drawWrite('/home/user/other.json')).toBe('書き込み成功')
  expect(await drawWrite(panelPath, true)).toBe('書き込み失敗')

  const draw = async (placement: 'dock' | 'inline') => {
    const ui = await $.ui.mount({
      plugin: 'herdr', component: 'Pane', requestId: 'cos-status', surface: 'terminal',
      props: {
        title: '作業状況', isFocused: false, bodyColumns: 44, placement,
        scroll: { offset: 0, bodyRows: 20 }, view: {},
      },
    })
    const text = (await ui.findAll({ type: 'Text' })).map(row => row.text).join('')
    await ui.unmount()
    return text
  }
  const dock = await draw('dock')
  expect(dock.replace(/\s+/g, '')).toBe(
    'あなたの番5app確認するapp権限の確認に答える1app#126をマージする2app実装中3lib実装中' +
    '終わった0作業中1movie動画を作るレビュー待ち1app#12',
  )
  expect(dock).not.toMatch(/p-|796\d/)
  expect(await draw('inline')).toBe('あなたの番 5  終わった 0  作業中 1  レビュー待ち 1')
})
