#!/usr/bin/env python3
"""同じ画面を6つの公式デザインシステムで描いた見本と、選んだ1つのデザイン仕様を作る。

使い方:
  design_pick.py samples <画面の断片.html> <出力.html> --title <画面名> --recommend <id> --reason <理由>
  design_pick.py spec <id>
"""
import argparse
import html
import json
import sys
from html.parser import HTMLParser
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "assets" / "systems.json"

GROUPS = [
    ("文字", ["font", "title-size", "title-line", "title-weight", "heading-size", "heading-line",
             "heading-weight", "body-size", "body-line", "caption-size", "caption-line",
             "button-size", "button-weight"]),
    ("間隔", ["space-1", "space-2", "space-3", "space-4", "space-5"]),
    ("部品", ["button-height", "button-radius", "input-height", "input-radius", "card-radius"]),
    ("色", ["primary", "on-primary", "page", "surface", "text", "text-sub", "border",
           "input-border", "danger"]),
    ("副ボタン", ["secondary-bg", "secondary-text", "secondary-border"]),
    ("表の見出し", ["th-size", "th-line", "th-weight", "th-text", "th-bg"]),
]
LABELS = {
    "font": "書体",
    "title-size": "画面の題の大きさ", "title-line": "画面の題の行の高さ", "title-weight": "画面の題の太さ",
    "heading-size": "見出しの大きさ", "heading-line": "見出しの行の高さ", "heading-weight": "見出しの太さ",
    "body-size": "本文の大きさ", "body-line": "本文の行の高さ",
    "caption-size": "補足の大きさ", "caption-line": "補足の行の高さ",
    "button-size": "ボタンの文字の大きさ", "button-weight": "ボタンの文字の太さ",
    "space-1": "間隔 1", "space-2": "間隔 2", "space-3": "間隔 3", "space-4": "間隔 4", "space-5": "間隔 5",
    "button-height": "ボタンの高さ", "button-radius": "ボタンの角丸",
    "input-height": "入力欄の高さ", "input-radius": "入力欄の角丸", "card-radius": "カードの角丸",
    "primary": "主ボタンの色", "on-primary": "主ボタンの文字の色", "page": "画面の背景",
    "surface": "カードの背景", "text": "本文の色", "text-sub": "補足の色", "border": "区切り線",
    "input-border": "入力欄の枠", "danger": "エラーの色",
    "secondary-bg": "副ボタンの背景", "secondary-text": "副ボタンの文字の色", "secondary-border": "副ボタンの枠",
    "th-size": "表の見出しの大きさ", "th-line": "表の見出しの行の高さ", "th-weight": "表の見出しの太さ",
    "th-text": "表の見出しの色", "th-bg": "表の見出しの背景",
}
KEYS = [key for _, keys in GROUPS for key in keys]

# 見本の断片に書ける要素と class。ここにない見た目の指定は、値の混在になるので受け付けない。
TAGS = {"div", "section", "header", "footer", "h1", "h2", "p", "span", "ul", "li", "label",
        "input", "button", "table", "thead", "tbody", "tr", "th", "td"}
CLASSES = {"stack", "row", "between", "grow", "card", "title", "heading", "body", "caption",
           "primary", "secondary", "field", "list", "error", "number"}
ATTRS = {"class", "type", "placeholder", "value", "checked", "disabled", "aria-label"}
VOID = {"input"}

SCREEN_CSS = """
.screen { background: var(--page); color: var(--text); font-family: var(--font); padding: var(--space-3);
  font-size: var(--body-size); line-height: var(--body-line); min-height: 100%; box-sizing: border-box; }
.screen * { box-sizing: border-box; }
.screen h1, .screen h2, .screen p, .screen ul { margin: 0; padding: 0; }
.screen h1, .screen h2 { font: inherit; }
.screen .stack { display: flex; flex-direction: column; gap: var(--space-3); }
.screen .row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.screen .between { justify-content: space-between; }
.screen .grow { flex: 1; min-width: 0; }
.screen .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--card-radius);
  padding: var(--space-3); display: flex; flex-direction: column; gap: var(--space-2); }
.screen .title { font-size: var(--title-size); line-height: var(--title-line); font-weight: var(--title-weight); }
.screen .heading { font-size: var(--heading-size); line-height: var(--heading-line); font-weight: var(--heading-weight); }
.screen .number { font-size: var(--title-size); line-height: var(--title-line); font-weight: var(--title-weight);
  font-variant-numeric: tabular-nums; }
.screen .caption { font-size: var(--caption-size); line-height: var(--caption-line); color: var(--text-sub); }
.screen .error { font-size: var(--caption-size); line-height: var(--caption-line); color: var(--danger); }
.screen button { min-height: var(--button-height); padding: 0 var(--space-3); border-radius: var(--button-radius);
  font: var(--button-weight) var(--button-size)/1.2 var(--font); border: 1px solid transparent; }
.screen button.primary { background: var(--primary); color: var(--on-primary); }
.screen button.secondary { background: var(--secondary-bg); color: var(--secondary-text);
  border-color: var(--secondary-border); }
.screen .field { display: flex; flex-direction: column; gap: var(--space-1); }
.screen input:not([type="checkbox"], [type="radio"]) { width: 100%; min-height: var(--input-height); padding: 0 var(--space-2);
  border: 1px solid var(--input-border); border-radius: var(--input-radius); background: var(--surface);
  color: var(--text); font: 400 var(--body-size)/1.2 var(--font); }
.screen input[type="checkbox"], .screen input[type="radio"] { accent-color: var(--primary); align-self: flex-start; }
.screen input::placeholder { color: var(--text-sub); opacity: 1; }
.screen .list { list-style: none; }
.screen .list > li { padding: var(--space-2) 0; border-top: 1px solid var(--border); }
.screen .list > li:first-child { border-top: 0; }
.screen table { width: 100%; border-collapse: collapse; }
.screen th, .screen td { text-align: left; padding: var(--space-2); border-bottom: 1px solid var(--border); }
.screen tbody th { font-weight: 400; }
.screen thead th { font-size: var(--th-size); line-height: var(--th-line); font-weight: var(--th-weight);
  color: var(--th-text); background: var(--th-bg); }
"""
SAMPLE_KEYS = [key for key in KEYS if f"var(--{key})" in SCREEN_CSS]

