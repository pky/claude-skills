#!/usr/bin/env python3
"""HTML 報告の外部参照、項目の構造、文末表現を検査する。"""

from dataclasses import dataclass
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
import re
import sys


RESOURCE_ATTRIBUTES = {
    "link": ("href",),
    "script": ("src",),
    "img": ("src", "srcset"),
    "source": ("src", "srcset"),
    "iframe": ("src", "srcset"),
    "video": ("src", "srcset", "poster"),
    "audio": ("src", "srcset"),
    "embed": ("src", "srcset"),
    "object": ("data",),
}
SRCSET_URL = re.compile(r"[\s,]*(data:\S*|[^\s,]+)", re.IGNORECASE)
VOID_ELEMENTS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
    "param", "source", "track", "wbr",
}
EXEMPT_TEXT = {"script", "style", "code", "pre"}
TEXT_BOUNDARIES = EXEMPT_TEXT | {
    "address", "article", "aside", "blockquote", "body", "br", "caption", "dd",
    "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
    "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hr", "legend", "li",
    "main", "nav", "ol", "p", "section", "table", "td", "textarea", "th", "title",
    "tr", "ul",
}
ITEM_CLASSES = {"decision", "change", "note"}
COPY_IDS = ("copy", "copy-output", "copy-status")
POLITE_WORD = re.compile(r"です|ます")
CSS_COMMENT = r"/\*[\s\S]*?(?:\*/|\Z)"
CSS_SPACE = rf"(?:[ \t\n\r\f]|{CSS_COMMENT})"
CSS_STRING = r""""(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'"""
CSS_REFERENCES = re.compile(
    rf"""
    {CSS_COMMENT}
    | (?<![\w-]) @import (?![\w-]) {CSS_SPACE}* (?P<import_value>{CSS_STRING})
    | (?<![\w@-]) url\( [ \t\n\r\f]*
      (?P<url_value>{CSS_STRING}|(?:\\[\s\S]|[^"'()\\])*?) [ \t\n\r\f]* \)
    | {CSS_STRING}
    """,
    re.IGNORECASE | re.VERBOSE,
)


def srcset_urls(value):
    position = 0
    while match := SRCSET_URL.match(value, position):
        url = match[1]
        position = match.end()
        if url.endswith(","):
            # data URL の内部のカンマを保ち、末尾の候補区切りだけを取り除く。
            yield url.rstrip(",")
            continue
        yield url
        separator = value.find(",", position)
        if separator == -1:
            break
        position = separator + 1


@dataclass
class Decision:
    line: int
    item_id: str
    radios: int = 0
    recommendations: int = 0


@dataclass
class Change:
    line: int
    before: int = 0
    after: int = 0


