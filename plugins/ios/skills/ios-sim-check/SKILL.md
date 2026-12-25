---
name: ios-sim-check
description: iOS シミュレータでの動作確認を、他の開発とぶつからないように空き台を借りて行う。「シミュレータで確認して」「シミュレータで見て」「sim で確認」と言われたら使う。UI を変える iOS の作業では、着手時と PR を作る前にも使い、変更前と変更後のスクリーンショットを PR に貼る。scripts/sim-lease で空き台を取得・返却し、Mobile MCP の mobile_ ツール（e2e.config.ts のあるリポジトリでは e2e の MCP）で操作・スクリーンショット取得する。実機の確認には使わない。
---

# シミュレータ確認 (sim-lease + Mobile MCP)

複数の開発が同じシミュレータを奪い合わないよう、登録簿に載せた台だけを貸し出し台帳で借りて使う。
ユーザーに手順を聞かず、以下を順に自動で実行する。

この skill の Base directory にある scripts/sim-lease を `<SIM_LEASE>` と書く。

## 0. 登録簿が無いとき

この Mac にある iPhone のシミュレータを ~/.config/sim-lease/pool.txt に登録する。台は作らない。登録する台を絞りたいときは pool.txt を直接編集する。UDID は Mac ごとに違うので、別の Mac から持ち込まない。

1. `xcrun simctl list devices available` を実行する（リダイレクトやパイプは付けない。付けるとサンドボックスの除外から外れて失敗する）
2. 出力をそのまま scratchpad の sim-devices.txt に Write で保存する
3. `<SIM_LEASE> init <scratchpad>/sim-devices.txt` を実行する

sim-lease は simctl を呼ばない。サンドボックス内からは CoreSimulatorService に届かないため、一覧の取得と起動は自分で `xcrun simctl` を打つ。

## 1. 空き台を借りる (最初に実行)

```
<SIM_LEASE> acquire <ラベル>
```

- ラベルは作業を区別できる名前にする (例: ブランチ名)
- `<SIM_LEASE> acquire --udid <UDID> <ラベル>` で台を指定して借りられる。指定した台が使用中なら空くまで待つ
- 標準出力に出た UDID が自分の台。以降のコマンドと mobile_ ツールすべてにこの UDID を渡す
- 空きが無ければ既定で 120 秒待つ。それでも無ければ exit 1 で終わる。その場合は `<SIM_LEASE> status` を見て、ユーザーに状況を報告する
- 台は新しく作らない。登録簿に無い台は使わない

## 2. 台を起動して検出する

```
xcrun simctl boot <UDID>
xcrun simctl bootstatus <UDID>
```

- 既に起動していて "Unable to boot device in current state: Booted" と出たときは、そのまま進む
- bootstatus は起動が終わるまで待つ（初回は数十秒かかる）。boot の直後は simctl で Booted と出ても Mobile MCP の一覧に出ないので、bootstatus が Finished か "Device already booted" を出すまで次へ進まない
- mobile_list_available_devices を呼び、取得した UDID が出ることを確認する。出なければ登録簿の台が消えているので、返却して `<SIM_LEASE> status` の別の台を試す旨と、ios:sim-sync で登録簿を更新できることをユーザーに報告する
- mobile_list_available_devices による確認は、4 を mobile_ ツールで行うときだけ行う。4e で e2e の MCP を使うときは省く

## 3. アプリを入れる (コード変更の確認時)

```
xcodebuild -workspace <X.xcworkspace or -project X.xcodeproj> -scheme <スキーム> -destination 'platform=iOS Simulator,id=<UDID>' -derivedDataPath <DerivedData> build
xcrun simctl install <UDID> <DerivedData>/Build/Products/<構成名>-iphonesimulator/<App>.app
```

- -configuration は指定せず、スキームの既定構成でビルドする
- スキーム、構成名、バンドル ID は対象リポジトリの指示ファイル（CLAUDE.md、AGENTS.md）か `xcodebuild -list` で調べる
- 4 を mobile_ ツールで行うときは `mobile_launch_app` (packageName: バンドル ID) で起動する。4e で e2e の MCP を使うときは `xcrun simctl launch <UDID> <バンドル ID>` で起動する

## 4. 操作して確認する