PAGE_CSS = """
:root { color-scheme: light; }
body { margin: 0; background: #ececec; color: #1c1c1c; font: 16px/1.6 system-ui, sans-serif; }
main { max-width: 1440px; margin: 0 auto; padding: 40px 24px 64px; }
.page-title { font-size: 28px; line-height: 1.4; margin: 0 0 8px; }
.pick { margin: 0 0 40px; }
.samples { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 384px), 1fr)); gap: 40px 24px; }
.sample { display: flex; flex-direction: column; min-width: 0; }
.sample-name { font-size: 16px; line-height: 24px; margin: 0; }
.mark { font-weight: 400; background: #1c1c1c; color: #fff; padding: 0 8px; margin-left: 8px; font-size: 14px; }
.fits { margin: 0 0 8px; font-size: 14px; color: #555; }
.frame { flex: 1; border: 1px solid #c4c4c4; overflow: auto; }
details { font-size: 14px; margin-top: 8px; }
summary { cursor: pointer; }
.values { width: 100%; border-collapse: collapse; background: #fff; }
.values th, .values td { text-align: left; font-weight: 400; padding: 4px 8px; border-bottom: 1px solid #ddd;
  vertical-align: top; overflow-wrap: anywhere; }
.unknown { color: #a11; }
"""


class FragmentCheck(HTMLParser):
    """断片を検査し、許可した要素、属性、文字だけから HTML を組み立て直す。

    ブラウザと HTMLParser で解釈が分かれる書き方を出力に残さないため、元の文字列は使わない。
    """

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.problems = []
        self.open = []
        self.output = []
        self.primaries = 0

    def report(self, message):
        self.problems.append(f"{self.getpos()[0]} 行目: {message}")

    def handle_data(self, data):
        self.output.append(html.escape(data))

    def handle_comment(self, data):
        self.report("コメントは使えない")

    def handle_decl(self, decl):
        self.report("宣言は使えない")

    def handle_pi(self, data):
        self.report("処理命令は使えない")

    def unknown_decl(self, data):
        self.report("宣言は使えない")

    def handle_starttag(self, tag, attrs):
        if tag not in TAGS:
            self.report(f"<{tag}> は使えない")
        # ブラウザが外側を先に閉じ、続きが見本の枠の外に出る入れ子
        if tag == "button" and "button" in self.open:
            self.report("<button> の中に <button> は置けない")
        if tag == "li" and [t for t in self.open if t in ("ul", "li")][-1:] == ["li"]:
            self.report("<li> の中の <li> は <ul> で包む")
        classes = (dict(attrs).get("class") or "").split()
        if tag == "button" and not {"primary", "secondary"} & set(classes):
            self.report("<button> には primary か secondary を付ける")
        for name, value in attrs:
            if name not in ATTRS:
                self.report(f"属性 {name} は使えない")
            elif name == "class":
                self.primaries += "primary" in (value or "").split()
                for unknown in sorted(set((value or "").split()) - CLASSES):
                    self.report(f"class {unknown} は使えない")
        rebuilt = "".join(f' {name}="{html.escape(value or "")}"' for name, value in attrs)
        self.output.append(f"<{tag}{rebuilt}>")
        if tag not in VOID:
            self.open.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.report(f"<{tag}/> は閉じタグを別に書く")

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.open or self.open.pop() != tag:
            self.report(f"</{tag}> の対応が合わない")
        self.output.append(f"</{tag}>")


def load():
    data = json.loads(DATA.read_text(encoding="utf-8"))
    if sorted(data["order"]) != sorted(data["systems"]):
        raise ValueError("order と systems の id が一致しない")
    for system_id, system in data["systems"].items():
        if set(system["values"]) != set(KEYS):
            diff = sorted(set(system["values"]) ^ set(KEYS))
            raise ValueError(f"{system_id} の値の過不足: {', '.join(diff)}")
        for key, (_, _, source) in system["values"].items():
            if source is not None and source not in system["sources"]:
                raise ValueError(f"{system_id} の {key} の出典 {source} がない")
    return data


