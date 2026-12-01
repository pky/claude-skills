# claude-skills

pky の自作スキルを Claude Code と Codex のプラグインとして配るマーケットプレイス。

## 入れ方

```text
/plugin marketplace add pky/claude-skills
/plugin install core@pky-skills
```

- core: どの環境でも使う作業の型（completion-criteria）
- pr-auto: PR を作った後の見張りと片付け（babysit）。PR を自動で進めたくない環境では入れない
- worktrunk: Worktrunk（wt）で worktree を作る・消す手順（worktree-flow）。セッション開始時に、マージ済み PR の worktree が残っていれば ~/.claude/hook-observe.log に記録する
- herdr: Herdr のペインで Codex を動かす手順（codex-in-herdr）
- clip: 記事や X の投稿を必要な部分だけ読み、自分の環境に合うかを照合する（clip）
- retro: 会話記録から止められた操作、繰り返す失敗、守られなかった指示を集めて直す先を提案する（retro）
- guard: ~/.claude がリンクのとき、リンクのパスを使う Read、Grep、Glob、Bash を止めて実体のパスを案内する。毎回の発言時に、返答を短くする決まりを渡す
- ios: iOS シミュレータを他の開発とぶつからないように借りて動作確認する（ios-sim-check）。初回は skill が `sim-lease init` で、その Mac のシミュレータを登録簿（~/.config/sim-lease/pool.txt）に書き出す。実機の確認（ios-device-check）は ~/works/mobile-mcp-tools の start-wda.sh で WebDriverAgent を起動して使う
- doc: ドキュメントや手順書を、目次と図の入った1枚の HTML で作る（html-doc）。図は stack-diagram と diagram-design、推敲は yomiyasu を使うので、3つとも「外部スキル」の節の手順で入れておく

PR を自動で進めたくない環境では pr-auto を入れない。

更新は `/plugin marketplace update pky-skills` で取り込む。

## Codex での入れ方

同じリポジトリを Codex に登録し、必要なプラグインを導入する。

仕事Macの既存設定を保全して導入する場合は、[Codex単独統括環境の導入手順](docs/codex-setup.md)をCodexへ渡す。

```bash
codex plugin marketplace add pky/claude-skills --ref main
codex plugin add core@pky-codex-skills
codex plugin add pr-auto@pky-codex-skills
codex plugin add worktrunk@pky-codex-skills
codex plugin add herdr@pky-codex-skills
```

HTML 文書、iOS の動作確認、記事の確認に使うプラグインは、必要なものを追加する。

```bash
codex plugin add doc@pky-codex-skills
codex plugin add ios@pky-codex-skills
codex plugin add clip@pky-codex-skills
```

- doc は `html-doc` を提供する。図の作成と日本語の推敲に使うスキルは「外部スキル」の節を参照する。
- ios は `ios-sim-check` と `ios-device-check` を提供する。Mobile MCP と、対象リポジトリが使う場合は e2e スキルと e2e MCP を用意する。実機には WebDriverAgent の起動手順も必要。
- clip は Codex の `$` スキル選択から `clip` を選び、URL と必要に応じて `my` または `all` を続ける。

Codex 版は `git push` を実行せず、worktree やブランチも自動削除しない。削除は対象を明示した依頼がある場合だけ行う。

更新は次のコマンドで取り込む。

```bash
codex plugin marketplace upgrade pky-codex-skills
```

Claude Code 用カタログは `.claude-plugin/marketplace.json`（`pky-skills`）、Codex 用は `.agents/plugins/marketplace.json`（`pky-codex-skills`）。core・pr-auto・worktrunk・herdr の Codex 版は `codex/plugins/` にあり、doc・ios・clip は `plugins/` 配下のスキルと同梱資材を両環境で共有する。

## 外部スキル

自作ではないスキル。中身はこのリポジトリに入れず、配布元から入れる。

- security-audit: `npx skills add cloudflare/security-audit-skill --skill security-audit` https://github.com/cloudflare/security-audit-skill
- stack-diagram: `npx skills add caru-ini/stack-diagram` https://github.com/caru-ini/stack-diagram
- diagram-design は Claude Code では `/plugin marketplace add cathrynlavery/diagram-design` のあと `/plugin install diagram-design@diagram-design`。Codex では `codex plugin marketplace add cathrynlavery/diagram-design` のあと `codex plugin add diagram-design@diagram-design`。[配布元](https://github.com/cathrynlavery/diagram-design#install)
- yomiyasu: `npx skills add nanaism/yomiyasu` https://github.com/nanaism/yomiyasu
- herdr-automations、herdr-gpui-browser、herdr-mods: 出所未確認（Herdr アプリに付いてくるものと思われる）
