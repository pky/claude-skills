---
name: babysit
description: gh pr create で PR を作った直後から、マージできる状態の報告と、マージ後の片付けまでの決まりと手順。PR を作ったら必ず使う。babysit、PR の見張り、CI やレビューコメントの確認を頼まれたときも使う。/loop 5m での見張り、@codex review での再レビュー、指摘を直すのは3ラウンドまで、マージできる状態の条件と報告の中身、マージ後の worktree 削除とデプロイコマンドの添え方、gh でスレッドを取るコマンドを扱う。
---

# PR を作った後の流れ

## 決まり

- Herdr 内（`HERDR_ENV=1`）で PR を作った会話は、新しいペインの Claude に見張りを渡して報告し、終える。引継ぎメモで起動された見張り役、または Herdr 外で PR を作った会話が見張る。
- `/loop 5m PR #<番号> を pr-auto:babysit の「毎回の確認の手順」で確かめる` で CI（GitHub Actions があるリポジトリのみ）と Codex の自動レビューを見張る。修正は Codex、差分レビューは実装の文脈を持たない fresh-reviewer が行い、コミットと push まで進める。妥当でない指摘は理由をスレッドに返信し、resolve はレビュアーに任せる。
- Codex のレビューは PR を開いたときだけ自動で走る。以後の push のたびに PR に `@codex review` とコメントし、Codex のサマリーにあるコミットが最新のコミットと一致したらレビュー済みとみなす。
- 指摘の修正は、同じ種類の間違いをほかの箇所でも探して一度に push し、1 PR で3ラウンドまで。3回直しても新しい指摘が続くなら、それ以上は直さず、残る指摘の一覧と、作り方を見直すべきかの判断を、「毎回の確認の手順」の `返事待ち:` の行を付けて利用者に報告する。ループを続け、新しい指摘を一覧に足す。
- CI があれば green、Codex レビューが最新、未解決スレッドがすべて修正済みか、理由を返信済みでその後の新しい指摘がなければ、マージできると1回報告してループを止める。マージまでは監視しない。報告には、理由を返信した未修正の指摘、PR の変更点を2〜3行、人が理解してからマージすべき箇所を file:line 付きで最大3つ（データを壊しうる変更、権限や秘密情報、CI や設定、あとで真似される設計の決め方。該当なしは「なし」）、テストとレビューが見ていない部分（実機での動作、ネットワークの失敗、既存データの移行など）を書く。
- 利用者からマージを聞いたら、worktrunk:worktree-flow に従って対象の worktree とローカルブランチを消す。片付けの報告には、PR の変更範囲に合うデプロイコマンド（例: web だけなら Hosting、Functions やルールも変えたらその分）をビルドなどの前準備から貼れる形で添える。デプロイは実行しない。
- 利用者から PR をマージせずに閉じたと聞いたら、worktrunk:worktree-flow の閉じた PR の手順（`wt-remove-closed`）で worktree とブランチを消す。デプロイコマンドは添えない。

## Herdr の中での渡し方

1. `<TMPDIR>/babysit-handoff/<リポジトリ名>-<PR 番号>.md` に引継ぎを書く。`<TMPDIR>` は sandbox 内で実行した `printenv TMPDIR` の出力の絶対パス。sandbox の外では別の場所が返る。会話ごとの scratchpad は元の会話が終わると読めなくなる恐れがある。
   - 1行目は「この会話は PR #<番号> の見張り役。pr-auto:babysit の決まりで見張り、別の会話へ渡さない」
   - 2行目は「最初に `cd <worktree の絶対パス>` だけを1回実行してから作業する」
   - PR の URL と番号、リポジトリ、ブランチ、基点ブランチ、worktree の絶対パス、元のペイン（`printenv HERDR_PANE_ID` の出力）
   - 仕様と完了条件の要点・正本の場所、指示ファイルの検証コマンドと通した検証、修正範囲・禁止操作（テスト変更など）・残件
   - 高リスク領域（認証、権限、データの削除・移動・上書き、同期、課金）に触れるか。core:codex-handoff の scripts/risk-level の1行目が high か、自分で触れると判断したなら修正後の fresh-reviewer に `opus`、それ以外は `sonnet` を指定する。