def check_fragment(fragment):
    checker = FragmentCheck()
    checker.feed(fragment)
    if "<" in checker.rawdata:
        checker.report("タグが途中で切れている")
    checker.close()
    if checker.open:
        checker.problems.append(f"閉じていない要素: {', '.join(checker.open)}")
    if checker.primaries > 1:
        checker.problems.append(f"primary は1つにする（今は {checker.primaries}）")
    if not fragment.strip():
        checker.problems.append("断片が空")
    return checker.problems, "".join(checker.output)


def value_rows(system):
    rows = []
    for key in SAMPLE_KEYS:
        value, token, source = system["values"][key]
        if source is None:
            origin = f'<span class="unknown">未確認（仮の値）</span> {html.escape(token)}'
        else:
            origin = f'<a href="{html.escape(system["sources"][source])}">{html.escape(token)}</a>'
        rows.append(f"<tr><th>{LABELS[key]}</th><td>{html.escape(value)}</td><td>{origin}</td></tr>")
    return "\n".join(rows)


def render_samples(data, fragment, title, recommend, reason):
    samples = []
    for system_id in data["order"]:
        system = data["systems"][system_id]
        style = "; ".join(f"--{key}: {system['values'][key][0]}" for key in SAMPLE_KEYS)
        unknown = sum(1 for key in SAMPLE_KEYS if system["values"][key][2] is None)
        mark = '<span class="mark">推奨</span>' if system_id == recommend else ""
        samples.append(f"""<section class="sample" data-system="{system_id}">
<h2 class="sample-name">{html.escape(system['name'])}{mark}</h2>
<p class="fits">向く画面: {html.escape(system['fits'])}</p>
<div class="frame"><div class="screen" style="{html.escape(style)}">
{fragment}
</div></div>
<details><summary>使った値と出典（{len(SAMPLE_KEYS)} 件、うち未確認 {unknown} 件）</summary>
<table class="values">
{value_rows(system)}
</table>
<p><a href="{html.escape(system['home'])}">公式ページ</a></p></details>
</section>""")
    name = html.escape(data["systems"][recommend]["name"])
    return f"""<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}のデザイン見本</title>
<style>{PAGE_CSS}{SCREEN_CSS}</style>
</head>
<body>
<main>
<h1 class="page-title">推奨: {name}</h1>
<p class="pick">{html.escape(reason)}<br>{html.escape(title)}を、同じ文言のまま6つの値で描いた見本。値の取得日 <time datetime="{data['retrieved']}">{data['retrieved']}</time><br>書体は読み込まないため、この端末にない書体は別の書体で表示される<br>「使った値と出典」にない見た目（枠線の有無と太さ、部品の中の余白、表の本文など）は6つ共通の簡略表示で、公式の部品とは違う</p>
<div class="samples">
{chr(10).join(samples)}
</div>
</main>
</body>
</html>
"""


def render_spec(data, system_id):
    system = data["systems"][system_id]
    lines = [f"# デザイン仕様: {system['name']}", "",
             f"- 公式ページ: {system['home']}",
             f"- 値の取得日: {data['retrieved']}",
             "- ここにない値を使うときは公式ページから取る。ほかのデザインシステムの値を混ぜない"]
    for group, keys in GROUPS:
        lines += ["", f"## {group}"]
        for key in keys:
            value, token, source = system["values"][key]
            origin = "未確認（仮の値）" if source is None else system["sources"][source]
            lines.append(f"- {LABELS[key]}: {value}（{token}、{origin}）")
    return "\n".join(lines) + "\n"


def main():
    data = load()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    samples = commands.add_parser("samples")
    samples.add_argument("fragment", type=Path)
    samples.add_argument("output", type=Path)
    samples.add_argument("--title", required=True)
    samples.add_argument("--recommend", required=True, choices=data["order"])
    samples.add_argument("--reason", required=True)
    samples.add_argument("--overwrite", action="store_true", help="同じ名前の見本を作り直す")
    spec = commands.add_parser("spec")
    spec.add_argument("system", choices=data["order"])
    args = parser.parse_args()

    if args.command == "spec":
        sys.stdout.write(render_spec(data, args.system))
        return 0

    problems, fragment = check_fragment(args.fragment.read_text(encoding="utf-8"))
    if problems:
        for problem in problems:
            print(f"FAIL: {problem}", file=sys.stderr)
        return 1
    if args.overwrite and args.output.exists() and \
            'class="sample" data-system="' not in args.output.read_text(encoding="utf-8", errors="replace"):
        print(f"FAIL: 見本ではないファイルは上書きしない: {args.output}", file=sys.stderr)
        return 1
    args.output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with args.output.open("w" if args.overwrite else "x", encoding="utf-8") as output:
            output.write(render_samples(data, fragment, args.title, args.recommend, args.reason))
    except FileExistsError:
        print(f"FAIL: 同じ名前のファイルがある: {args.output}", file=sys.stderr)
        return 1
    print(f"PASS: {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
