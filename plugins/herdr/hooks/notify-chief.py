import json
import os
import subprocess
import sys


CHIEF_NAME = "chief-of-staff"
BABYSIT_PREFIX = "babysit-"


def herdr(*args):
    binary = os.environ.get("HERDR_BIN_PATH") or "herdr"
    result = subprocess.run([binary, *args], capture_output=True, text=True, timeout=3)
    if result.returncode != 0:
        return None
    return json.loads(result.stdout).get("result")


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

    # 見張り役は確認のたびに止まるので通知しない。名前は pane current の結果に含まれない。
    agent = (herdr("agent", "get", worker["pane_id"]) or {}).get("agent") or {}
    if (agent.get("name") or "").startswith(BABYSIT_PREFIX):
        return

    # 窓口の入力欄には打ち込まない。利用者の打ちかけの文とつながるため。
    herdr("notification", "show", f"{worker['pane_id']} が止まりました", "--sound", "done")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # herdr の異常があってもワーカーの停止は妨げない。取りこぼしは、窓口の待機（herdr agent wait）が拾う。
        pass