- mobile_take_screenshot で画面を取得し、画像を見て判断する
- mobile_list_elements_on_screen で要素の座標とラベルを取る
- タップは mobile_click_on_screen_at_coordinates、スクロールは mobile_swipe_on_screen、文字入力は mobile_type_keys
- 画面遷移のたびにスクリーンショットを撮り直す
- アプリ起動直後は画面が白紙のことがある。白紙なら描画待ちとみなし、同じ台でもう一度撮り直してから判断する
- UI を変えた画面では、通常のデータに加えて、データが空のとき、読み込みや通信がエラーのとき、文字列が長いときも表示して撮り、崩れや表示の抜けがないかを確かめる。アプリの操作やテストデータで作れない状態は、作れなかったと 6 の報告に書く

## 4e. e2e のあるリポジトリで確認する

リポジトリの直下に e2e.config.ts（.mts、.js、.mjs も）があるときは、4 の mobile_ ツールの代わりに e2e スキルに従い、e2e の MCP（mcp__e2e__*）で操作する。e2e の MCP は config の device で台を決めるので、借りた台を渡す config を作って open_session に渡す。

1. リポジトリの直下に `e2e.sim-lease.config.ts` を Write で作る（毎回同じ名前で上書きする）。`<base>` は元の config のファイル名、`<target>` は iOS のターゲット名、`<UDID>` は借りた台。元の ios ターゲットの mobile() に platform と device 以外の指定があれば、同じものを足す

   ```ts
   import type { E2EConfig } from 'e2e';
   import { mobile } from '@e2e-dev/mobile';
   import base from './<base>';

   export default {
     ...base,
     targets: base.targets.map((t) =>
       t.name === '<target>' ? { ...t, engine: mobile({ platform: 'ios', device: '<UDID>' }) } : t,
     ),
   } satisfies E2EConfig;
   ```

2. `open_session {config: "<e2e.sim-lease.config.ts の絶対パス>", target: "<target>"}` で開き、observe、run_code、screenshot で確かめる。返却の前に close_session する
3. テストを流すときは、この config を使わず `npx e2e run --target <target> --device <UDID>` で借りた台を渡す
4. `e2e.sim-lease.config.ts` はコミットしない。`git check-ignore e2e.sim-lease.config.ts` で除外されていなければ、git add の対象から外し、報告に1行書く
5. e2e の MCP がセッションに無いときは、e2e スキルの mcp の手順で登録してから、セッションの再起動を案内する

## 5. 返却する (確認が終わったら実行)

```
<SIM_LEASE> release <UDID>
```

- 失敗や中断のときも返却する
- 台は落とさない。他の開発が起動中のまま使っている可能性がある
- 返却し忘れても、借りてから 7200 秒で次の取得時に自動回収される

### sim-lease が sandbox で実行できないとき(`Operation not permitted`)

登録簿は ~/.config/sim-lease/pool.txt(HOME が別の場所なら、その下の .config)を Read で読む。ロックの仕組みは `mkdir` だけなので、同じ手順を手で行う。rm と rmdir が使えない環境では、返却を mv で行う。

- 借りる: `mkdir -p /tmp/sim-lease-<uid>/locks/<UDID>`(`ls /tmp/sim-lease-<uid>/locks` で他の貸出中の台を避ける。借りる前に、下の返却手順が使えることを確かめる)
- 返す: 返却先 R=/private/tmp/claude-*/sim-lease-released を毎回同じ名前で上書きし、ファイルを増やさない(R が無ければ先に `mkdir -p R`)。
  1. `mv -f <ロック>/owner R/owner-<UDID>`(owner が無ければ省く)
  2. `mv -f <ロック>/time R/time-<UDID>`(time が無ければ省く)
  3. `mv <ロック> R/`(末尾のスラッシュ付き。空のロックが R/<UDID> を置き換える。ディレクトリ単体を既存のディレクトリ名へ mv すると、その中へ入ってしまうので使わない)
- 返却後に `ls` で状態を確かめてから報告する。他の開発が借りた台には触らない。「返せない」とユーザーに報告しない

## 6. 報告する

- 確認した画面ごとにスクリーンショットの内容を言葉で説明する
- 期待どおりかどうかを明記し、崩れや不具合があれば座標と要素名を添える
- スクリーンショットを見ずに「問題ない」と言わない。取得できなかった場合はそう書く

