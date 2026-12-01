---
name: codex-in-herdr
description: Herdr の中（HERDR_ENV=1）で Codex を起動、待機、追加指示、終了させるときの手順。Codex に探索、テスト作成、実装、レビューを出す前に必ず使う。ペインの分割先の決め方、herdr pane run、herdr agent wait、herdr agent prompt、herdr pane close を扱う。
---

# Herdr のペインで Codex を動かす

Herdr の中では Codex を Herdr のペインで動かす。サイドバーで実行中か完了かが見えるようにするため。裏で codex exec を流してログに書く方式は使わない。手順は次のとおり。

- ペインを作る前に `herdr pane layout --current` で今の配置を見て、分割先と方向を決める。左右は2列まで
  - 自分（Claude）しかいないとき: `herdr pane split --current --direction right --no-focus --cwd <worktree>`
  - 右列があるとき: 自分と x が同じペインを左列、x が大きいペインを右列として数える。右列の数が左列以下なら右列、多ければ左列を選び、その列で一番高いペイン（同じ高さなら下のもの）を `herdr pane split <pane_id> --direction down --no-focus --cwd <worktree>` で上下に割る
  - 分割は1回ずつ行い、前の split の結果が返ってから次を割る
  - 返る pane_id を控える
- `herdr pane run <pane_id> "~/mac_home/hooks/codex-sol '<短い英語のプロンプト>'"` で起動する。名前付きの権限プロファイルを使う Mac では、Codex 設定の既定を継承する。名前付きプロファイルがない環境では、親の許可を超えないサンドボックスを確認して指定する。codex-sol はモデル一覧から最新の Sol を選んで `-c model=` で渡すので、config.toml の model が別のモデルのままでも最新の Sol で動く。`codex` を直接打たない。pane run は引数をつなげて1行のシェルコマンドにするので、全体を1つの文字列にし、プロンプトは内側の単引用符で囲む。長い指示はファイルに書き、そのパスをプロンプトで渡す
- 完了待ちは `herdr agent wait <pane_id>` をバックグラウンドで動かす。起動直後は Herdr が Codex を認識する前で agent_not_found になるので、先に `herdr agent wait <pane_id> --until working --timeout 60000` で起動を確かめ、失敗したら数秒おいてもう一度呼ぶ。結果は `herdr pane read <pane_id>` で読む
- `codex review` は Herdr に Codex として認識されないので、`herdr agent wait` では待てない（agent_not_found のまま）。出力をファイルに向け、最後に終了コードの行を書かせて起動する: `herdr pane run <pane_id> "~/mac_home/hooks/codex-sol review --base <基点> > <出力ファイル> 2>&1; echo REVIEW_EXIT=\$? >> <出力ファイル>"`。待つ側は、`REVIEW_EXIT=` の行が出るまで grep を繰り返すスクリプトを scratchpad に置き、バックグラウンドで動かす。この行は正常に終わっても異常に終わっても出る。pgrep のプロセス名や、出力の途中の文言（tokens used など）では待たない。どちらも終わりと一致せず、待ちが止まらなかったり早く切れたりする。`--base` と指示文は一緒に渡せない
- 同じ作業への追加指示（レビュー指摘の修正など）は、起動中の Codex に `herdr agent prompt <pane_id> "<短い英語のプロンプト>" --wait --until working --timeout 30000` で送る
- テスト作成と実装は別セッションにする。同じペインを使い回すときは `herdr pane send-text <pane_id> "/quit"` と `herdr pane send-keys <pane_id> enter` で前の Codex を閉じてから起動し直す
- 作業が終わったら、結果を `herdr pane read` で読み、コミットまで済んだことを確かめてから `herdr pane close <pane_id>` でペインを閉じる。閉じると画面の履歴も消えるので、読む前には閉じない