2. herdr:codex-in-herdr に従い、`--cwd <メインの作業ツリー>`（`git worktree list` の先頭）でペインを分割し、pane_id を控える。worktree では割らない。Claude Code が起動場所と現在地に `.claude/.cc-writes` を作り直すため、worktree で起動すると片付け後に空フォルダが残る。
3. `herdr agent start babysit-<リポジトリ名>-<PR 番号> --kind claude --pane <pane_id> -- --model sonnet` で起動する。agent 名は起動中の agent 内で一意、1〜32文字。リポジトリ名は小文字化し、小文字・数字・`-`・`_` 以外は `-` に置き換え、必要なら切り詰める。
4. `herdr agent prompt <pane_id> "Read <メモの絶対パス> and follow it. Run pr-auto:babysit for PR #<番号>." --wait --until working --timeout 60000` で渡す。起動か引継ぎが失敗したら `herdr agent read <pane_id>` で原因を調べて報告し、元の会話が見張る。
5. 引継ぎが済んだら、元の会話はメインの作業ツリーへ `cd` だけを1回実行する。元の会話も片付け後に空フォルダを再作成しないようにする。PR の URL、渡し先の pane_id、メモの絶対パスを報告し、末尾に「次の依頼は /clear のあとか新しい会話で始める」と書く。ペインは片付け完了まで開いておく。
6. 見張り役は最初に `printenv HERDR_PANE_ID` の出力を「見張り役のペイン: <pane_id>」としてメモの末尾に追記する。マージできる状態を報告したら、元の会話が /clear 後も利用者に伝えられるように `herdr agent prompt <元の会話のペイン> "PR #<番号> is ready to merge. Tell the user. After the user says it was merged, run: herdr agent prompt <見張り役の pane_id> 'PR #<番号> was merged. Clean up per pr-auto:babysit.' Memo: <メモの絶対パス>"` で知らせる。元の会話は「PR #<番号> はマージできます。今まで通りメインの作業ツリーでマージしてください」と利用者に伝える。
7. 見張り役が /loop を始められないか、gh の認証切れなどで3回続けて確認できない場合は、原因をメモの末尾に追記して `herdr agent prompt <元の会話のペイン> "PR #<番号> babysit is not watching. Read <メモの絶対パス>."` で知らせる。元の会話はメモの末尾を読み、見張れていないことと原因を利用者に伝える。
8. 利用者からマージを聞いた元の会話は、`herdr agent prompt <pane_id> "PR #<番号> was merged. Clean up per pr-auto:babysit."` で見張り役に片付けを渡す。pane_id は見張り役の知らせか、引継ぎメモ末尾の「見張り役のペイン」の行から取る。見張り役だけが自分の /loop を止めて片付ける。元の会話は `herdr agent wait <pane_id> --timeout 600000` で完了を待ち、`herdr agent read <pane_id>` で読んだ報告を利用者に伝え、`herdr pane close <pane_id>` で閉じる。

## 毎回の確認の手順

- 各回、報告済みの記録 `<TMPDIR>/babysit-handoff/<リポジトリ名>-<PR 番号>-reported.md` を読む。`<TMPDIR>` は sandbox 内で実行した `printenv TMPDIR` の出力の絶対パス。未作成なら伝えたことはないとみなし、/loop で要約される会話の記憶に頼らない。
- PR 番号・ブランチ・基点を照合し、draft でないこと、マージ可否、CI、レビュー判定、新しいコメントと未解決スレッドを確認する。bot のサマリーは参考にし、指摘はコードと照らす。古いコードへの指摘は outdated か最新のコミットで修正済みかを確認する。修正はテストやビルドを通してから push し、確認をやり直す。
- 最後の報告の前に、PR の状態、未解決スレッド、最近のコメント、手元の `git status` をもう一度見る。
- 報告には最新 SHA、CI の名前と結果、未解決スレッド数、走らせたテスト、手を付けずに残した未コミットファイルを書く。通常の回は記録と比べ、直した指摘と push したコミット、理由を返信した指摘、CI の変化、新しい未解決スレッドだけを書く。変わらなければ「変化なし」の1行。マージ可能時と3ラウンドを超えたときは記録済みの内容も含めて決まりどおり報告する。
- 利用者の判断がないと進められないこと（3ラウンドを超えたあとの方針、完了条件が変わる選択など）が新しく出た回だけ、応答の最後の行を `返事待ち: #<番号> <決めてほしいことと推奨を1文で>` にする。この行が窓口への知らせになる。報告済みの記録に `判断待ち: <内容>` を足してから書く（窓口もこの記録を読む）。同じ判断が記録にあって答えがまだない回は、残る指摘が増えてもこの行を書かず、「判断を待っています」とも書かない。答えを聞いたら、記録に `判断済み: <内容>` を足す。マージできる報告と見張れない報告には、この行を付けない。
- 伝えた内容は毎回、報告済みの記録に1件1行で追記する。

## gh のコマンド

`<owner>` と `<repo>` は `gh repo view` の値、`<skill_dir>` は Base directory の絶対パス。

```bash
gh pr view <number> --json number,state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,statusCheckRollup,url
gh repo view --json owner,name
gh api graphql -F query=@<skill_dir>/review-threads.graphql -f owner=<owner> -f repo=<repo> -F number=<number>
```

許可確認で拒否されないよう、GraphQL クエリはファイルで渡す。`hasNextPage` が true の間は `-f cursor=<endCursor の値>` を足して1ページずつ取り、`isResolved` が false のスレッドを読む。jq やシェルの変数・ループは使わない。

PR の本文とコメントは scratchpad のファイルを `--body-file` で、スレッドへの返信は `gh api` に `-F body=@<ファイル>` で渡す。gh のコマンド行にバッククォートを入れると `gh *` の除外が効かず、sandbox 内で GitHub への通信が拒否される。
