import json
import os
import re
import subprocess
import sys


CHIEF_NAME = "chief-of-staff"
BABYSIT_PREFIX = "babysit-"
PREFIX = "herdr:chief-of-staff の知らせ:"
DONE = "完了"
WAITING = "返事待ち"
SETTLE_MS = 5000


def herdr(*args, timeout=3):
    binary = os.environ.get("HERDR_BIN_PATH") or "herdr"
    result = subprocess.run([binary, *args], capture_output=True, text=True, timeout=timeout)
    if result.returncode != 0:
        return None
    return json.loads(result.stdout).get("result")


def classify_stop(data):
    """完了か返事待ちを返す。途中停止なら None を返す。"""
    # /loop や ScheduleWakeup の確認ごとの停止。
    if data.get("session_crons"):
        return None

    lines = [line.strip(" *_`") for line in (data.get("last_assistant_message") or "").splitlines()]
    lines = [line for line in lines if line]
    if lines and re.match("作業中[:：]", lines[-1]):
        return None
    declared = re.match("(終わった|完了|確認待ち|返事待ち)[:：]", lines[-1]) if lines else None
    if declared:
        # 開発サーバーなど、動かしたままのコマンドがあっても、ワーカーの宣言を優先する。
        return DONE if declared.group(1) in ("終わった", DONE) else WAITING
    if data.get("background_tasks"):
        return None

    asks = any(re.search(r"[?？]|(ください|ますか|ですか)。?$", line) for line in lines[-3:])
    return WAITING if asks else DONE


def main():
    data = json.loads(sys.stdin.read())
    if os.environ.get("HERDR_ENV") != "1" or not os.environ.get("HERDR_PANE_ID"):
        return

    # Notification は、権限の確認や質問の画面が出たまま操作がないときに発火する。
    is_stop = data.get("hook_event_name") == "Stop"
    kind = classify_stop(data) if is_stop else WAITING
    decision = False
    if is_stop:
        lines = (data.get("last_assistant_message") or "").rstrip().splitlines()
        decision = bool(lines and re.match("返事待ち[:：]", lines[-1].strip(" *_`")))
    if not kind and not decision:
        return

    chief = (herdr("agent", "get", CHIEF_NAME) or {}).get("agent")
    if not chief or not chief.get("pane_id"):
        return

    # pane move のあとは HERDR_PANE_ID が古い ID のままなので、今の ID を herdr から取る。
    worker = (herdr("pane", "current", "--current") or {}).get("pane")
    if not worker or not worker.get("pane_id") or worker["pane_id"] == chief["pane_id"]:
        return

    # 見張り役は最終行で返事待ちを宣言した回だけ知らせる。
    agent = (herdr("agent", "get", worker["pane_id"]) or {}).get("agent") or {}
    if (agent.get("name") or "").startswith(BABYSIT_PREFIX):
        if not decision:
            return
        kind = WAITING
    elif not kind:
        return

    # ほかの Stop hook に止められて応答が続くときと、もう操作されたときは、止まらないので知らせない。
    states = ["idle", "done"] if is_stop else ["blocked"]
    until = [arg for state in states for arg in ("--until", state)]
    if not herdr("agent", "wait", worker["pane_id"], *until, "--timeout", str(SETTLE_MS), timeout=8):
        return

    # ワーカーが書いた文は、窓口への発言に入れない。
    # blocked の窓口には herdr が送信を拒むので、権限の確認などの選択肢に文字は入らない。
    herdr("agent", "prompt", chief["pane_id"], f"{PREFIX} {worker['pane_id']} {kind}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # herdr の異常があってもワーカーの作業は妨げない。取りこぼしは、窓口が返答の前に打つ herdr agent list が拾う。
        pass
