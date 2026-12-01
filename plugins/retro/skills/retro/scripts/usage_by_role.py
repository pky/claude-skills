#!/usr/bin/env python3
"""Claude Code のロール別使用量を集計し、モデル変更後の費用を試算する。"""

import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys


TOKEN_FIELDS = {
    "input": "input_tokens",
    "cache_read": "cache_read_input_tokens",
    "output": "output_tokens",
}
CACHE_WRITE_FIELDS = {
    "cache_write_5m": "ephemeral_5m_input_tokens",
    "cache_write_1h": "ephemeral_1h_input_tokens",
}
PRICE_FIELDS = ("input", *CACHE_WRITE_FIELDS, "cache_read", "output")
TABLE_FIELDS = ("role", "model", "messages", "input", "cache_write", "cache_read", "output", "cost_usd")


def parse_time(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def load_prices(path):
    prices = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(prices, dict):
        raise ValueError("料金表にはモデルごとの単価を JSON オブジェクトで指定してください")
    for model, rates in prices.items():
        for field in PRICE_FIELDS:
            rate = rates.get(field) if isinstance(rates, dict) else None
            if type(rate) not in (int, float) or not math.isfinite(rate) or rate < 0:
                raise ValueError(f"料金表の {model} の {field} には有限の非負数が必要です")
    return prices


def subagent_role(path):
    try:
        meta = json.loads(path.with_suffix(".meta.json").read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return "subagent"
    role = meta.get("agentType") if isinstance(meta, dict) else None
    return role if isinstance(role, str) and role else "subagent"


def transcripts(root):
    projects = [project for project in root.iterdir() if project.is_dir()]
    for path in sorted(path for project in projects for path in project.glob("*.jsonl")):
        yield path, "main"
    for path in sorted(path for project in projects for path in project.glob("*/subagents/agent-*.jsonl")):
        yield path, subagent_role(path)


def messages(path, since, until, seen):
    with path.open("rb") as stream:
        for line in stream:
            try:
                record = json.loads(line.decode("utf-8"))
            except ValueError:
                continue
            if not isinstance(record, dict) or record.get("type") != "assistant":
                continue
            message = record.get("message")
            if not isinstance(message, dict) or not isinstance(message.get("usage"), dict):
                continue
            model = message.get("model")
            message_id = message.get("id")
            if not isinstance(model, str) or model == "<synthetic>":
                continue
            has_id = isinstance(message_id, str)
            if has_id and message_id in seen:
                continue
            timestamp = record.get("timestamp")
            if not isinstance(timestamp, str):
                continue
            try:
                timestamp = parse_time(timestamp)
            except ValueError:
                continue
            if has_id:
                # 期間外の初出も覚え、後続のブロックを重複して数えない。
                seen.add(message_id)
            if since <= timestamp < until:
                yield model, message["usage"]


def token_count(value):
    return value if type(value) is int and value >= 0 else 0


def cost(row, rates):
    return sum(row[field] * rates[field] for field in PRICE_FIELDS) / 1_000_000


def total_cost(rows):
    total = 0
    unknown_rows = 0
    for row in rows:
        if row["cost_usd"] is None:
            unknown_rows += 1
        else:
            total += row["cost_usd"]
    return total, unknown_rows


def summarize(root, since, until, prices, changes):
    rows_by_role_model = defaultdict(lambda: dict.fromkeys(("messages", *PRICE_FIELDS), 0))
    seen = set()
    for path, role in transcripts(root):
        for model, usage in messages(path, since, until, seen):
            row = rows_by_role_model[role, model]
            row["messages"] += 1
            for field, source in TOKEN_FIELDS.items():
                row[field] += token_count(usage.get(source))
            cache_creation = usage.get("cache_creation")
            if isinstance(cache_creation, dict) and any(
                source in cache_creation for source in CACHE_WRITE_FIELDS.values()
            ):
                for field, source in CACHE_WRITE_FIELDS.items():
                    row[field] += token_count(cache_creation.get(source))
            else:
                row["cache_write_1h"] += token_count(usage.get("cache_creation_input_tokens"))

    rows_by_role = defaultdict(list)
    unknown = set()
    for (role, model), row in rows_by_role_model.items():
        row.update(role=role, model=model, cost_usd=None)
        if model in prices:
            row["cost_usd"] = cost(row, prices[model])
        else:
            unknown.add(model)
        rows_by_role[role].append(row)
    for model in sorted(unknown):
        print(f"警告: 料金表に {model} の単価がありません", file=sys.stderr)

    rows = sorted(rows_by_role_model.values(), key=lambda row: (
        row["cost_usd"] is None, -(row["cost_usd"] or 0), row["role"], row["model"],
    ))
    scenarios = []
    replacement_costs = {}
    for role, model in changes:
        if role not in rows_by_role:
            available_roles = ", ".join(sorted(rows_by_role)) or "なし"
            raise ValueError(f"--what-if のロール {role} は集計期間にありません（集計対象: {available_roles}）")
        role_rows = rows_by_role[role]
        known_current, unknown_role_rows = total_cost(role_rows)
        current = None if unknown_role_rows else known_current
        estimated = sum(cost(row, prices[model]) for row in role_rows)
        scenarios.append(dict(
            role=role, model=model, current_cost_usd=current, cost_usd=estimated,
            savings_usd=None if current is None else current - estimated,
        ))
        # 同じロールを再指定した場合、全体の試算には最後の指定を使う。
        replacement_costs[role] = estimated

    current_total, unknown_rows = total_cost(rows)
    unchanged_cost, unknown_unchanged_rows = total_cost(
        row for row in rows if row["role"] not in replacement_costs
    )
    new_total = unchanged_cost + sum(replacement_costs.values())
    for row in rows:
        row["cache_write"] = row.pop("cache_write_5m") + row.pop("cache_write_1h")
    return dict(
        rows=rows, total_cost_usd=current_total, unknown_rows=unknown_rows,
        what_if=dict(
            scenarios=scenarios, total_cost_usd=new_total, unknown_rows=unknown_unchanged_rows,
        ) if scenarios else None,
    )


def format_cost(amount):
    return "unknown" if amount is None else f"{amount:.6f}"


def format_total(result):
    total = format_cost(result["total_cost_usd"])
    unknown_rows = result["unknown_rows"]
    if unknown_rows:
        total += f" (unknown price: {unknown_rows} rows excluded)"
    return total


def print_table(result):
    values = [TABLE_FIELDS]
    for row in result["rows"]:
        values.append(tuple(str(row[field]) for field in TABLE_FIELDS[:-1]) + (
            format_cost(row["cost_usd"]),
        ))
    widths = [max(map(len, column)) for column in zip(*values)]
    for role, model, *numbers in values:
        print("  ".join([
            role.ljust(widths[0]), model.ljust(widths[1]),
            *(value.rjust(width) for value, width in zip(numbers, widths[2:])),
        ]))
    print(f"Total cost_usd: {format_total(result)}")

    what_if = result["what_if"]
    if what_if is not None:
        for scenario in what_if["scenarios"]:
            print(
                f"What-if {scenario['role']}={scenario['model']} (USD): "
                f"current {format_cost(scenario['current_cost_usd'])}, "
                f"estimated {format_cost(scenario['cost_usd'])}, "
                f"savings {format_cost(scenario['savings_usd'])}"
            )
        print(f"New total cost_usd: {format_total(what_if)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--since", required=True, type=parse_time)
    parser.add_argument("--until", type=parse_time)
    parser.add_argument("--root", type=Path, default="~/.claude/projects")
    parser.add_argument("--prices", required=True, type=Path)
    parser.add_argument("--what-if", action="append", default=[], metavar="ROLE=MODEL")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    try:
        prices = load_prices(args.prices)
        changes = []
        for change in args.what_if:
            role, separator, model = change.partition("=")
            if not separator or not role or not model:
                parser.error("--what-if は ROLE=MODEL の形式で指定してください")
            if model not in prices:
                parser.error(f"料金表に --what-if のモデル {model} の単価がありません")
            changes.append((role, model))
        until = args.until or datetime.now(timezone.utc)
        result = summarize(args.root.expanduser(), args.since, until, prices, changes)
    except (OSError, ValueError) as error:
        parser.error(str(error))

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print_table(result)


if __name__ == "__main__":
    main()
