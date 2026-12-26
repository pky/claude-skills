#!/usr/bin/env python3
"""画面の構成案を並べた見本、同じ画面を6つの公式デザインシステムで描いた見本、選んだ1つのデザイン仕様を作る。

使い方:
  design_pick.py layouts <構成案.json> <出力.html> (--system <id> | --values <値.json>)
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

CURRENT = "今の構成"
KINDS = ("情報", "操作", "状態")
KEEP = "残す"
CHANGES = ("まとめる", "消す")
SAMPLE_MARK = 'class="sample" data-system="'
LAYOUT_MARK = 'class="sample" data-layout="'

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
LAYOUT_CSS = """
.samples.wide { grid-template-columns: minmax(0, 1fr); }
.changes { margin: 8px 0 0; padding-left: 24px; font-size: 14px; }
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
        self.controls = []
        self.label_has_input = False

    def report(self, message):
        self.problems.append(f"{self.getpos()[0]} 行目: {message}")

    def handle_data(self, data):
        self.output.append(html.escape(data))
        if self.controls and {"button", "label"} & set(self.open):
            self.controls[-1][1].append(data)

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
        if tag == "label":
            self.label_has_input = False
        if tag == "input" and "label" in self.open:
            self.label_has_input = True
        if tag in ("button", "label") or (tag == "input" and "label" not in self.open):
            given = dict(attrs)
            fallback = given.get("aria-label") or given.get("placeholder") or given.get("value") or ""
            self.controls.append((fallback, []))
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
        if tag == "label" and not self.label_has_input:
            self.report("<label> は <input> を包む（input がなければ入力欄が消えても気づけない）")
        self.output.append(f"</{tag}>")

    def control_names(self):
        """ボタンと入力欄の名前。文字がなければ aria-label などを使う。"""
        return [" ".join("".join(texts).split()) or fallback.strip() for fallback, texts in self.controls]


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


def inspect_fragment(fragment, single_primary=True):
    checker = FragmentCheck()
    checker.feed(fragment)
    if "<" in checker.rawdata:
        checker.report("タグが途中で切れている")
    checker.close()
    if checker.open:
        checker.problems.append(f"閉じていない要素: {', '.join(checker.open)}")
    if single_primary and checker.primaries > 1:
        checker.problems.append(f"primary は1つにする（今は {checker.primaries}）")
    if not fragment.strip():
        checker.problems.append("断片が空")
    return checker


def check_fragment(fragment):
    checker = inspect_fragment(fragment)
    return checker.problems, "".join(checker.output)


def is_text(value):
    return isinstance(value, str) and bool(value.strip())


def read_values(path):
    """リポジトリの定義から写した値を読む。形は {"name": 名前, "values": {キー: [値, 場所か null]}}。"""
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not is_text(data.get("name")) or not isinstance(data.get("values"), dict):
        raise ValueError("値のファイルに name と values を書く")
    values = data["values"]
    missing = [key for key in SAMPLE_KEYS if key not in values]
    unknown = sorted(set(values) - set(KEYS))
    if missing or unknown:
        raise ValueError(f"値の過不足: 足りない {', '.join(missing) or 'なし'} / 知らない {', '.join(unknown) or 'なし'}")
    for key, entry in values.items():
        if not (isinstance(entry, list) and len(entry) == 2 and is_text(entry[0])
                and (entry[1] is None or is_text(entry[1]))):
            raise ValueError(f"{key} は [値, 定義の場所] で書く。定義にない値は場所を null にする")
        if set(entry[0]) & set(";{}"):
            raise ValueError(f"{key} の値に ; {{ }} は使えない")
    return data["name"], values


