#!/usr/bin/env python3
"""
dot（ChatGPT）の入口のつながり確認（2026-12-03）。dot のクラウド環境（Codex Cloud）で動かす。

  python3 tools/bot/verify.py

・接続先は環境変数 SSG_BOT_BASE（例の形：https://<本番のホスト>）。値はこのファイルにもジョブの指示にも書かない。
・認証：Codex Cloud の環境のシークレット SSG_CF_CLIENT_ID / SSG_CF_CLIENT_SECRET（ドメインを本番のホストに限ったもの）を、
  ヘッダー CF-Access-Client-Id / CF-Access-Client-Secret に入れて送る。環境の中の値は置き換え用の値で、送るときに本物に差し替わる。
  （ヘッダーを環境が直接差し込む形なら、この2つは無くてもよい。）このスクリプトは値を表示しない。
・やること：dot として通るか → 今日の dot の保存の版を見る → ② のレポート欄に検証用の文を書き戻す → 読み返して一致を確かめる
            → 同じ印でやり直しても二重に書かれないことを確かめる → 見本の PNG を ssg-sample.png に保存する
・結果は1行ずつ表示し、最後に「合格」か「不合格（どこで止まったか）」を出す。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = os.environ.get("SSG_BOT_BASE", "").rstrip("/")
AUTH = {"CF-Access-Client-Id": os.environ.get("SSG_CF_CLIENT_ID", ""), "CF-Access-Client-Secret": os.environ.get("SSG_CF_CLIENT_SECRET", "")}
FIELD = "autoFcReport"
UA = "ssg-dot-verify/1.0"   # Python の既定の名前（Python-urllib）は Cloudflare に断られることがあるため


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def diagnose():
    """dot として通らなかったときの手がかり（秘密は出さない）：合言葉なし／ありで、どこから何が返るか"""
    print("\n--- 手がかり（秘密の値は表示しません）", flush=True)
    opener = urllib.request.build_opener(NoRedirect)
    for label, use_auth in (("合言葉なし", False), ("合言葉あり", True)):
        req = urllib.request.Request(BASE + "/api/bot/whoami", headers={"User-Agent": UA})
        if use_auth:
            for k, v in AUTH.items():
                req.add_header(k, v)
        try:
            r = opener.open(req, timeout=60)
            code, h, b = r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            code, h, b = e.code, e.headers, e.read()
        except Exception as e:
            print(f"{label}：通信できませんでした（{e}）", flush=True)
            continue
        loc = (h.get("Location") or "")
        loc_host = loc.split("/")[2] if loc.startswith("http") else loc[:40]
        text = " ".join(b.decode("utf-8", "replace").replace("<", " <").split())
        import re
        text = re.sub(r"<[^>]+>", " ", text)
        text = " ".join(text.split())[:200]
        print(f"{label}：HTTP {code}／server={h.get('Server', '')}／cf-ray={'あり' if h.get('CF-Ray') else 'なし'}"
              f"／転送先のホスト={loc_host or 'なし'}／本文の先頭={text}", flush=True)


def call(method, path, body=None, raw=False):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BASE + "/api/bot/" + path, data=data, method=method, headers={"User-Agent": UA})
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for k, v in AUTH.items():
        if v:
            req.add_header(k, v)
    last = None
    for i in range(3):   # 通信の失敗だけやり直す（書き戻しは同じ requestId なので二重にならない）
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                b = r.read()
                return r.status, (b if raw else json.loads(b.decode("utf-8")))
        except urllib.error.HTTPError as e:
            b = e.read()
            try:
                return e.code, json.loads(b.decode("utf-8"))
            except Exception:
                # Access のログイン画面（HTML）が返ったときなど
                return e.code, {"ok": False, "error": "JSON ではない応答（認証のヘッダーが届いていない可能性）", "head": b[:120].decode("utf-8", "replace")}
        except Exception as e:  # 通信の失敗
            last = e
            if "Tunnel connection failed: 403" in str(e):
                return 0, {"ok": False, "error": "環境の通信の許可（追加のドメイン）に、接続先のホストが入っていません"}
            time.sleep(2 * (i + 1))
    return 0, {"ok": False, "error": f"通信できませんでした：{last}"}


def step(name, ok, detail=""):
    print(("OK  " if ok else "NG  ") + name + (f"：{detail}" if detail else ""), flush=True)
    if not ok:
        print(f"\n不合格（{name} で止まりました）")
        sys.exit(1)


def main():
    step("接続先の設定（SSG_BOT_BASE）", bool(BASE), "" if BASE else "環境変数がありません")
    have = [k for k, v in (("SSG_CF_CLIENT_ID", AUTH["CF-Access-Client-Id"]), ("SSG_CF_CLIENT_SECRET", AUTH["CF-Access-Client-Secret"])) if v]
    step("合言葉の変数（SSG_CF_CLIENT_ID・SSG_CF_CLIENT_SECRET）", len(have) == 2,
         "2つあり（値は表示しません）" if len(have) == 2 else
         f"{'・'.join(have) or 'どちらも'}{'だけあり' if have else 'ありません'}。環境の HTTP シークレットの保存・公開と、新しい作業で動かしているかを確かめてください")
    st, d = call("GET", "whoami")
    if st == 200 and not isinstance(d, dict):
        d = {"ok": False}
    if not (st == 200 and d.get("ok")):
        print(f"NG  dot として通るか：HTTP {st} {d.get('error', '')}", flush=True)
        diagnose()
        print("\n不合格（dot として通るか で止まりました）")
        sys.exit(1)
    step("dot として通るか", True, d.get("owner", ""))
    today = d["today"]
    st, day = call("GET", f"day?date={today}")
    step("今日の dot の保存を読む", st == 200 and day.get("ok"), f"版 {day.get('rev')}")
    text = (f"【つながりの確認】dot が {time.strftime('%Y-%m-%d %H:%M:%S')} に書き戻しました。"
            "この欄は確認用です。画面で読み込んで、追記して保存できるかを確かめてください。")
    rid = "verify-" + uuid.uuid4().hex[:16]
    body = {"name": FIELD, "text": text, "baseRev": day.get("rev", 0), "requestId": rid}
    st, w = call("PUT", f"field?date={today}", body)
    step("② のレポート欄に書き戻す", st == 200 and w.get("ok"), f"HTTP {st} 版 {w.get('rev')} {w.get('error', '')}")
    st, r = call("GET", f"field?date={today}&name={FIELD}")
    step("書き戻した内容を読み返す", st == 200 and r.get("text") == text and r.get("rev") == w.get("rev"), f"版 {r.get('rev')}")
    st, again = call("PUT", f"field?date={today}", body)
    step("同じ印のやり直しで二重に書かれない", st == 200 and again.get("duplicate") and again.get("rev") == w.get("rev"))
    stale = dict(body, requestId="verify-" + uuid.uuid4().hex[:16], text=text + "（古い版から）")
    st, c = call("PUT", f"field?date={today}", stale)
    step("古い版からの書き込みは止まる", st == 409 and c.get("conflict"), f"HTTP {st}")
    st, png = call("GET", "sample-image", raw=True)
    ok = st == 200 and isinstance(png, (bytes, bytearray)) and png[:8] == b"\x89PNG\r\n\x1a\n"
    if ok:
        with open("ssg-sample.png", "wb") as f:
            f.write(png)
    step("見本の PNG を受け取る", ok, f"{len(png) if ok else 0} バイト → ssg-sample.png")
    print(f"\n合格：{today} の dot の保存（版 {w.get('rev')}）に書き戻しました。画面の ⚙設定 → サーバー保存 → chatgpt-dot → 読み込む で確かめてください。")


if __name__ == "__main__":
    main()
