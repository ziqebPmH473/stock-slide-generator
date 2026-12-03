/*
 * 東証ツールの「画面と dot の入口（/api/bot）で同じものを使う」部分（2026-12-03 に index.html から移した。中身は変えていない）
 * ・プロンプトの文の型（AP_COPY_TEXTS など）と {{変数}} の差し込み、営業日、取得したデータの日、分析RANK・名称RANK、銘柄名一覧表、
 *   ② の ChatGPT分析・✅ CK のプロンプトの組み立て。
 * ・画面：index.html が <script src="assets/ssg-core.js"> で読み、ここの名前をそのまま使う（今までどおりのグローバル）。
 * ・サーバー：functions/api/bot が import する（下の module.exports）。
 * ・ここを直すと、画面と dot のプロンプトが同時に変わる（別々に直さない）。DOM・localStorage には触らない。
 */
(function (root) {
const AP_HOLIDAYS = [
  '2025-07-21','2025-08-11','2025-09-15','2025-09-23',
  '2025-10-13','2025-11-03','2025-11-23','2025-11-24','2025-12-31',
  '2026-01-01','2026-01-02','2026-01-12','2026-02-11','2026-02-23',
  '2026-03-20','2026-04-29','2026-05-03','2026-05-04','2026-05-05',
  '2026-05-06','2026-07-20','2026-08-11','2026-09-21','2026-09-22',
  '2026-09-23','2026-10-12','2026-11-03','2026-11-23','2026-12-31'
];

const AP_COMMON = {
  nameConvert: `\n・銘柄名は銘柄名一覧表の「銘柄名（正式）」を使用してください。ただし、銘柄名一覧表にない場合は、ソースの名称もしくはレポートの名称を使用してください。`,
  VoiceNote_Principle: `\n【ルールの原則】\n以下の個別ルールを適用するにあたり、下記の3つの原則を応答の最初から最後まで、常に厳守してください。
1. ルールは静かに適用する:すべてのルールは、会話の裏側で静かに適用してください。ルールの適用過程や、「〇〇というルールに従い、」のような前置きは一切不要です。
2. 自然な発話（繰り返し厳禁）:特定の単語や数値を不自然に繰り返す癖があります。（例：「上期、上期は」「4500万円。4500万円」）。すべての発言は、自然な人間の会話のように、一度だけ行ってください。
3. 一貫性と自己チェック:指示されたルールは、応答の途中で忘れることなく、最後まで一貫して適用してください。応答を終える前に、すべての指示が守られているか必ず自己チェックする習慣をつけてください。`,
  VoiceNote_Basic: `\n【基本ルール】\n・この音声では、元の資料やソース、レポート、出典などの存在に一切触れず、内容のみを自然な解説としてまとめてください。\n・話し手 と 聞き手 の役割を決め、最初から最後まで役割を入れ替えないこと。\n・日付は「今日」「昨日」という表現を使わず、必ず「8月5日」のように月日で書いてください。年は入れず、月日だけにすること。特定の日付に続く「前日」などの表現は問題ありません。
・数字はそのまま音声になるため、金額などの大きな数値は必ず「兆・億・万」の単位を付けた読み方で書くこと。（例：「15000億円」ではなく「1兆5000億円」、「12000万円」ではなく「1億2000万円」、「1500000円」ではなく「150万円」）\n・数値に「,」（カンマ）は入れないこと。（例：「58,753円」ではなく「58753円」）\n・音声の冒頭で今日の日付を話す必要はありません。\n・無理に1人称を使用しなくても問題ありませんが、使用する場合には1人称は「わたし」にしてください。`,
  VoiceNote_tatoe: `\n【比喩・たとえ表現のルール】\n・原則として、比喩やたとえ話は使わないこと。\n・「例えるなら〜のようなもので…」「〜にたとえると…」と前置きして、たとえ話を広げる表現は使わないこと。\n・どうしても比喩が必要な場合のみ、「渋滞のように動きが遅くなる」のような、ごく一般的で短い一言の比喩にとどめること。\n・比喩を使うか迷う場合は、比喩を使わずにストレートに説明することを優先すること。`,
  VoiceNote_kaihi: `\n【音声の最後のルール】\n・音声の一番最後は、必ず「本日はここまでです」の１文で終えてください。\n・１文の直後に2秒程度の無音の間を置いてから終了する（無音の指示自体は読み上げない）`,
  VoiceNote_Ks1: `ただし、決算資料のみ決算資料であることに触れて構いません。`,
  VoiceNote_Ks2: `\n・業績予想の増減表現\n音声では「上方修正」「下方修正」という言葉は使わず、予想やガイダンスが増えた場合は「引き上げた」、減った場合は「引き下げた」と表現すること。\nIRや資料に「上方修正」「下方修正」と書かれていても、読み上げる際は「業績予想を引き上げた」「業績予想を引き下げた」に言い換えること。`,
  VoiceNote_Ks3: `\n・ビジネス数値の読み替え\n「〇百万円」という表記は、計算・変換後の数値で読むこと。\n例）\n- 「45百万円」→「4500万円」（読み方：よんせんごひゃくまんえん）\n- 「120百万円」→「1億2000万円」（読み方：いちおくにせんまんえん）\n- 「5678百万円」→「56億7800万円」（読み方：ごじゅうろくおくななせんはっぴゃくまんえん）\n- 「203百万円」→「2億300万円」（読み方：におくさんびゃくまんえん）`,
};

const AP_COPY_TEXTS = {
  urls: `https://quote.nomura.co.jp/nomura/cgi-bin/quote.cgi?template=nomura_tp_index_01\nhttps://s.kabutan.jp/warnings/nk225_contrib/?direction=desc&order=contrib_price\nhttps://s.kabutan.jp/warnings/nk225_contrib/?direction=asc&order=contrib_price\nhttps://www.nikkei.com/marketdata/ranking-jp/price-rise/?market=G_TP\nhttps://www.nikkei.com/marketdata/ranking-jp/price-drop/?market=G_TP\nhttps://s.kabutan.jp/warnings/sector_stocks_ranking/\nhttps://s.kabutan.jp/warnings/sector_stocks_ranking/?direction=asc&order=prev_price_ratio\nhttps://www.nikkei.com/marketdata/ranking-jp/trading-value/?market=all`,
  rank: `東証プライム市場の上昇率・下落率ランキングTOP5の銘柄の証券コード、銘柄名、株価、株価変動幅、株価変動率を以下の形式で出力してください。\n一覧のタイトル・一覧以外の内容は一切記述しないでください。\n\n上昇率TOP5\n（上昇率上位の表）\n下落率TOP5\n（下落率上位の表）`,
  namerank: `寄与度ランキング（トップ、ワースト）、売買代金ランキング、株価上昇率／株価下落率ランキングに記載の銘柄について\n証券コード、銘柄名を表形式で出力してください。（重複可）\n一覧表以外の内容は一切記述しないでください。\n・銘柄は各ランキングの上位5銘柄までを出力してください。`,
  top10ReasonNewsNG: `１．東証プライム市場の上昇率・下落率ランキングTOP5の銘柄について、変動率が高かった具体的な理由を、各銘柄のコードや企業名で個別に調査し、以下の要因を含めて確認できた場合のみ記載してください。\n・企業のプレスリリース（新製品、提携、M&A、業績修正など）\n・決算発表\n・証券会社による投資判断や目標株価の変更\n・大株主の大量保有報告書や保有目的の変更\n・受注、不祥事、訴訟、行政処分など、その銘柄自身に起きた出来事\n・理由にするのは、その銘柄自身が当事者になった出来事だけ。当事者が複数社いる出来事は、当事者の各社に書いてよい。\n・他社・業界・市場全体の出来事が波及しただけの銘柄（親会社・子会社の出来事、業界全体への投資判断の変更を含む）は載せない。こうした波及の話は２．のニュースに書く。\n・同じ出来事を、当事者でない複数の銘柄の理由にしない。\n・ランキングは以下を使用すること。\n{{textbox}}\n・変動理由が「具体的なニュース・決算発表等」で**確認できた銘柄のみ**を掲載すること。  \n・理由が未確認、あるいは{{today}}から一週間以上前の材料しかない場合は、**一切表示しない**。  \n・理由は{{today}}の15:29までに発表されたものに限定すること。\n・「理由が見つからない」「市場全体の調整」などの曖昧な記載は**禁止**。  \n・除外した銘柄は名前やコードも含めて**一切報告しない**。\n・ニュースは日本語・英語いずれでも構いません。\n・レポート形式ではなく、以下の形式でまとめてください。\n以下に記載のない余計な文章や表などは追加しないでください。\n\n急騰・急落銘柄の材料\nトヨタ自動車（7203）：-10.15％\n理由となる出来事：〇〇〇〇〇〇\n日付：YYYY/M/D\n詳細：XXXXXXXXXXXXX\n\nソニー（7211）：+9.15％\n理由となる出来事：〇〇〇〇〇〇\n日付：YYYY/M/D\n詳細：XXXXXXXXXXXXX\n\n２．{{today}}の東京株式市場に大きく影響を与えたニュースをまとめて\n個別株や指数の値動きについての記載はせず、ニュースの内容に文字数を割いて\n{{prevBizDay}}の15時30分から{{today}}の15時29分の間に発表されたニュースのみ記載して\nニュースの数は任せるが、多くても５～６個まで\n・個別株の値動きのまとめや個別株の決算は除く、ただし複数銘柄に影響を与えたニュースは可\n・１．に載せなかった波及の話（他社や業界の出来事が複数の銘柄に広がった話）はこちらに書いてよい。影響を受けた業種や銘柄群に触れてよい。\n・日本株の指数の値動きに関するまとめは除く\n・レポート形式ではなく、以下の形式でまとめてください。以下に記載のない余計な文章や表などは追加しないでください。\n\n{{prevBizDay}}の15時30分から{{today}}の15時29分の間に発表された東京株式市場に影響を及ぼしたニュース\n\n概要：〇〇〇〇〇〇\n日付：YYYY年M月D日\n詳細：XXXXXXXXXXXXX\n\n概要：〇〇〇〇〇〇\n日付：YYYY年M月D日\n詳細：XXXXXXXXXXXXX\n\n・記載するのは上記１と２の内容のみにしてください。上記以外の内容（分析やまとめなど）は不要です。\n・出典、出典のリンクは削除してください`,
  voiceNew: `指数動向、各ランキングから今日の東証相場を振り返り、特徴や投資家心理、市場の注目ポイントを2分超の長さで、以下の構成で解説してください。\n個人的な感想は添えず、事実を伝えることに専念してください。また、メタ情報は発言しないようにしてください。\n【構成】\n1.指数の値動き\n2.日経平均寄与度\n3.業種別の値動き\n4.個別銘柄の値動き（上昇率ランキング、下落率ランキング）\n5.売買代金ランキング\n6.ニュース{{VoiceNote_Principle}}{{VoiceNote_Basic}}{{nameConvert}}{{VoiceNote_Ks}}\n・選別、まだら模様などの表現は禁止(市場はそういうもので当たり前のこと、全銘柄が一方向に動くものではないため){{VoiceNote_tatoe}}{{VoiceNote_kaihi}}`,
  infografic: `以下の内容を基に、この日の東証マーケットを振り返る動画の最後に「まとめ」として表示する、東証マーケットのまとめ画像を作成してください。\nこの日のマーケットの特長がわかるようにしてください。\n禁止事項）全ての情報を記載してはいけません。\n情報をピックアップし、注目点のみをまとめてください。\n背景は白を基調としてください。\n画像は必ず16:9の横長（例：1920×1080）で作成してください。`,
  script: `指数動向、各ランキングから今日の東証相場を振り返り、特徴や投資家心理、市場の注目ポイントを1分半（650～800文字）程度で、以下の構成で解説する台本を作成してください。\n・個人的な感想は添えず、事実を伝えることに専念してください。\n・見出しも含めて、メタ情報は記述しないようにしてください。\n・ランキングは、すべての銘柄を読み上げる必要はありません。時間に限りがあるため、特に注目の箇所のみ紹介すれば問題ありません。\n・以下の【構成】の 2～6 は順番を問いません。\n・1～6はすべてを章立てする必要はありません。（関連する内容を１つの章でまとめても構いません）\n・機械的な話し方ではなく、人間らしい自然な話し方にしてください。 \n【構成】\n0.オープニング（今日の市場の特徴・注目点を1文でさらっと話し、本題につなげる。結論的なことを言ってしまっても大丈夫です。もったいぶると視聴者は離れます）\n1.指数の値動き\n2.日経平均寄与度\n3.業種別の値動き\n4.個別銘柄の値動き（上昇率ランキング、下落率ランキング）\n5.売買代金ランキング\n6.ニュース\n7.まとめ\n【ルールの原則】\n以下の個別ルールを適用するにあたり、下記の3つの原則を応答の最初から最後まで、常に厳守してください。\n1. ルールは静かに適用する:すべてのルールは、会話の裏側で静かに適用してください。ルールの適用過程や、「〇〇というルールに従い、」のような前置きは一切不要です。\n2. 自然な発話（繰り返し厳禁）:特定の単語や数値を不自然に繰り返す癖があります。（例：「上期、上期は」「4500万円。4500万円」）。すべての発言は、自然な人間の会話のように、一度だけ行ってください。\n3. 一貫性と自己チェック:指示されたルールは、応答の途中で忘れることなく、最後まで一貫して適用してください。応答を終える前に、すべての指示が守られているか必ず自己チェックする習慣をつけてください。\n【基本ルール】\n・この音声では、元の資料やソース、レポート、出典などの存在に一切触れず、内容のみを自然な解説としてまとめてください。\n・日付は「今日」「昨日」という表現を使わず、必ず「8月5日」のように月日で書いてください。年は入れず、月日だけにすること。特定の日付に続く「前日」などの表現は問題ありません。
・数字はそのまま音声になるため、金額などの大きな数値は必ず「兆・億・万」の単位を付けた読み方で書くこと。（例：「15000億円」ではなく「1兆5000億円」、「12000万円」ではなく「1億2000万円」、「1500000円」ではなく「150万円」）\n・数値に「,」（カンマ）は入れないこと。（例：「58,753円」ではなく「58753円」）\n・無理に1人称を使用しなくても問題ありませんが、使用する場合には1人称は「わたし」にしてください。\n・社名・銘柄名の前に「米」などの国名を付けない。国を言う必要があるときは「アメリカ」と書く。\n・銘柄名は銘柄名一覧表の「銘柄名（正式）」を使用してください。ただし、銘柄名一覧表にない場合は、ソースの名称もしくはレポートの名称を使用してください。\n・選別、まだら模様などの表現は禁止(市場はそういうもので当たり前のこと、全銘柄が一方向に動くものではないため)\n【比喩・たとえ表現のルール】\n・原則として、比喩やたとえ話は使わないこと。\n・「例えるなら〜のようなもので…」「〜にたとえると…」と前置きして、たとえ話を広げる表現は使わないこと。\n・どうしても比喩が必要な場合のみ、「渋滞のように動きが遅くなる」のような、ごく一般的で短い一言の比喩にとどめること。\n・比喩を使うか迷う場合は、比喩を使わずにストレートに説明することを優先すること。`,
  presen1: `以下の形式で、表紙（1行目のタイトルはそのまま、2行目以降が本文）、指数、値上がり値下がり、寄与度、業種別騰落率、ニュースを出力してください。\n表紙の本文は、改行せずに、140文字程度でこの日の市場を簡潔にまとめてください。\n銘柄名は銘柄名一覧表の「銘柄名（正式）」を使用してください。\nただし、銘柄名一覧表にない場合は、ソースの名称もしくはレポートの名称を使用してください。\n[上昇率][下落率][寄与度][売買代金]の銘柄名は、表に収めるため、銘柄名一覧表にある銘柄も含めて「ホールディングス」はＨＤ、「フィナンシャルグループ」はＦＧ、「グループ」はＧに変換してください（例：ソフトバンクＧ、キオクシアＨＤ）。\nニュースの見出しは30文字（60バイト）以内、ニュースの詳細は90文字（180バイト）以内にまとめてください。\nニュースは最大5本までとし、東京株式市場に影響を及ぼしたニュースから、特に市場への影響が大きかったと思われるものを選定してください。ただし、ニュースの本数が4本に満たない場合に限り、個別銘柄の急騰・急落銘柄の材料を加えて、合計4本としてください。\n\n\n日付: 2026/03/15\n\n[表紙]\nマーケット振り返り\n2026年3月15日の日本株式市場は全体的に上昇。\n日経平均は+170円と小幅続伸。\n\n[指数]\n日経平均|58,753.39|+170.27|+0.29%\nTOPIX|3,880.34|+37.18|+0.97%\n東証スタンダードTOP20|1,612.59|+2.74|+0.17%\n東証グロースCore|875.24|+15.98|+1.86%\n\n[上昇率]\n東邦チタニウム|5727|2,291|+400|+21.15%\nテクセンドフォトマスク|429A|3,375|+479|+16.54%\nＳＨＩＦＴ|3697|691.2|+87.2|+14.44%\nAppier G|4180|818|+96|+13.30%\nユニチカ|3103|1,617|+189|+13.24%\n\n[下落率]\n楽天銀行|5838|6,878|-1,080|-13.57%\n松屋|8237|2,548|-318|-11.10%\nヨコオ|6800|3,415|-330|-8.81%\n日東紡績|3110|25,470|-2,210|-7.98%\n大和冷機工業|6459|1,804|-151|-7.72%\n\n[寄与度]\nソフトバンクG|9984|+129.16\nファナック|6954|+46.46\nリクルートHD|6098|+46.13\nＴＤＫ|6762|+26.32\nフジクラ|5803|+21.39\n---\nアドバンテスト|6857|-131.03\n東京エレクトロン|8035|-92.25\nダイキン工業|6367|-27.74\nイビデン|4062|-23.60\n住友電気工業|5802|-15.88\n\n[売買代金]\nキオクシアHD|285A|21,240|-225|-1.05%|5,946億円\nフジクラ|5803|27,465|+640|+2.39%|4,425億円\nアドバンテスト|6857|28,125|-490|-1.71%|3,246億円\nＪＸ金属|5016|4,142|-3|-0.07%|3,189億円\nディスコ|6146|79,070|-930|-1.16%|2,103億円\n\n[業種]\nサービス業|+3.29%|20.4倍\n銀行業|+3.28%|15.3倍\n海運業|+2.81%|10.9倍\n情報・通信業|+2.60%|26.3倍\n保険業|+2.36%|18.3倍\n---\n小売業|-1.39%|33.6倍\nガラス・土石|-1.02%|76.6倍\n非鉄金属|-0.87%|26.6倍\n食料品|-0.63%|28.8倍\n鉄鋼|-0.24%|16.8倍\n\n[ニュース]\nエヌビディア　11-1月期決算|純利益前年同期比+94%、売上高+73%でいずれも過去最高。2-4月期見通し約780億ドル。\n楽天G　フィンテック事業再編協議再開|楽天銀行・カード・証券をHDとして集約する組織再編を想定し、協議再開を公表。\n高市首相　IMF提言・消費税・日銀政策に言及|飲食料品の消費税2年間停止案を一定評価。日銀政策について2%物価目標の安定実現に向けた運営に期待。\n内閣府　12月景気動向指数改定値|一致指数前月比0.6ポイント低下の114.3。基調判断「足踏みを示している」を据え置き。`,
  reportKk: `各サイトのデータからは指数、各ランキング、レポートからは急騰・急落銘柄の材料、東京株式市場に影響を及ぼしたニュースをまとめて出力してください。\n・急騰・急落銘柄の材料、東京株式市場に影響を及ぼしたニュースは、レポートに記載の内容をそのまま出力してください。ただし、銘柄名は「銘柄名一覧表」の「銘柄名（正式）」に置き換えてください。\n・指数は銘柄名、株価、前日比（日経平均、TOPIX、東証スタンダード、東証グロース）\n・各市場（プライム、スタンダード、グロース）の出来高・時価総額\n・寄与度ランキング（トップ、ワースト）は銘柄名、証券コード、寄与度\n・業種別ランキング（トップ、ワースト）は業種名、変動率、PER\n・売買代金ランキングは銘柄名、証券コード、株価、前日比、売買代金\n・株価上昇率／株価下落率ランキングは銘柄名、証券コード、株価、前日比\n※前日比は「変動幅（変動率）」形式、ランキングは上位5位まで\n※業種別ランキングは、変動率がマイナスでも上位5位まで、変動率がプラスでも下位5位まで記載する。\n※ランキングや指数はいつ時点の情報かを記述しない\n・まとめ→今日の東証相場を振り返り、特徴や投資家心理、市場の注目ポイントのまとめ\n{{nameConvert}}`,
  xNotify: "以下の資料から２分で{{intro}}動画のサムネイルの文字と、Xへの投稿文を作成してください。\n\n{{textbox}}",
  photoTop: `「東証マーケットを振り返る」をイメージして画像を生成してください。\n文字や企業ロゴは記載しないでください。`,
  photoNews: `以下の中に記載の【東京株式市場に影響を及ぼしたニュース】の中から1つのみ（複数を混ぜない）をピックアップし、そのニュースをイメージした画像を生成してください。\n文字や企業ロゴは記載しないでください。\n画像はリアルで、写真のような仕上がりにしてください。\n人物は極力描かないようにしてください。\n\n{{textbox}}`,
};
// 回答をツールへ貼り戻すプロンプト用：ChatGPT側のコピーボタンでそのまま貼れるようコードブロック出力を指示
// ※テンプレート本体はAPI生成でも使うため、コピー時にだけ末尾へ付加する
const AP_CODEBLOCK_NOTE = `\n\n【出力形式】\n・回答全体を1つのコードブロック（\`\`\`）で囲んで出力してください。\n・コードブロックの外には何も書かないでください。\n・太字（**）、見出し（#）などのマークダウン記法は使わないでください。`;
const AP_CODEBLOCK_NOTE_SNS = `\n\n【出力形式】\n・サムネイルの文字とXへの投稿文は、それぞれ別のコードブロック（\`\`\`）で囲んで出力してください。\n・コードブロックの中では、太字（**）、見出し（#）などのマークダウン記法は使わないでください。`;
const AP_CODEBLOCK_IDS = { rank: AP_CODEBLOCK_NOTE, top10ReasonNewsNG: AP_CODEBLOCK_NOTE, presen1: AP_CODEBLOCK_NOTE, reportKk: AP_CODEBLOCK_NOTE, xNotify: AP_CODEBLOCK_NOTE_SNS };
const AP_VERIFY_PROMPT = `指摘箇所、指摘内容から指摘箇所の修正を行うことが妥当か、修正後内容が正しいか確認してください。
正しくない場合には、不明点や確認点があればすべて調査し、レポートに記載できる形式で修正後内容を提示してください。
結果はそのまま読むので、コードブロックには入れないでください。引用・出典・脚注も付けないでください。`;
const AP_FIX_PROMPT = `指摘箇所を指示の内容に沿って修正し、全文出力してください。\nただし、指摘していない箇所は一切変更しないでください。` + AP_CODEBLOCK_NOTE;

const AP_INTRO = "今日の東京株式市場を振り返る";

function apIsBusinessDay(date){
  const day = date.getDay();
  if (day === 0 || day === 6) return false;
  const y = date.getFullYear(), m = String(date.getMonth()+1).padStart(2,'0'), d = String(date.getDate()).padStart(2,'0');
  return !AP_HOLIDAYS.includes(`${y}-${m}-${d}`);
}
function apMostRecentBizDay(date){ let d = new Date(date); while(!apIsBusinessDay(d)) d.setDate(d.getDate()-1); return d; }
function apPrevBizDayOf(date){ let d = new Date(date); d.setDate(d.getDate()-1); while(!apIsBusinessDay(d)) d.setDate(d.getDate()-1); return d; }
function apFormatDate(date){ return `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日`; }
function apReplaceVariables(text, vars){
  if (typeof text !== 'string') return '';
  let s = text, changed = true, counter = 0;
  while (changed && counter < 10){
    changed = false;
    s = s.replace(/{{(.*?)}}/g, (m, k) => { const v = vars[k.trim()]; if (v !== undefined){ changed = true; return v; } return m; });
    counter++;
  }
  return s;
}
function ssgIso(n){ return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}`; }
function ssgWorkDay(){ return ssgIso(apMostRecentBizDay(new Date())); }   // 今日の営業日（ブラウザ保存の「日が変わった」の判定・画像の日付）
function ssgBizDayOf(dateStr){ return /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr||'')) ? ssgIso(apMostRecentBizDay(new Date(dateStr+'T00:00:00'))) : ssgWorkDay(); }
function ssgEffDayOf(dateStr){
  const bd=ssgBizDayOf(dateStr);
  const j=new Date(Date.now()+9*3600e3), p=n=>String(n).padStart(2,'0');
  const today=`${j.getUTCFullYear()}-${p(j.getUTCMonth()+1)}-${p(j.getUTCDate())}`, hm=`${p(j.getUTCHours())}:${p(j.getUTCMinutes())}`;
  const local=new Date(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate());
  if(bd===today && apIsBusinessDay(local) && hm<'09:00') return ssgIso(apPrevBizDayOf(local));
  return bd;
}

// ===== 取得したデータは何日のデータか（2026-11-16。index.html の説明を参照）=====
const AUTO_CLOSE_HM = '15:30', AUTO_OPEN_HM = '09:00';
function autoJst(iso){ const d=new Date(iso); if(isNaN(d)) return null; const j=new Date(d.getTime()+9*3600e3); const p=n=>String(n).padStart(2,'0'); return { date:`${j.getUTCFullYear()}-${p(j.getUTCMonth()+1)}-${p(j.getUTCDate())}`, hm:`${p(j.getUTCHours())}:${p(j.getUTCMinutes())}`, local:new Date(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate()) }; }
function autoDataDay(sources, fetchedAt){
  const list=(sources||[]).filter(s=>s && s.ok && s.asOf && /^\d{4}-\d{2}-\d{2}$/.test(s.asOf.date));
  if(list.length){
    const cnt={}; for(const s of list) cnt[s.asOf.date]=(cnt[s.asOf.date]||0)+1;
    const day=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a]||b.localeCompare(a))[0];
    const time=list.filter(s=>s.asOf.date===day).map(s=>s.asOf.time).sort().pop()||'';
    return { day, time, trading:!!time && time<AUTO_CLOSE_HM, by:'page', odd:list.filter(s=>s.asOf.date!==day).map(s=>`${s.label}：${s.asOf.date} ${s.asOf.time}`) };
  }
  const j=fetchedAt && autoJst(fetchedAt); if(!j) return null;
  const biz=apIsBusinessDay(j.local);
  if(biz && j.hm>=AUTO_CLOSE_HM) return { day:j.date, time:j.hm, trading:false, by:'time', odd:[] };
  if(biz && j.hm>=AUTO_OPEN_HM) return { day:j.date, time:j.hm, trading:true, by:'time', odd:[] };
  return { day:ssgIso(biz ? apPrevBizDayOf(j.local) : apMostRecentBizDay(j.local)), time:'', trading:false, by:'time', odd:[] };
}

// ===== 銘柄コードと銘柄名一覧表 =====
const AUTO_CODE_RE = /\b(\d{3}[0-9A-Za-z])\b/g;

// 名称RANK の各行 → 一覧表の行（lookup(code) は正式名称か null。辞書に無いコードは捨てる・重複は1つ）
function ssgConvertNames(raw, lookup){
  const seen = new Set();
  const rows = [];
  let dropped = 0;
  for(const line of raw.split(/\r?\n/)){
    if(!line.trim()) continue;
    AUTO_CODE_RE.lastIndex = 0;
    const m = AUTO_CODE_RE.exec(line);
    if(!m){ continue; }
    const code = m[1];
    const official = lookup(code);
    if(official === null){ dropped++; continue; }   // 辞書に無いコードは破棄（GPT仕様）
    if(seen.has(code)) continue;                     // 一覧表は重複排除
    seen.add(code);
    const orig = line.replace(m[1], '').replace(/[|｜,、\t]+/g,' ').replace(/\s+/g,' ').trim();
    rows.push({ code, orig, official });
  }
  return { rows, dropped };
}
function ssgMeigaraTable(rows){
  return '## 銘柄名一覧表\n\n| コード | 銘柄名（元） | 銘柄名（正式） |\n| :--- | :--- | :--- |\n'
    + rows.map(r=>`| ${r.code} | ${r.orig} | ${r.official} |`).join('\n');
}

// ===== コードで RANK を生成（AI不要）。sources は /api/fetch-sources の sources =====
function ssgSrcMap(sources){ const m={}; (sources||[]).forEach(s=>{ m[s.key]=s; }); return m; }
function ssgGenAnalysisRank(sources){
  const b=ssgSrcMap(sources);
  const rise=(b.nikkei_rise&&b.nikkei_rise.rows)||[];
  const drop=(b.nikkei_drop&&b.nikkei_drop.rows)||[];
  if(!rise.length && !drop.length) return '';
  const sgn=(v)=>{ v=String(v); return v.startsWith('-')?v:('+'+v); };
  const fmt=rows=>rows.slice(0,5).map(r=>`${r.code} ${r.name} ${r.price}円 ${sgn(r.change)}円 ${sgn(r.rate)}%`).join('\n');
  return `上昇率TOP5\n証券コード 銘柄名 株価 株価変動幅 株価変動率\n${fmt(rise)}\n下落率TOP5\n証券コード 銘柄名 株価 株価変動幅 株価変動率\n${fmt(drop)}`;
}

function ssgGenNameRank(sources, lookup){
  const b=ssgSrcMap(sources);
  const out=[];
  const push=(rows)=>{ (rows||[]).slice(0,5).forEach(r=>{ if(!r.code) return; const nm=r.name||lookup(r.code)||''; out.push(`${r.code} ${nm}`); }); };
  push(b.kabutan_contrib_desc&&b.kabutan_contrib_desc.rows);
  push(b.kabutan_contrib_asc&&b.kabutan_contrib_asc.rows);
  push(b.nikkei_value&&b.nikkei_value.rows);
  push(b.nikkei_rise&&b.nikkei_rise.rows);
  push(b.nikkei_drop&&b.nikkei_drop.rows);
  if(!out.length) return '';
  return '証券コード 銘柄名\n'+out.join('\n');
}

// ===== プロンプト =====
// {{変数}} の値（today・prevBizDay は「2026年12月3日」の形）
function ssgPromptVars(today, prevBizDay){
  return {
    today, prevBizDay, intro: AP_INTRO, textbox: '',
    nameConvert: AP_COMMON.nameConvert,
    VoiceNote_Principle: AP_COMMON.VoiceNote_Principle,
    VoiceNote_Basic: AP_COMMON.VoiceNote_Basic,
    VoiceNote_tatoe: AP_COMMON.VoiceNote_tatoe,
    VoiceNote_kaihi: AP_COMMON.VoiceNote_kaihi,
    VoiceNote_Ks: '',
  };
}
// 基準日（YYYY-MM-DD）の回の today・prevBizDay（index.html の apUpdateDates と同じ決まり）
function ssgDatesOf(baseDateStr){
  const base = baseDateStr ? new Date(baseDateStr+'T00:00:00') : new Date();
  const today = apMostRecentBizDay(base);
  return { today: apFormatDate(today), prevBizDay: apFormatDate(apPrevBizDayOf(today)) };
}
// ② 📋 ChatGPT分析プロンプト（vars.textbox＝分析RANK）
function ssgReasonPrompt(vars){ return apReplaceVariables(AP_COPY_TEXTS.top10ReasonNewsNG, vars) + AP_CODEBLOCK_NOTE; }
// ② ✅ CK（report＝② のレポート欄。前後の空白は呼ぶ側で落とす）
function ssgCkPrompt(vars, report){
  const base=apReplaceVariables(AP_COPY_TEXTS.top10ReasonNewsNG, vars);
  const final=`以下のレポートは、以下の指示でAIが生成したものです。\nレポートのファクトチェックを行い、誤っている個所と指示に沿っていない箇所のみを指摘してください。\n指摘は件数が多くても構わないので、すべて指摘してください。\n指摘がある場合には、指摘箇所、指摘内容、修正後内容を記載してください。\nレイアウトや出力形式に関する指摘は不要です。\n\n--指示--\n${base}\n\n--レポート--\n\n${report}`;
  return final;
}

const api = { AP_HOLIDAYS, AP_COMMON, AP_COPY_TEXTS, AP_CODEBLOCK_NOTE, AP_CODEBLOCK_NOTE_SNS, AP_CODEBLOCK_IDS, AP_VERIFY_PROMPT, AP_FIX_PROMPT, AP_INTRO,
  apIsBusinessDay, apMostRecentBizDay, apPrevBizDayOf, apFormatDate, apReplaceVariables, ssgIso, ssgWorkDay, ssgBizDayOf, ssgEffDayOf,
  AUTO_CLOSE_HM, AUTO_OPEN_HM, autoJst, autoDataDay, AUTO_CODE_RE, ssgConvertNames, ssgMeigaraTable, ssgSrcMap, ssgGenAnalysisRank, ssgGenNameRank,
  ssgPromptVars, ssgDatesOf, ssgReasonPrompt, ssgCkPrompt };
if (typeof module === 'object' && module && module.exports) module.exports = api;
else Object.assign(root, api);
})(typeof globalThis !== 'undefined' ? globalThis : this);
