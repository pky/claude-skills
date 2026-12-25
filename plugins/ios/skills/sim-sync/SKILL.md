---
name: sim-sync
description: iPhone のシミュレータを最新の iOS に入れ替え（作成と古い台の削除）、ios-sim-check の登録簿（pool.txt）を今ある台に合わせる。Xcode を更新したあと、シミュレータを手で作成か削除したあと、「シミュレータを入れ替えて」「シミュレータの台帳を更新して」と言われたときに使う。動作確認で台を借りるときは ios-sim-check を使う。
argument-hint: "[pool]"
---

# シミュレータの入れ替えと登録簿の更新

引数が `pool` なら、台の作成と削除をせず、1 のあと 5 だけを行う。

この skill の Base directory の隣にある ../ios-sim-check/scripts/sim-lease を `<SIM_LEASE>` と書く。`xcrun simctl` は、リダイレクトやパイプを付けずに1つずつ打つ（付けるとサンドボックスの除外から外れて失敗する）。

対象は iPhone だけ。iPad、Apple Watch などの台は作らず、消さない。

## 1. 現状を調べる

- `<SIM_LEASE> status` で、登録簿の台と貸出状況を見る。登録簿が無ければ、ios-sim-check の「登録簿が無いとき」の手順で作って終える
- `xcrun simctl list devices` で、使えない台（unavailable）も含めて今ある台を見る
- `xcrun simctl list runtimes` で、使える iOS のうち一番新しいものを「最新の iOS」とする。Xcode より古いままでも、ランタイムはダウンロードせず、報告に書く
- ~/.config/sim-lease/pool.txt を Read で読み、行頭に `#` を付けて貸し出しから外した台を控える

## 2. 分類する

「使う機種」は、登録簿の名前から末尾の `-iOS<バージョン>` を除いたもの。登録簿の台がすでに消えていても、名前から機種を決める。利用者が残す機種や要らない機種を言ったときは、そちらを優先する。

- 作る: 使う機種のうち、最新の iOS の台が無いもの。1機種1台
- 消す候補: 使う機種の、最新より古い iOS の台と、使えない台
- 聞く: 使う機種にない iPhone。利用者が作った台か、Xcode や AI が作った台かは区別できない
- 触らない: `#` で外した台と、使用中の台

## 3. 作る

`xcrun simctl create "<機種名>" "<機種名>" <ランタイムの識別子>` を実行する。機種名は `xcrun simctl list devicetypes` の表記に合わせる。作れない機種は、ほかの機種で代えずに報告し、その機種の古い台は消す候補から外す。

## 4. 消す

消すと、台の中のアプリとデータも消えて戻せない。

1. 消す候補と「聞く」の台を、機種、iOS、起動中かどうかを付けて利用者に見せ、消してよいかを1回で聞く。利用者がこの会話で機種を名指しして削除を頼んだ台は、聞き直さない。答えが出るまで消さない
2. 登録簿にある台は、消す直前に `<SIM_LEASE> acquire --udid <UDID> sim-sync 0` で借りる。借りられなければ使用中なので、消さずに報告する。借りた台は返却しない（5 で登録簿から外れるまで、ほかの作業に貸さないため）
3. `xcrun simctl delete <UDID>` を、了承された台の UDID を並べて実行する。`delete all` と `delete unavailable` は、見せていない台まで消すので使わない
4. 削除に失敗した台は `<SIM_LEASE> release <UDID>` で返却する

## 5. 登録簿を更新する

1. `xcrun simctl list devices available` を実行し、出力を省かずに scratchpad の sim-devices.txt に Write で保存する
2. `<SIM_LEASE> sync <scratchpad>/sim-devices.txt` を実行する。一覧に無い台が外れ、新しい iPhone が末尾に足される
3. 残すが貸し出さないと利用者が言った台は、pool.txt のその行の頭に `# ` を付ける
4. `<SIM_LEASE> status` の台が、5-1 の一覧の iPhone から `#` の台を除いたものと同じかを確かめる

登録簿への書き込みが hook か sandbox に止められたら、別の方法で書かず、止められた理由を報告する。

## 6. 報告する

作った台、消した台、登録簿の今の台を、機種と iOS で書く。作れなかった機種と、使用中で消さなかった台があれば理由を添える。