def read_plan(path):
    """構成案を読み、今の画面の項目がどの案でも扱いを決めてあることを確かめる。"""
    plan = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(plan, dict):
        raise ValueError("構成案は JSON のオブジェクトで書く")
    for key in ("title", "purpose", "recommend", "reason", "current"):
        if not is_text(plan.get(key)):
            raise ValueError(f"{key} を書く")
    if not isinstance(plan.get("wide", False), bool):
        raise ValueError("wide は true か false で書く")
    items, options = plan.get("items"), plan.get("options")
    if not isinstance(items, list) or not items:
        raise ValueError("items に今の画面の項目を書く")
    for item in items:
        if not isinstance(item, dict) or not is_text(item.get("name")) or item.get("kind") not in KINDS:
            raise ValueError(f"items は name と kind（{'、'.join(KINDS)}）で書く: {item}")
    names = [item["name"] for item in items]
    if len(set(names)) != len(names):
        raise ValueError("items の name が重複している")
    if not isinstance(options, list) or not 2 <= len(options) <= 3:
        raise ValueError("options に新しい構成を2つか3つ書く")
    for option in options:
        if not isinstance(option, dict) or not all(is_text(option.get(key)) for key in ("name", "aim", "fragment")):
            raise ValueError("options には name、aim、fragment を書く")
        if not isinstance(option.get("items"), dict):
            raise ValueError(f"{option['name']}: items に項目ごとの扱いを書く")
    option_names = [option["name"] for option in options]
    if len({CURRENT, *option_names}) != len(options) + 1:
        raise ValueError(f"options の name は重複させず、「{CURRENT}」も使わない")
    if plan["recommend"] not in (CURRENT, *option_names):
        raise ValueError(f"recommend は「{CURRENT}」か options の name にする")

    problems = []

    def read_fragment(label, name, single_primary=True):
        checker = inspect_fragment((path.parent / name).read_text(encoding="utf-8"), single_primary)
        problems.extend(f"{label}: {problem}" for problem in checker.problems)
        controls = checker.control_names()
        if "" in controls:
            problems.append(f"{label}: 名前のないボタンか入力欄がある。文字か aria-label を付ける")
        return "".join(checker.output), {control for control in controls if control}

    # 今の画面は主ボタンが複数あっても、そのまま描く
    current, current_controls = read_fragment(CURRENT, plan["current"], single_primary=False)
    operations = {item["name"] for item in items if item["kind"] == "操作"}
    for control in sorted(current_controls - operations):
        problems.append(f"{CURRENT}: 「{control}」が items の操作にない")
    layouts = [{"name": CURRENT, "aim": "", "html": current, "changes": []}]
    for option in options:
        label, treatments = option["name"], option["items"]
        output, controls = read_fragment(label, option["fragment"])
        for name in sorted(set(treatments) - set(names)):
            problems.append(f"{label}: 「{name}」が構成案の items にない")
        changes = []
        for name in names:
            treatment = treatments.get(name)
            if treatment == KEEP:
                if name in current_controls - controls:
                    problems.append(f"{label}: 「{name}」は残すとあるのに断片にない")
                continue
            action, _, note = treatment.partition(":") if isinstance(treatment, str) else ("", "", "")
            if action.strip() not in CHANGES or not note.strip():
                problems.append(f"{label}: 「{name}」の扱いを「残す」「まとめる: まとめ先」「消す: 理由」で書く")
                continue
            if action.strip() == "消す" and name in current_controls & controls:
                problems.append(f"{label}: 「{name}」は消すとあるのに断片にある")
            changes.append((action.strip(), name, note.strip()))
        layouts.append({"name": label, "aim": option["aim"], "html": output, "changes": changes})
    return plan, layouts, problems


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


