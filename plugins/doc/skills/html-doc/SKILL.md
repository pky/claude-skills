---
name: html-doc
description: ドキュメントや手順書を、外部の資源に頼らない1枚の HTML で作る。目次、要約、更新日、印刷用のスタイルを入れ、図は stack-diagram か diagram-design で作り、日本語は yomiyasu で推敲し、html-share で公開して URL を返す。ドキュメント、手順書、設計資料、説明資料、まとめを作ってと頼まれたときに使う。README や AGENTS.md などリポジトリの Markdown を直すときは使わない。
---

# html-doc

ドキュメントと手順書を、テキストではなく見やすい1枚の HTML で作る。

## 1. 保存先

- 作業ディレクトリが Git リポジトリなら `~/Documents/<リポジトリ名>/`、そうでなければ `~/Documents/` 直下
- `<リポジトリ名>` は作業ディレクトリのフォルダ名
- 名前は内容が分かる英小文字とハイフン（例: `release-procedure`）。以下 `<名前>` と書く
- 同じフォルダに次のファイルを置く
  - 下書き: `<名前>.draft.html`。書くのも直すのもこのファイル
  - 完成: `<名前>.html`。6 で下書きから作る。手で直さない
  - 図: `<名前>-fig1.svg`（diagram-design）か `<名前>-fig1.png`（stack-diagram）と、`<名前>-fig1.diagram.html`（その skill の出力の HTML）。2枚目からは fig2、fig3
- 書き始める前に、同じ名前のファイルがあれば上書きしてよいか利用者に確かめる。自分がこの作業で作ったファイルを 6 と 7 の繰り返しで上書きするときは確かめない
- リポジトリの中には置かない

## 2. 雛形から書く

`assets/template.html` を `<名前>.draft.html` として保存先に写して、中身を書き換える。雛形のタイトル、日付、仮置きの図（透明の GIF）、例の表と手順は、すべて本文に置き換えるか消す。図がない文書では `<figure>` ごと消す。雛形にある次の部品は消さない。

- `<nav id="toc">` の目次。h2 はすべて目次に載せ、h3 は必要なものだけ載せる。見出しには必ず id を付ける
- `<section id="summary">` の要約。結論を先に、3行前後
- 見出し下の `<time datetime="YYYY-MM-DD">` の更新日。今日の日付にする
- `<style>` の `@media print`（印刷と PDF 用）とダーク表示の設定

手順書は `<ol class="steps">` を使い、各手順に `<div class="check">` の確認方法を付ける。確認方法は、打つコマンドと期待する結果、または画面で見る場所と期待する表示。

## 3. 文章の決まり

- 体言止めを基本にする。「です」「ます」「でした」「ました」「ません」「でしょう」「ましょう」は使わない。文で終えるときは「〜する」「〜になる」の形にする
- 太字、斜体、絵文字は使わない。強調したい内容は見出し、箇条書き、`.warn` の注意書きで表す
- 表は使ってよい。項目と値の対応、比較、一覧に使う
- コマンド、ファイル名、設定名は `<code>`、複数行は `<pre><code>`
- 外部への参照は `<a href>` のリンクだけ。CSS、フォント、画像、スクリプトを CDN や外部 URL から読まない
- 同じ情報を2か所に書かない。要約に書いたことを本文で言い直さない

見た目:

- 雛形の `<style>` に装飾を足さない。足すのは、なければ内容が読めないものだけ。迷ったら足さない
- 使わない: 斜体（`font-style: italic`、`<em>`、`<i>`）、グラデーション、影、半透明のカード、片側だけの太い境界線、色付きのラベルやバッジ、見出しの飾りのアイコン、日本語の本文の `letter-spacing`
- 強調は見出し、並び順、余白、`.warn` の注意書きで表す。色は雛形にある色だけを使う

## 4. 図

- 図は種類で skill を分けて呼ぶ。ここで手順を書き写さず、呼んだ skill の手順に従う
  - 製品やサービスのロゴを並べる構成図（技術スタック、インフラ、サービスのつながり）: stack-diagram skill
  - それ以外の図（シーケンス、フローチャート、状態遷移、ER、タイムライン、スイムレーンなど）: diagram-design skill
