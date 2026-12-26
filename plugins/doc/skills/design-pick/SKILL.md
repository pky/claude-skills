---
name: design-pick
description: 新しい画面を作る前に、参考にする公式デザインシステム（Apple HIG、Material Design 3、Ant Design、Fluent 2、Carbon、Atlassian）を6つとも候補に出し、同じ画面を6通りに描いた見本を1枚の HTML で見せ、選ばれた1つのデザイン仕様を出す。「どのデザインにするか選びたい」「デザインの見本を見せて」と言われたとき、リポジトリにデザインの定義がない状態で新しい画面を作るときに使う。既存の画面の作り直しには使わない。
---

# design-pick

参考にするデザインシステムを、見本を見て1つに決める。以下、`<skill>` はこの skill のディレクトリの絶対パス。

## 1. 定義の有無を確かめる

- リポジトリのコードから、デザインの定義（テーマ、デザイントークン、色や文字の定数、共通部品、UI ライブラリの依存）を探す。例: `Theme`、`tokens`、`colors.xml`、`Assets.xcassets` の色、`tailwind.config`、`package.json` の `antd` や `@mui/material`
- 見つかったら見本を作らない。「この定義を使う」と場所（file:line）を伝えて終える
- 利用者が、定義があっても見本を見たいと言ったときだけ 2 に進む

## 2. 画面の断片を書く

作りたい画面を1つ、HTML の断片としてファイルに書く。置き場所は一時フォルダ。利用者の言葉から画面が決まらないときだけ、何の画面かを1回聞く。

- 文言は実際に使うものを書く。人名や予定などの中身は仮のものにする
- 主ボタン（`primary`）は1つにする
- 色、大きさ、余白は書かない。使えるのは次の要素と class だけで、ほかはスクリプトが `FAIL` にする
  - 要素: div section header footer h1 h2 p span ul li label input button table thead tbody tr th td
  - 配置: `stack`（縦に並べる） `row`（横に並べる） `between`（両端に寄せる） `grow`（余りを埋める）
  - 文字: `title`（画面の題） `heading` `body` `caption` `number`（大きな数字） `error`
  - 部品: `card` `field`（label と input を包む） `list`（ul に付ける） `primary` `secondary`（button にはどちらかを必ず付ける）

```html
<div class="stack">
  <h1 class="title">経費の申請</h1>
  <div class="card">
    <label class="field"><span class="caption">金額</span><input placeholder="例: 1200"></label>
    <p class="error">金額を入力してください</p>
  </div>
  <div class="row"><button class="primary">申請する</button><button class="secondary">下書きに保存</button></div>
</div>
```

## 3. 推奨を1つ決める

画面を使う場所と中身から1つ選ぶ。理由は1文で書く。

- `apple`: iPhone と iPad のアプリ
- `material`: Android のアプリ、画面幅で配置を変える Web
- `ant`: Web の管理画面、表と入力欄が多い画面
- `fluent`: 業務用の Web とデスクトップ、Microsoft 365 と並べて使う画面
- `carbon`: データの多い業務画面、角と罫線で区切る画面
- `atlassian`: チームで使う Web、カードと一覧を行き来する画面

## 4. 見本を作る

```bash
python3 <skill>/scripts/design_pick.py samples <断片.html> <保存先>/<名前>.html --title <画面名> --recommend <id> --reason <理由>
```

- 保存先は、Git リポジトリの中なら `~/Documents/<リポジトリ名>/design-pick/`、外なら `~/Documents/design-pick/`。フォルダはスクリプトが作る。同じ名前のファイルがあると `FAIL` になるので、末尾に `-2` を付ける。この作業で自分が作った見本を直すときだけ `--overwrite` を付ける
- `FAIL` が出たら断片を直して打ち直す。スクリプトと `assets/systems.json` の値は、見本を良く見せるために変えない
- `PASS` のあと画面で開き、広い幅と狭い幅で崩れがないかを見る。画面を開けない環境では未確認と伝える
- 見本は公式の値を当てた簡易な再現で、公式の部品そのものではないこと、端末にない書体は別の書体で表示されること、値は `retrieved` の日のもので、選んだあとに最新を読み直すことを利用者に伝える

## 5. 見せて選んでもらう

- html-share で載せるときは share:html-report の「ローカルのサイトに載せる」に従う。載せないときは HTML の絶対パスを渡す
- チャットには、候補の6つの名前、推奨とその理由、見本の場所を書く
- 値の出典と「未確認（仮の値）」は、見本の「使った値と出典」に出る。推奨に未確認の値があれば、何の値かも書く

## 6. 選ばれた1つの仕様を出す

```bash
python3 <skill>/scripts/design_pick.py spec <id>
```

出力の値は `retrieved` の日に保存したもの。画面を作る前に、毎回、選ばれた1つの出典を読み直して最新の値にする。

- 出力に出た出典の URL を、同じものは1回にまとめてすべて開き、値を1行ずつ照らす。記憶や一般の知識では照らさない
  - github.com のファイルは `gh api -H "Accept: application/vnd.github.raw" "repos/<owner>/<repo>/contents/<path>?ref=<branch>"` で読む。それ以外は Web ページを読むツールで読む
  - ファイルにトークン名しかないときは、そのトークンの値が載っている公式のファイルまでたどる
- 違った値は、公式の今の値に替えて仕様に書く。読めなかった値は「再確認できず（<retrieved> の値）」と書き、確認済みとして扱わない
- 利用者には、読み直した日、変わった値（前 → 今）、再確認できなかった値を伝える。変わった値が見本の見た目に効くなら、見本と違って見えることも伝える
- 読み直した仕様がデザイン仕様になる。このあとの画面はこの値だけで作り、ほかの5つの値を混ぜない
- 仕様にない部品は、その公式ページを読んで決まりを足す
- 「未確認（仮の値）」は、実装の前に公式ページか OS の既定値で確かめる。iOS と Android の標準部品は OS の既定のまま使う
- 仕様をリポジトリのファイルに書くのは、利用者が頼んだときだけ

## 値を更新するとき

`assets/systems.json` の `retrieved` が値の取得日。更新を頼まれたら、`sources` の URL を読み直して値と日付を直す。ページで確かめられない値は、出典を `null` にする。

## 完了条件

- 6つすべてが候補に出て、推奨が1つ示されている（定義がある場合は、その場所を伝えている）
- スクリプトが `PASS` を出し、見本に出典と未確認が出ている
- 選ばれたあと、1つのデザインシステムだけの仕様が出ていて、出典を読み直した日と、変わった値、再確認できなかった値が書かれている