def render_layouts(plan, layouts, look, values):
    """values は {キー: (値, 出典の HTML)}。"""
    style = html.escape("; ".join(f"--{key}: {values[key][0]}" for key in SAMPLE_KEYS))
    samples = []
    for number, layout in enumerate(layouts):
        mark = '<span class="mark">推奨</span>' if layout["name"] == plan["recommend"] else ""
        aim = f"<p class=\"fits\">{html.escape(layout['aim'])}</p>" if layout["aim"] else ""
        changes = "".join(f"<li>{action}: {html.escape(name)}（{html.escape(note)}）</li>"
                          for action, name, note in layout["changes"])
        if number:
            changes = f'<ul class="changes">{changes or "<li>今の項目をすべて残す</li>"}</ul>'
        samples.append(f"""<section {LAYOUT_MARK}{number}">
<h2 class="sample-name">{html.escape(layout['name'])}{mark}</h2>
{aim}
<div class="frame"><div class="screen" style="{style}">
{layout['html']}
</div></div>
{changes}
</section>""")
    rows = "\n".join(f"<tr><th>{LABELS[key]}</th><td>{html.escape(values[key][0])}</td><td>{values[key][1]}</td></tr>"
                     for key in SAMPLE_KEYS)
    items = "\n".join(f"<tr><th>{item['kind']}</th><td>{html.escape(item['name'])}</td></tr>" for item in plan["items"])
    title = html.escape(plan["title"])
    return f"""<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}の構成案</title>
<style>{PAGE_CSS}{LAYOUT_CSS}{SCREEN_CSS}</style>
</head>
<body>
<main>
<h1 class="page-title">推奨: {html.escape(plan['recommend'])}</h1>
<p class="pick">{html.escape(plan['reason'])}<br>{title}の目的: {html.escape(plan['purpose'])}<br>見た目は{html.escape(look)}の値でそろえた簡易な再現</p>
<div class="samples{' wide' if plan.get('wide') else ''}">
{chr(10).join(samples)}
</div>
<details><summary>今の画面にある項目（{len(plan['items'])} 件）</summary>
<table class="values">
{items}
</table></details>
<details><summary>使った値と出典</summary>
<table class="values">
{rows}
</table></details>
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


def write_page(path, page, mark, overwrite):
    if overwrite and path.exists() and mark not in path.read_text(encoding="utf-8", errors="replace"):
        print(f"FAIL: 見本ではないファイルは上書きしない: {path}", file=sys.stderr)
        return 1
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with path.open("w" if overwrite else "x", encoding="utf-8") as output:
            output.write(page)
    except FileExistsError:
        print(f"FAIL: 同じ名前のファイルがある: {path}", file=sys.stderr)
        return 1
    print(f"PASS: {path}")
    return 0


def run_layouts(data, args):
    try:
        plan, layouts, problems = read_plan(args.plan)
        if args.values:
            look, given = read_values(args.values)
            values = {key: (given[key][0], "未確認（仮の値）" if given[key][1] is None else html.escape(given[key][1]))
                      for key in SAMPLE_KEYS}
        else:
            system = data["systems"][args.system]
            look = f"{system['name']}（{data['retrieved']} 取得）"
            values = {}
            for key in SAMPLE_KEYS:
                value, token, source = system["values"][key]
                origin = "未確認（仮の値）" if source is None else html.escape(system["sources"][source])
                values[key] = (value, f"{html.escape(token)}、{origin}")
    except (ValueError, OSError) as error:
        problems = [str(error)]
    if problems:
        for problem in problems:
            print(f"FAIL: {problem}", file=sys.stderr)
        return 1
    return write_page(args.output, render_layouts(plan, layouts, look, values), LAYOUT_MARK, args.overwrite)


def main():
    data = load()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    layouts = commands.add_parser("layouts")
    layouts.add_argument("plan", type=Path)
    layouts.add_argument("output", type=Path)
    look = layouts.add_mutually_exclusive_group(required=True)
    look.add_argument("--system", choices=data["order"])
    look.add_argument("--values", type=Path, help="リポジトリの定義から写した値")
    layouts.add_argument("--overwrite", action="store_true", help="同じ名前の構成案を作り直す")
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
    if args.command == "layouts":
        return run_layouts(data, args)

    problems, fragment = check_fragment(args.fragment.read_text(encoding="utf-8"))
    if problems:
        for problem in problems:
            print(f"FAIL: {problem}", file=sys.stderr)
        return 1
    page = render_samples(data, fragment, args.title, args.recommend, args.reason)
    return write_page(args.output, page, SAMPLE_MARK, args.overwrite)


if __name__ == "__main__":
    sys.exit(main())