- diagram-design ではシステムフォントを指定し、Google Fonts を読み込ませない。スタイルガイドの初回確認では既定の見た目を選び、色だけを雛形の配色に替えるよう指定する: 背景 `#ffffff`、文字と枠 `#1f2328`、補助の文字と矢印 `#59636e`、罫線 `#d1d9e0`、強調 `#0969da`。既定の強調色（こげ茶の `#bf4520`）は使わない
- 図の中の文字にも 3 の決まりを当てる。日本語の図は `lang="ja"` にする
- 呼んだ skill の出力の HTML を `<名前>-fig1.diagram.html` として保存する。diagram-design の図は、その skill の SVG の書き出し手順（システムフォントの指定を付ける）で `<名前>-fig1.svg` に書き出す。stack-diagram の図は、その skill の書き出し手順でライトの PNG を1枚だけ `<名前>-fig1.png` に書き出す（Playwright が要る）。図を直すときは diagram.html を直して書き出し直す
- 下書きの `<figure>` に `<img src="<名前>-fig1.svg">`（stack-diagram なら `.png`）と書く。srcset は使わない。6 で SVG は data URI の `<img>` に、PNG はインラインの `<svg>` 内の `<image>` に埋め込む
- 各図に `<figcaption>`（「図1 〜」）と、内容が分かる `alt` を付ける

## 5. 推敲

本文を書き終えたら yomiyasu skill を呼び、本文の日本語を推敲する。推敲で 3 の決まりが崩れていないかも見る。

## 6. 1ファイルにまとめる

画像を data URI にして完成のファイルに埋め込む。埋め込みのスクリプトは html-report skill にある。`<skill>` はこの skill のディレクトリ、`<report>` は html-report skill を呼んで得たそのディレクトリ、`<保存先>` は 1 で決めたフォルダ。どれも絶対パスで書く。
`inline_images.py` は SVG の `<img>` を data URI に、PNG の `<img>` をインラインの `<svg>` に置き換える。html-report skill が見つからないとき（share プラグインが入っていない）は、下書きから `<figure>` を要素ごと消して図を入れずに書き、下書きをそのまま `<名前>.html` に写して、完了報告にそのことを書く。

```bash
python3 <report>/scripts/inline_images.py <保存先>/<名前>.draft.html <保存先>/<名前>.html
```

下書きと図のファイルは、あとで直すときのために残す。

## 7. 検査

```bash
python3 <skill>/scripts/check_doc.py <保存先>/<名前>.html
```

`FAIL:` の行が違反の場所と前後の文字を示す。FAIL が出たら下書きを直し、6 から打ち直す。完成のファイルは直さない（6 で上書きされる）。`PASS` が出るまで繰り返し、検査を通さずに完了としない。
完成の HTML に PNG の `<img>` が残っている場合は `check_doc.py` が `FAIL` を出す。

## 8. 公開

完成の `<名前>.html` を html-share で公開する。html-report skill を呼び、その「7. 公開」に従って打つ。そこでの `<skill>` は html-doc でなく html-report のディレクトリ。出力の1行が文書の URL。html-report skill が見つからないとき（share プラグインが入っていない）は公開を飛ばし、完了報告に開くコマンドを書く。

## 完了条件

- 保存先に1枚の HTML があり、check_doc.py が `PASS` を出す
- 図があるときは diagram-design の SVG か stack-diagram の PNG を埋め込んでいる。diagram-design の図に `#bf4520` が残っていない
- yomiyasu で推敲した
- html-share publish が URL を出した（share プラグインがないときを除く）

## 完了報告

- 文書の URL（html-share publish の出力）
- 保存先の絶対パス
- check_doc.py の結果
- 図の数と、図ごとに使った skill（stack-diagram か diagram-design）
- 公開しなかったときだけ、ブラウザで開くコマンド（`open <名前>.html` の絶対パス）。sandbox では open が使えないため、利用者に打ってもらう