class ReportCheck(HTMLParser):
    CDATA_CONTENT_ELEMENTS = (
        "script", "style", "iframe", "noembed", "noframes", "textarea", "title", "xmp",
    )

    def __init__(self):
        super().__init__()
        self.failures = []
        self.ids = set()
        self.item_lines = {}
        self.decisions = []
        self.changes = []
        self.elements = []
        self.first_script_line = None
        self.has_copy_script = False
        self.text_tail = ""

    def check_reference(self, value, location):
        if not value.strip(" \t\r\n\f").lower().startswith(("data:", "#")):
            self.failures.append(f"{location} の外部参照 {value!r}")

    def check_css(self, css, location):
        for match in CSS_REFERENCES.finditer(css):
            value = match["import_value"]
            if value is None:
                value = match["url_value"]
            if value is not None:
                if value.startswith(('"', "'")):
                    value = value[1:-1]
                self.check_reference(value, location)

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        line, _ = self.getpos()
        classes = (attributes.get("class") or "").split()

        resources = RESOURCE_ATTRIBUTES.get(tag, ())
        if tag == "image" and any(element[0] == "svg" for element in self.elements):
            resources = ("href", "xlink:href")
        for name in resources:
            if name in attributes:
                value = attributes[name] or ""
                urls = srcset_urls(value) if name == "srcset" else (value,)
                for url in urls:
                    self.check_reference(url, f"{line} 行目 <{tag} {name}>")
        if attributes.get("style"):
            self.check_css(attributes["style"], f"{line} 行目 <{tag} style>")
        if tag == "script" and self.first_script_line is None:
            self.first_script_line = line

        self.ids.add(attributes.get("id"))
        is_copy_item = not ITEM_CLASSES.isdisjoint(classes)
        has_item_id = "data-id" in attributes
        item_id = attributes.get("data-id") or ""
        if is_copy_item or has_item_id:
            trimmed_id = item_id.strip()
            if not trimmed_id:
                self.failures.append(f"{line} 行目 <{tag}> の data-id がないか空")
            elif trimmed_id in self.item_lines:
                first_line = self.item_lines[trimmed_id]
                self.failures.append(f"{line} 行目の data-id {trimmed_id!r} が {first_line} 行目と重複")
            else:
                self.item_lines[trimmed_id] = line
        if is_copy_item and not (attributes.get("data-label") or "").strip():
            self.failures.append(f"{line} 行目 <{tag}> の data-label がないか空")

        _, decision, change, parent_item_line = self.elements[-1] if self.elements else (None, None, None, None)
        if has_item_id:
            if parent_item_line is not None:
                self.failures.append(f"{line} 行目 <{tag}> の data-id が {parent_item_line} 行目の data-id と入れ子")
            parent_item_line = line
        if decision is not None:
            if tag == "input" and (attributes.get("type") or "").lower() == "radio":
                decision.radios += 1
                if not (attributes.get("value") or "").strip():
                    self.failures.append(f"{line} 行目 .decision 内の radio の value がないか空")
                if decision.item_id.strip() and attributes.get("name") != decision.item_id:
                    self.failures.append(f"{line} 行目 .decision 内の radio の name が data-id {decision.item_id!r} と異なる")
            if "data-recommended" in attributes:
                decision.recommendations += 1
        if change is not None:
            change.before += "before" in classes
            change.after += "after" in classes

        if "decision" in classes:
            decision = Decision(line, item_id)
            self.decisions.append(decision)
        if "change" in classes:
            change = Change(line)
            self.changes.append(change)
        if tag not in VOID_ELEMENTS:
            self.elements.append((tag, decision, change, parent_item_line))
        if tag in TEXT_BOUNDARIES:
            self.text_tail = ""

    def handle_endtag(self, tag):
        for index in range(len(self.elements) - 1, -1, -1):
            if self.elements[index][0] == tag:
                del self.elements[index:]
                break
        if tag in TEXT_BOUNDARIES:
            self.text_tail = ""

    def handle_data(self, data):
        line, _ = self.getpos()
        tag = self.elements[-1][0] if self.elements else None
        if tag == "style":
            self.check_css(data, f"{line} 行目 <style>")
        elif tag == "script" and "copy-output" in data:
            self.has_copy_script = True
        if any(element[0] in EXEMPT_TEXT for element in self.elements):
            return
        if tag in {"title", "textarea"}:
            data = unescape(data)

        # インライン要素で分かれた語も、表示上は連続する文字として扱う。
        text = self.text_tail + data
        for match in POLITE_WORD.finditer(text):
            line_number = line + text.count("\n", 0, match.start())
            self.failures.append(f"{line_number} 行目の本文に {match[0]!r} がある")
        self.text_tail = text[-1:]

    def finish(self):
        for decision in self.decisions:
            if decision.radios < 2:
                self.failures.append(f"{decision.line} 行目の .decision に radio が2つ以上必要")
            if decision.recommendations not in (1, 2):
                self.failures.append(f"{decision.line} 行目の .decision に data-recommended が1つか2つ必要")
        for change in self.changes:
            if change.before != 1:
                self.failures.append(f"{change.line} 行目の .change に .before が1つ必要")
            if change.after != 1:
                self.failures.append(f"{change.line} 行目の .change に .after が1つ必要")
        for element_id in COPY_IDS:
            if element_id not in self.ids:
                self.failures.append(f"#{element_id} がない")
        if self.first_script_line is None:
            self.failures.append("文書に <script> がない")
        elif not self.has_copy_script:
            self.failures.append(f"{self.first_script_line} 行目以降の <script> の中に 'copy-output' がない")
        return self.failures


def main(args):
    if len(args) != 1:
        print("使い方: check_report.py <file.html>", file=sys.stderr)
        return 2
    try:
        html = Path(args[0]).read_text(encoding="utf-8")
    except (OSError, UnicodeError, ValueError) as error:
        print(f"HTML を読めない {args[0]!r}: {error}", file=sys.stderr)
        return 2

    check = ReportCheck()
    check.feed(html)
    check.close()
    for failure in check.finish():
        print(f"FAIL: {failure}")
    if check.failures:
        return 1
    print("PASS")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
