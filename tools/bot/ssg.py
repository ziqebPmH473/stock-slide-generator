#!/usr/bin/env python3
"""
dot（ChatGPT）がツールのボタンを押すための道具（2026-12-03）。dot のクラウド環境（Codex Cloud の「dot用」）で動かす。

  python3 tools/bot/ssg.py day                                   … 今日の dot の保存の様子（版・次に押すボタン・回数）
  python3 tools/bot/ssg.py press "① データ取得"
  python3 tools/bot/ssg.py press "📋 ChatGPT分析プロンプト"      … プロンプトの全文を表示し、prompt.txt にも保存（--quiet を付けると全文は表示しない）
  python3 tools/bot/ssg.py prompt [--quiet]                        … 書き戻し待ちのプロンプトの全文をツールからもう一度取る。ボタンは押さない（途中で止まった・ファイルを渡せなかったとき。新しいチャットでもよい）
  python3 tools/bot/ssg.py us-prompt [--quiet]                     … 同じ（米国版）
  python3 tools/bot/ssg.py press "📋 貼付（ファクトチェックのレポート）" --text-file result.txt
  python3 tools/bot/ssg.py press "📝 記録（FCCKの結果）" --text-file fcck.txt [--no-issues]
  python3 tools/bot/ssg.py press "📋 作成" --group script          … ①台本（--group rest で ②サムネ/X・③スライド文章）
  python3 tools/bot/ssg.py press "✅ CK" --group script            … CK・FCCK・修正・記録も、①台本・②③ では --group を付ける
  python3 tools/bot/ssg.py press "↩ FC を取り消す" --group script  … 終わった FC のあとに始めた CK・FCCK・修正を取り消して、終わった時点に戻す（2回目の FC をやめるとき）
  python3 tools/bot/ssg.py press "🖼 ニュース画像を添付" --image news.png   … 作った画像を dot の保存のニュース画像に入れる（PNG・JPEG・WebP、10MB まで）
  python3 tools/bot/ssg.py press "🔤 読み替えの登録" --text-file readings.txt   … 読み替えの表に足すだけ（台本は変えない）
  python3 tools/bot/ssg.py press "🔤 読み替え（台本）"            … 登録してある表を台本に当てる
  python3 tools/bot/ssg.py script                                  … いまの台本の全文を表示し、script.txt に保存
  python3 tools/bot/ssg.py scenes                                  … 動画のタブの場面ごとの台本（ChatGPT完了のあと）を表示し、scenes.txt に保存
  python3 tools/bot/ssg.py times                                   … 取得したデータの各ページの日時（画面の「📅 12/03 15:52」）
  python3 tools/bot/ssg.py show autoSnsX                           … 欄の中身を表示（autoSlideText・autoSnsThumb など）

  米国版（2026-12-12）：ボタンの名前が「米国版 」で始まるものは米国版の作業（日付は取引が終わっている直近の米国の取引日。自動で決まる）
  python3 tools/bot/ssg.py us-day                                  … 米国版の dot の保存の様子（版・次に書き戻すもの・回数）
  python3 tools/bot/ssg.py press "米国版 ① データ取得" [--fx latest] [--btc latest]   … ドル円・ビットコインを取った時点の最新に（省略時は人が画面の ⚙設定で選んだもの。無ければ米国の取引終了時点）
  python3 tools/bot/ssg.py press "米国版 📋 AI収集プロンプト"      … プロンプトの全文を表示し、prompt.txt にも保存（--quiet も同じ）
  python3 tools/bot/ssg.py press "米国版 📋 貼付（AIのレポート）" --text-file report.json
  python3 tools/bot/ssg.py press "米国版 📝 記録（FCCKの結果）" --text-file fcck.txt [--no-issues]
  python3 tools/bot/ssg.py press "米国版 ↩ FC を取り消す"          … 東証版と同じ（2回目の FC をやめて、終わった時点に戻す）
  python3 tools/bot/ssg.py press "米国版 📥 台本の書き戻し" --text-file script.txt   … 直した台本（区切りの行も含めた全文）を置く
  python3 tools/bot/ssg.py us-script                               … 米国版の台本・サムネ案・X投稿文を表示し、us-script.txt に保存
  python3 tools/bot/ssg.py us-scenes                               … 米国版の動画の場面ごとの台本を表示し、us-scenes.txt に保存

・接続先は環境変数 SSG_BOT_BASE、合言葉は SSG_CF_CLIENT_ID / SSG_CF_CLIENT_SECRET（値は表示しない）。
・押す前に今の版を読み、その版を baseRev として送る。通信の失敗のやり直しは同じ印（requestId）で送るので二重にならない。
・--quiet（2026-12-23。Codex が長い全文を読まずに済むように）：全文を画面に出さず、2つのファイルに分ける。
  prompt.txt＝プロンプトの全文だけ／status.txt＝結果だけ（画面に出るものと同じ。警告・次のボタン・prompt.txt の字数・バイト数・sha256）。付けなければ今までどおり全文を表示する。
・prompt.txt は、書き戻しが成功したら消す。失敗したときは消さない（残っているのは、いつも書き戻し待ちのプロンプト。出したプロンプトは押し直しても取り直せないため）。
・止められたとき（順番違い・休場日・権限・版の食い違い）は理由を出して終了コード 1。
"""
import argparse
import base64
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = os.environ.get("SSG_BOT_BASE", "").rstrip("/")
AUTH = {"CF-Access-Client-Id": os.environ.get("SSG_CF_CLIENT_ID", ""), "CF-Access-Client-Secret": os.environ.get("SSG_CF_CLIENT_SECRET", "")}
UA = "ssg-dot/1.0"


