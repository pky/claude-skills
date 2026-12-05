import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const template = readFileSync(new URL('../skills/html-report/assets/template.html', import.meta.url), 'utf8');
const script = template.match(/<script>([\s\S]*?)<\/script>/)[1];

function openReport(items, { rejectWrite = false, legacyCopy = false } = {}) {
  const calls = [];
  const status = { textContent: '' };
  const output = {
    value: '',
    selected: '',
    focus() {
      calls.push('focus');
    },
    select() {
      this.selected = this.value;
      calls.push('select');
    },
  };
  let clickCopy;
  const elements = {
    copy: {
      addEventListener(event, listener) {
        assert.equal(event, 'click');
        clickCopy = listener;
      },
    },
    'copy-status': status,
    'copy-output': output,
  };

  runInNewContext(script, {
    document: {
      getElementById: (id) => elements[id],
      querySelectorAll(selector) {
        assert.equal(selector, '[data-id]');
        return items.map(({ id, label, choice, comment }) => ({
          dataset: { id, label },
          querySelector(selector) {
            if (selector === 'input[type="radio"]:checked') return choice ? { value: choice } : null;
            assert.equal(selector, 'textarea.comment');
            return comment === undefined ? null : { value: comment };
          },
        }));
      },
      execCommand(command) {
        assert.equal(command, 'copy');
        calls.push('execCommand');
        return legacyCopy;
      },
    },
    navigator: {
      clipboard: {
        async writeText(value) {
          calls.push(['writeText', value]);
          if (rejectWrite) throw new Error('クリップボードへの書き込み拒否');
        },
      },
    },
  });

  return { clickCopy, calls, status, output };
}

test('選択またはコメントがある項目を文書順に1行ずつコピー', async () => {
  const { clickCopy, calls, status, output } = openReport([
    { id: 'd3', label: '開始時期', choice: '今月' },
    { id: 'n2', label: '備考', comment: ' \n\t ' },
    { id: 'c1', label: '前後比較', comment: '  異論なし\r\n\n  用語は確認  ' },
    { id: 'd1', label: '公開範囲', choice: '社内', comment: '  次回に再検討  ' },
  ]);
  const expected = [
    'd3 開始時期: 選択 今月',
    'c1 前後比較: コメント 異論なし 用語は確認',
    'd1 公開範囲: 選択 社内 / コメント 次回に再検討',
  ].join('\n');

  await clickCopy();

  assert.equal(output.value, expected);
  assert.equal(output.selected, expected);
  assert.deepEqual(calls, ['focus', 'select', ['writeText', expected]]);
  assert.equal(status.textContent, '3 件をコピーした');
});

test('対象が0件ならクリップボードを呼ばずに知らせる', async () => {
  const { clickCopy, calls, status, output } = openReport([
    { id: 'd1', label: '公開範囲', comment: ' \t\n ' },
    { id: 'n1', label: '備考' },
  ]);
  output.value = '前回のコピー内容';

  await clickCopy();

  assert.deepEqual(calls, []);
  assert.equal(output.value, '');
  assert.equal(status.textContent, '選んだ項目もコメントもない');
});

for (const legacyCopy of [true, false]) {
  test(`Clipboard API 拒否後の execCommand ${legacyCopy ? '成功' : '失敗'}`, async () => {
    const { clickCopy, calls, status, output } = openReport([
      { id: 'd1', label: '公開範囲', choice: '社内' },
    ], { rejectWrite: true, legacyCopy });
    const expected = 'd1 公開範囲: 選択 社内';

    await clickCopy();

    assert.deepEqual(calls, ['focus', 'select', ['writeText', expected], 'execCommand']);
    assert.equal(output.value, expected);
    assert.equal(output.selected, expected);
    assert.equal(status.textContent, legacyCopy
      ? '1 件をコピーした'
      : 'クリップボードに書けなかった。下の欄を選択済み。⌘C でコピーする');
  });
}
