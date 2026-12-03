# dot への指示：② の往復の試し運転（stock-slide-generator）

環境「dot用」で、リポジトリ stock-slide-generator の `tools/bot/ssg.py` を使って、東証の振り返りの ② を最後まで進めてください。
秘密の値や URL を、チャットや報告に書き写さないでください。

## 決まり

- プロンプトはツールが出したものを **そのまま全文** 使う（足さない・削らない・まとめない）。
- 1つのプロンプトの結果をツールに書き戻して、成功を見てから、次のボタンを押す。先にまとめて取らない。最後にまとめて書き戻さない。
- 止まったら（「止まりました：」と出たら）、やり直さずに、その行をそのまま報告して終える。

## 手順

1. `python3 tools/bot/ssg.py press "① データ取得"` … 取れた数とデータの日を見る（休場日なら何もせず終える）
2. `python3 tools/bot/ssg.py press "📋 ChatGPT分析プロンプト"` → 出たプロンプトを実行し、結果を result.txt に保存
3. `python3 tools/bot/ssg.py press "📋 貼付（ファクトチェックのレポート）" --text-file result.txt`
4. `python3 tools/bot/ssg.py press "✅ CK"` → プロンプトを実行し、結果を ck.txt に保存
5. `python3 tools/bot/ssg.py press "📝 記録（CKの結果）" --text-file ck.txt`
6. `python3 tools/bot/ssg.py press "🔍 FCCK"` → プロンプトを実行し、結果を fcck.txt に保存
7. `python3 tools/bot/ssg.py press "📝 記録（FCCKの結果）" --text-file fcck.txt`（指摘がゼロなら `--no-issues` を付ける）
8. 指摘があれば `python3 tools/bot/ssg.py press "🔧 修正"` → プロンプトを実行し、修正後の全文を result.txt に保存 → 3 に戻る
9. 指摘ゼロになったら `python3 tools/bot/ssg.py day` を実行して終える

## 報告

- 各ボタンの結果（成功／止まった理由）、CK・FCCK・修正の回数（`day` の flow）、最後の版。
