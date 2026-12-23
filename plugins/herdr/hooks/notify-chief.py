import json
import os
import subprocess
import sys


CHIEF_NAME = "chief-of-staff"
PREFIX = "herdr:chief-of-staff の知らせ:"


def herdr(*args):
    binary = os.environ.get("HERDR_BIN_PATH") or "herdr"
    result = subprocess.run([binary, *args], capture_output=True, text=True, timeout=3)
    if result.returncode != 0:
        return None
    return json.loads(result.stdout).get("result")


def one_line(value):
    return " ".join(value.split()) if isinstance(value, str) else ""


def main():
    # 入力は使わないが、hook の stdin は読み切っておく。
    sys.stdin.read()
    if os.environ.get("HERDR_ENV") != "1" or not os.environ.get("HERDR_PANE_ID"):
        return

    chief = (herdr("agent", "get", CHIEF_NAME) or {}).get("agent")
    if not chief or not chief.get("pane_id"):
        return

    # pane move のあとは HERDR_PANE_ID が古い ID のままなので、今の ID を herdr から取る。
    worker = (herdr("pane", "current", "--current") or {}).get("pane")
    if not worker or not worker.get("pane_id") or worker["pane_id"] == chief["pane_id"]:
        return

    label = one_line(worker.get("terminal_title_stripped")) or "タイトルなし"
    message = f"{PREFIX} {worker['pane_id']}（{label}）が止まりました"

    # 利用者が窓口のペインで入力中かもしれないときは、入力欄に文字を足さず通知だけ出す。
    if chief.get("focused"):
        herdr("notification", "show", "ワーカーが止まりました",
              "--body", f"{worker['pane_id']}（{label}）", "--sound", "done")
        return

    # blocked の窓口には herdr が送信を拒むので、権限の確認などの選択肢に文字は入らない。
    herdr("agent", "prompt", chief["pane_id"], message)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # herdr の異常があってもワーカーの停止は妨げない。取りこぼしは窓口の巡回が拾う。
        pass