def call(method, path, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + "/api/bot/" + path, data=data, method=method, headers={"User-Agent": UA})
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for k, v in AUTH.items():
        if v:
            req.add_header(k, v)
    last = None
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.status, json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            b = e.read()
            try:
                return e.code, json.loads(b.decode("utf-8"))
            except Exception:
                return e.code, {"ok": False, "error": "JSON ではない応答（認証のヘッダーが届いていない可能性）"}
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    return 0, {"ok": False, "error": f"通信できませんでした：{last}"}


PROMPT_FILE, STATUS_FILE = "prompt.txt", "status.txt"
pressing = False


def write_text(name, text):
    """ファイルに書く。書けなくても止めない（ボタンはもう押せているので、画面に出して続けられるように）"""
    try:
        with open(name, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        return True
    except OSError:
        return False


def show_prompt(prompt):
    print(f"\n===== プロンプト（{len(prompt)}字。prompt.txt にも保存。このまま使ってください）=====\n{prompt}\n===== ここまで =====")


def fail(msg):
    line = "止まりました：" + msg
    if pressing:
        write_text(STATUS_FILE, line + "\n")
    print(line, flush=True)
    sys.exit(1)


def today_and_day(us=False):
    if not BASE:
        fail("環境変数 SSG_BOT_BASE がありません")
    st, me = call("GET", "whoami")
    if not (st == 200 and me.get("ok")):
        fail(f"dot として通りません（HTTP {st} {me.get('error', '')}）")
    if us:
        if not me.get("usDate"):
            fail("米国の対象日を決められませんでした（休みのカレンダーを読めません）")
        st, day = call("GET", f"us-day?date={me['usDate']}")
        if not (st == 200 and day.get("ok")):
            fail(f"米国版の保存を読めません（HTTP {st} {day.get('error', '')}）")
        return me["usDate"], day
    st, day = call("GET", f"day?date={me['today']}")
    if not (st == 200 and day.get("ok")):
        fail(f"今日の保存を読めません（HTTP {st} {day.get('error', '')}）")
    return me["today"], day


def output(r, quiet_opt):
    """結果を出す（quiet_opt なら、プロンプトは prompt.txt だけに）"""
    prompt = r.pop("prompt", None)
    saved = False
    if prompt:
        saved = write_text(PROMPT_FILE, prompt)
    elif os.path.exists(PROMPT_FILE):   # 書き戻しが済んだので、前のプロンプトは残さない
        try:
            os.remove(PROMPT_FILE)
        except OSError:
            pass
    quiet = quiet_opt and saved   # ファイルに書けなかったときは、全文を画面に出す
    if quiet:
        raw = prompt.encode("utf-8")
        r["promptFile"] = {"name": PROMPT_FILE, "chars": len(prompt), "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()[:16]}
    status = json.dumps(r, ensure_ascii=False, indent=2)
    write_text(STATUS_FILE, status + "\n")
    print(status)
    if prompt and not quiet:
        show_prompt(prompt)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("day")
    sub.add_parser("script")
    for name in ("prompt", "us-prompt"):
        sub.add_parser(name).add_argument("--quiet", action="store_true")
    sub.add_parser("scenes")
    sub.add_parser("times")
    sub.add_parser("us-day")
    sub.add_parser("us-script")
    sub.add_parser("us-scenes")
    sh = sub.add_parser("show")
    sh.add_argument("name")
    p = sub.add_parser("press")
    p.add_argument("button")
    p.add_argument("--text-file")
    p.add_argument("--quiet", action="store_true", help="プロンプトの全文を画面に出さない（prompt.txt と status.txt に分ける）")
    p.add_argument("--no-issues", action="store_true")
    p.add_argument("--group", choices=["fc", "script", "rest"])
    p.add_argument("--image")
    p.add_argument("--fx", choices=["close", "latest"])
    p.add_argument("--btc", choices=["close", "latest"])
    a = ap.parse_args()
    if a.cmd == "press":
        global pressing
        pressing = True

    us = a.cmd.startswith("us-") or (a.cmd == "press" and a.button.startswith("米国版 "))
    today, day = today_and_day(us)
    if a.cmd in ("prompt", "us-prompt"):
        st, r = call("GET", f"prompt?date={today}" + ("&market=us" if us else ""))
        if st == 200 and r.get("ok") and r.get("prompt"):
            output(r, a.quiet)
            return
        # 待ちが無い（ニュース画像のプロンプトなど）・ツールに記録が無いときは、この作業環境に残っているもの
        try:
            with open(PROMPT_FILE, encoding="utf-8", newline="") as f:
                show_prompt(f.read())
        except OSError:
            fail("書き戻し待ちのプロンプトはありません（day の flow を見て、次のボタンから続けてください）" if st == 200 and r.get("ok") else f"プロンプトを取り直せません（HTTP {st} {r.get('error', '')}）")
        return
    if a.cmd == "us-day":
        print(json.dumps({k: day.get(k) for k in ("date", "exists", "rev", "updatedAt", "fetchedAt", "chars", "flow")}, ensure_ascii=False, indent=2))
        return
    if a.cmd == "us-script":
        if not day.get("script"):
            fail("米国版の台本がまだありません（先に「米国版 ② ファクトチェック完了」）")
        text = f"[台本]\n{day.get('script', '')}\n\n[サムネ案]\n{day.get('snsThumb', '')}\n\n[X投稿文]\n{day.get('snsX', '')}\n\n[冒頭の一言]\n{day.get('headline', '')}"
        with open("us-script.txt", "w", encoding="utf-8") as f:
            f.write(text)
        print(text)
        return
    if a.cmd == "us-scenes":
        sc = day.get("scenes") or []
        if not sc:
            fail("米国版の動画の台本がまだありません（先に「米国版 ② ファクトチェック完了」）")
        text = "\n".join(f"[{x['scene']}]\n{x['text']}" for x in sc)
        with open("us-scenes.txt", "w", encoding="utf-8") as f:
            f.write(text)
        print(text)
        return
    if a.cmd == "day":
        print(json.dumps({k: day.get(k) for k in ("date", "rev", "updatedAt", "step", "flow")}, ensure_ascii=False, indent=2))
        return
    if a.cmd == "scenes":
        sc = day.get("scenes") or []
        if not sc:
            fail("動画のタブの台本がまだありません（先に「② ChatGPT完了（次へ）」）")
        text = "\n".join(f"[{x['scene']}]\n{x['text']}" for x in sc)
        with open("scenes.txt", "w", encoding="utf-8") as f:
            f.write(text)
        print(text)
        return
    if a.cmd == "times":
        for x in day.get("times") or []:
            print(f"{x['label']}：{x['date'] or '日付なし'} {x['time'] or ''}" if x["ok"] else f"{x['label']}：取得できず")
        print(f"（取得した時刻：{day.get('fetchedAt')}）")
        return
    if a.cmd in ("script", "show"):
        names = ["autoScriptOut", "autoScriptOut2"] if a.cmd == "script" else [a.name]
        parts = []
        for n in names:
            st, r = call("GET", f"field?date={today}&name={n}")
            if not (st == 200 and r.get("ok")):
                fail(f"欄 {n} を読めません（HTTP {st} {r.get('error', '')}）")
            parts.append((r.get("text") or "").strip())
        text = "\n".join(p for p in parts if p)
        if a.cmd == "script":
            with open("script.txt", "w", encoding="utf-8") as f:
                f.write(text)
        print(text)
        return
    body = {"button": a.button, "baseRev": day.get("rev", 0), "requestId": "dot-" + uuid.uuid4().hex[:16]}
    if a.group:
        body["group"] = a.group
    if a.text_file:
        with open(a.text_file, encoding="utf-8") as f:
            body["text"] = f.read()
    if a.no_issues:
        body["noIssues"] = True
    if a.fx:
        body["fx"] = a.fx
    if a.btc:
        body["btc"] = a.btc
    if a.image:
        with open(a.image, "rb") as f:
            body["image"] = base64.b64encode(f.read()).decode("ascii")
        body["imageName"] = os.path.basename(a.image)
    st, r = call("POST", f"press?date={today}", body)
    if not (st == 200 and r.get("ok")):
        fail(f"「{a.button}」HTTP {st}：{r.get('error', '')}")
    output(r, a.quiet)


if __name__ == "__main__":
    main()
