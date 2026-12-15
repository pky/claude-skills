---
name: android-sim-check
description: Android エミュレータでの動作確認を、利用者に頼まず自分でエミュレータを起動して行う。「エミュレータで確認して」「Android で見て」と言われたとき、Android のリポジトリで「シミュレータで確認して」と言われたときに使う。Bash の sandbox では emulator が起動しないので herdr のペインで起動し、adb と Mobile MCP の mobile_ ツールで操作・スクリーンショット・ログ取得をする。iOS には使わない。
---

# Android エミュレータ確認 (herdr + adb + Mobile MCP)

利用者に起動や手順を聞かず、以下を順に自動で実行する。エミュレータの起動を利用者に頼まない。

## 0. 呼び名

- `<SDK>`: Android SDK の場所。`$ANDROID_HOME`、`$ANDROID_SDK_ROOT`、対象リポジトリの local.properties の `sdk.dir`、`~/Library/Android/sdk` の順に、最初に見つかったもの
- `<ADB>`: `<SDK>/platform-tools/adb`
- `<EMU>`: `<SDK>/emulator/emulator`
- `<SERIAL>`: エミュレータの serial。`<ADB> devices` に出る名前で、最初の1台は `emulator-5554`
- `<WAIT_BOOT>`: 対象リポジトリの直下で `sh <この skill の Base directory>/wait-boot <SERIAL>`。SDK は上と同じ順で自分で探す。起動完了で `booted`、期限切れで `timeout: <adb が最後に返した内容>`、adb が見つからなければすぐ `adb not found` を出す。秒数は2つ目の引数で変えられる（既定180）

## 1. 起動済みかを見る

```
<ADB> devices
```

- adb は Bash の sandbox でも動く。`emulator-5554` などが `device` で出ていれば、その台をそのまま使う。起動途中でも `device` と出るので、`<WAIT_BOOT>` で `booted` を確かめてから 3 へ進む
- 他の作業が使っている台かもしれないので、起動済みの台は落とさない

## 2. herdr のペインで起動する

Bash の sandbox で `<EMU>` を動かすと、`<SDK>/emulator/lib64` の dylib が読めず `blocked by sandbox` で落ちる。起動は sandbox の外で動く herdr のペインで行う。

1. `herdr pane split --current --direction right --no-focus --cwd <作業ツリー>` を実行し、返ってきた `pane_id` を控える
2. `herdr pane run <pane> "<EMU> -list-avds"` のあと `herdr pane read <pane> --lines 15` で AVD 名を読む。利用者が台を指定していなければ一覧の先頭を使う
3. `herdr pane run <pane> "<EMU> -avd <AVD 名> -no-snapshot-save"` で起動する
4. `<WAIT_BOOT>` を実行し、`booted` が出るまで待つ（Bash の timeout は 200000 ms を指定する）

herdr の外（HERDR_ENV が空）のときは、同じ起動コマンドを Bash の `run_in_background` で試す。sandbox で落ちたら、試した手段と出力を添え、sandbox の外で動く手段がないことを1行で書いて、利用者にエミュレータの起動を頼む。

## 3. アプリを入れる (コード変更の確認時)

```
./gradlew :app:assemble<Flavor>Debug
<ADB> -s <SERIAL> install -r <APK のパス>
```

- ビルドは時間がかかるので `run_in_background` で流す。APK は `find app/build/outputs/apk/<flavor>/debug -name "*.apk"` で探す
- flavor と applicationId は対象リポジトリの app/build.gradle（または build.gradle.kts）で調べる。デバッグ用の切り替え（Remote Config の上書きなど）が効く flavor を選ぶ
- 起動は mobile_launch_app (packageName: applicationId)

## 4. 操作して確認する

- mobile_list_available_devices で `emulator-5554` などの id を取り、以降の mobile_ ツールに渡す
- 画面要素は mobile_list_elements_on_screen で取り、タップは mobile_click_on_screen_at_coordinates、スクロールは mobile_swipe_on_screen
- mobile_take_screenshot は maxSize 800 で撮る。legacy robot mode では clip が使えない
- 「System UI isn't responding」が出たら「Wait」を押して進める（起動直後のエミュレータでよく出る）
- アプリ起動直後はスプラッシュや白紙のことがある。撮り直してから判断する

## 5. ログで確かめる

- 台が複数あると `-s` なしの adb は失敗するので、台に向かう adb は必ず `<ADB> -s <SERIAL>` で打つ
- 取る前に `<ADB> -s <SERIAL> logcat -c` で消し、mobile_terminate_app と mobile_launch_app でアプリを起動し直してから `<ADB> -s <SERIAL> logcat -d -s "<タグ>:*"` で取る。タグは zsh のグロブにならないよう引用符で囲む
- 出力が大きいと tool-results に保存される。その場所は Bash の sandbox から読めないことがあるので Read で読む
- SDK のログが既定で出ないときは、`<ADB> -s <SERIAL> shell setprop log.tag.<タグ> VERBOSE` を打ってから取る（例: Google Mobile Ads は `Ads`。要求の `slotname=` が広告ユニット、`format=` がサイズ）
- アプリ側のログが実際に使った値を出しているとは限らない。確かめたい値は、SDK が送った要求のログで見る

## 6. 片付け

- エミュレータは落とさず、herdr のペインも閉じない（閉じるとエミュレータが止まる。他の作業が使っている可能性がある）
- setprop で変えたログの設定はそのままでよい（エミュレータの再起動で消える）

## 7. 報告する

- 確認した画面ごとにスクリーンショットの内容を言葉で説明し、ログで確かめたことは該当の行を添える
- 期待どおりかを明記する。スクリーンショットを見ずに「問題ない」と言わない
