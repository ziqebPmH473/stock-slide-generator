# dot への指示：東証の振り返り（stock-slide-generator）の毎日の作業

環境「dot用」で、リポジトリ stock-slide-generator の `tools/bot/ssg.py` を使って進めてください（下の `press "…"` は `python3 tools/bot/ssg.py press "…"` の略）。
秘密の値や URL を、チャットや報告に書き写さないでください。

## 決まり

- **役割の分け方**（2026-12-03 すみぽん）：ツールの API を呼ぶのは dot（`ssg.py`）だけ。Work には API を呼ばせない。
  dot は、出力の「===== プロンプト…」と「===== ここまで =====」の**あいだの文**（`prompt.txt` と同じ中身）を、そのまま全文 Work に投げて実行してもらい、Work の答えを dot がツールに書き戻す。
- プロンプトは **そのまま全文** 投げる（足さない・削らない・まとめない）。目印の2行は投げない。
- 1つのプロンプトの結果をツールに書き戻し、成功を見てから次のボタンを押す。先にまとめて取らない。最後にまとめて書き戻さない。
- 「止まりました：」と出たら、やり直さずに、その行をそのまま報告して終える（休場日だけは報告しない）。
- ツールの AI の実行（AI分析・動画のデータ以外の再生成・音声・SNS投稿・米国版）はしない。

## 手順

### 1. データ取得と確認
`python3 tools/bot/ssg.py press "① データ取得"`
- 「休場日です」→ 何もせず、報告もしないで終える。
- 出力の `check.ok` が true であることを確かめる（基準日が今日・データを取ったのが今日の 15:30 以降・取れたデータの日が今日）。false なら止めて報告する。
- 各ページに出ていたデータの日時は出力の `times`（あとからは `python3 tools/bot/ssg.py times`）。

### 2. 原案 → FC（指摘ゼロまで）
1. `press "📋 ChatGPT分析プロンプト"` → プロンプトを Work で実行 → 結果を result.txt に保存
2. `press "📋 貼付（ファクトチェックのレポート）" --text-file result.txt`
3. `press "✅ CK"` → Work で実行 → ck.txt → `press "📝 記録（CKの結果）" --text-file ck.txt`（指摘ゼロなら `--no-issues`）
4. `press "🔍 FCCK"` → CK と同じ Work の会話で実行 → fcck.txt
   - FCCK の答えを自分で確かめ、おかしな所があれば、同じ会話で「指摘を踏まえ、修正が必要な場合は修正後内容を提示してください」と送り、その答えを fcck.txt にする。
   - `press "📝 記録（FCCKの結果）" --text-file fcck.txt`（直すところが無ければ `--no-issues`）
5. 直すところがあれば `press "🔧 修正"` → CK と同じ Work の会話で実行 → 修正後の全文を result.txt → 2 に戻る

### 3. ①台本 → FC（指摘ゼロまで）
- `press "📋 作成" --group script` → Work の新しい会話で実行 → 答えを ans.txt → `press "📥 貼付（①台本）" --text-file ans.txt`
- あとは 2 の 3〜5 と同じ。CK・記録・FCCK・修正には `--group script` を付ける。修正後の全文は `press "📥 貼付（①台本）" --text-file ans.txt` で戻す。

### 4. ②サムネ/X・③スライド文章 → FC（指摘ゼロまで）
- `press "📋 作成" --group rest` → Work の新しい会話で実行 → `press "📥 貼付（②③）" --text-file ans.txt`
- あとは 3 と同じで、`--group rest` を付ける。

### 5. ChatGPT完了
`press "② ChatGPT完了（次へ）"` … ツールが動画のデータと冒頭の一言・まとめ（ツールの AI）を作る。出力の `ai.model`（実際に使ったモデル）と `aiError` を控える。
`aiError` が出たとき（一言・まとめだけ失敗。動画のデータは保存済み）は、`press "一言・まとめを AI で作る"` で一言・まとめだけ作り直す（1回だけ。また失敗したら ③ の報告に `aiError` をそのまま書いて先へ進む）。

### 6. ニュース画像
`press "📋 ニュース画像"` → そのプロンプトだけで、場所・もの・場面の写真またはイラスト（グラフではない）を作り、すぐチャットに添付する。
作った画像は PNG で保存し、`press "🖼 ニュース画像を添付" --image <そのファイル>` でツールにも入れる（dot の保存のニュース画像の欄に入る。PNG・JPEG・WebP、10MB まで）。出力の `image`（種類・バイト数）を控える。

### 7. 台本の確認
1. `python3 tools/bot/ssg.py scenes` で動画のタブの場面ごとの台本を読む（数字は FC 済みの内容と合っているかも見る）。音声①②の全文は `python3 tools/bot/ssg.py script`。
2. 読み上げで読み間違えそうな銘柄名（英字など）を、カタカナにする表を作る。1行に1つ「元 → 読み」。前後を空けたいときは「」で囲む。
   ```
   Sansan → サンサン
   SUMCO → 「 サムコ 」
   ```
3. その表を readings.txt にして `press "🔤 読み替え（台本）" --text-file readings.txt`。出力の `changes`（何を何か所）を控え、`scenes` で直ったことを確かめる。

## 報告

- ① FCCK を始めたとき、② ② の FC が終わったとき（FCCK の回数と周回数：`day` の `flow.counts`）、③ 作業が終わったとき。
- ③ に入れるもの：各組の CK・FCCK・修正の回数、ChatGPT完了で使ったモデル（`ai.model`。`fellBack` が true なら「降格あり」）、ニュース画像、**台本の読み替えの一覧**（元 → 読み、か所数）、最後の版。
- 途中で止まったときは、止まった行だけを1回報告する。