## 7. UI を変えた PR に変更前と変更後を貼る

画面の見た目や文言が変わる差分（View、storyboard、xib、Assets、Localizable など）で PR を作るときは、変更前と変更後を同じ台、同じ画面、同じデータで撮って PR 本文に貼る。
gh には画像を上げる機能がないので、画像だけを入れた別ブランチ feature/<topic>-screenshots に push し、コミットの SHA で固定したリンクで貼る。PR のブランチには画像を入れない（マージで基点ブランチに画像が残り続けるため）。

`<SHOTS>` は /private/tmp/claude-<uid>/pr-shots-<topic>、`<CLONE>` は /private/tmp/claude-<uid>/pr-shots-<topic>-repo と書く。tmp-clean で消せるよう、どちらも /private/tmp/claude-<uid> の直下に置く。画像の名前は `<画面名>-before.png` と `<画面名>-after.png` にし、画面名は英小文字とハイフンで、key や token などの語を入れない。

1. 変更前を撮る: 実装に入る前（worktree を作った直後で、まだ基点のまま）に、3 で基点のアプリを入れ、4 の手順で確認する画面まで進めて `xcrun simctl io <UDID> screenshot <SHOTS>/<画面名>-before.png` で撮る（`<SHOTS>` が無ければ先に `mkdir -p <SHOTS>`）
   - 撮り忘れたら `~/mac_home/hooks/wt-create feature/<topic>-before --base <基点> --scratch` で基点の worktree を作り、そこでビルドして撮る。撮り終えたら `~/mac_home/hooks/wt-remove-scratch feature/<topic>-before` で消す
2. 変更後を撮る: 実装後に、変更前と同じ台、同じ画面、同じデータ、同じ向き、外観モード、文字サイズで `<画面名>-after.png` を撮る
3. 両方の画像を見て、狙った変更が写っていて、ほかの崩れがないことを確かめ、6 の報告に含める
4. 画像用ブランチに push する。作業ツリーと PR のブランチは触らず、使い捨ての clone でコミットする
   1. 作業ツリーで `git remote get-url origin` と `gh repo view --json nameWithOwner` を実行して控える
   2. `git clone --no-checkout <作業ツリーの絶対パス> <CLONE>`
   3. `cd <CLONE>` だけを1回で打つ
   4. `git remote set-url origin <控えた URL>`
   5. 初回は `git switch --orphan feature/<topic>-screenshots`。撮り直しで既にブランチがあるときは `git fetch origin feature/<topic>-screenshots` のあと `git switch feature/<topic>-screenshots`
   6. `cp <SHOTS>/*.png .` のあと `git add *.png`
   7. `git commit -m "<topic> の変更前と変更後のスクリーンショット" -m "Verified: none"`
   8. `git push -u origin feature/<topic>-screenshots`
   9. `git rev-parse HEAD` で SHA を控え、作業ツリーへ `cd` だけを1回で打って戻る
   10. `~/mac_home/hooks/tmp-clean <CLONE> <SHOTS>` で消す
5. PR 本文（`--body-file` に渡すファイル）に、画面ごとに次の節を書く。`<owner>/<repo>` は控えた nameWithOwner

   ```markdown
   ### <画面名>（左が変更前、右が変更後）
   <img src="https://github.com/<owner>/<repo>/raw/<SHA>/<画面名>-before.png" width="300"> <img src="https://github.com/<owner>/<repo>/raw/<SHA>/<画面名>-after.png" width="300">
   ```

6. PR を作ったあと、レビュー指摘の修正で画面が変わったら、変更後だけを `<SHOTS>` に撮り直して（無ければ先に `mkdir -p <SHOTS>`）4 をやり直し、新しい SHA に書き換えた本文を `gh pr edit <番号> --body-file <ファイル>` で反映する
7. 画像用ブランチは PR をマージしたあとも残す。消すとリンクが切れる。ブランチ削除の push はしない

## 補足

- 貸出状況は `<SIM_LEASE> status`
- 登録簿の場所は環境変数 SIM_LEASE_POOL、ロックの場所は SIM_LEASE_LOCKS で変えられる
