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
  '2026-09-23','2026-10-12','2026-11-03','2026-11-23','2026-12-31',
  // 2027（2026-12-03 足した。祝日法の決まりから計算：春分 3/21 が日曜で 3/22 が振替休日、秋分 9/23。1/2・1/3 は土日）
  '2027-01-01','2027-01-11','2027-02-11','2027-02-23','2027-03-22',
  '2027-04-29','2027-05-03','2027-05-04','2027-05-05','2027-07-19',
  '2027-08-11','2027-09-20','2027-09-23','2027-10-11','2027-11-03',
  '2027-11-23','2027-12-31'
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
  script: `指数動向、各ランキングから今日の東証相場を振り返り、特徴や投資家心理、市場の注目ポイントを1分半（650～800文字）程度で、以下の構成で解説する台本を作成してください。\n・個人的な感想は添えず、事実を伝えることに専念してください。\n・見出しも含めて、メタ情報は記述しないようにしてください。\n・ランキングは、すべての銘柄を読み上げる必要はありません。時間に限りがあるため、特に注目の箇所のみ紹介すれば問題ありません。\n・個別銘柄の値動きとニュースは、重要なものだけを選び、それぞれ多くても2つまでにしてください。選ばなかったものには触れません（「ほかにも〜」とまとめて言うこともしない）。1つにつき1文（全角50文字以内）で「何が・なぜ・どうなったか」だけを言います。\n・取り上げる数を減らしたぶん、1つあたりの説明を長くしないでください。文字数を埋めるために、背景・補足・言い換えを足さないでください（全体が650文字より短くなってもかまいません）。\n・以下の【構成】の 2～6 は順番を問いません。\n・1～6はすべてを章立てする必要はありません。（関連する内容を１つの章でまとめても構いません）\n・機械的な話し方ではなく、人間らしい自然な話し方にしてください。 \n【構成】\n0.オープニング（今日の市場の特徴・注目点を1文でさらっと話し、本題につなげる。結論的なことを言ってしまっても大丈夫です。もったいぶると視聴者は離れます）\n1.指数の値動き\n2.日経平均寄与度\n3.業種別の値動き\n4.個別銘柄の値動き（上昇率ランキング、下落率ランキングから、値動きが大きい・材料が相場全体に関わる銘柄を1銘柄ずつ、合わせて多くても2銘柄。全部は読まない）\n5.売買代金ランキング\n6.ニュース（相場への影響が大きかった1〜2つの事項だけ。ほかの項目で説明したニュースは、ここではくり返さない。全部は読まない）\n7.まとめ\n【ルールの原則】\n以下の個別ルールを適用するにあたり、下記の3つの原則を応答の最初から最後まで、常に厳守してください。\n1. ルールは静かに適用する:すべてのルールは、会話の裏側で静かに適用してください。ルールの適用過程や、「〇〇というルールに従い、」のような前置きは一切不要です。\n2. 自然な発話（繰り返し厳禁）:特定の単語や数値を不自然に繰り返す癖があります。（例：「上期、上期は」「4500万円。4500万円」）。すべての発言は、自然な人間の会話のように、一度だけ行ってください。\n3. 一貫性と自己チェック:指示されたルールは、応答の途中で忘れることなく、最後まで一貫して適用してください。応答を終える前に、すべての指示が守られているか必ず自己チェックする習慣をつけてください。\n【基本ルール】\n・この音声では、元の資料やソース、レポート、出典などの存在に一切触れず、内容のみを自然な解説としてまとめてください。\n・日付は「今日」「昨日」という表現を使わず、必ず「8月5日」のように月日で書いてください。年は入れず、月日だけにすること。特定の日付に続く「前日」などの表現は問題ありません。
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


// ===== 2026-12-03（2回目）：index.html から中身を変えずに移したもの =====
// ランキングの銘柄名を略記へ（ホールディングス→ＨＤ 等）。順序重要（FG→HD→G）
// 前の「・」やスペースも消す（「レゾナック・ホールディングス」→「レゾナックＨＤ」。2026-12-07 すみぽん「レゾナック・HD になっている」。
// SNS の ssgShortHoldings と同じ扱い）。AI がはじめから「レゾナック・HD」と書いたときも、HD の前の「・」・スペースを消してＨＤにそろえる
function autoAbbrevName(name){
  const SEP='[・･\\s　]*';
  return String(name)
    .replace(new RegExp(SEP+'フィナンシャル'+SEP+'グループ','g'), 'ＦＧ')
    .replace(new RegExp(SEP+'ホールディングス','g'), 'ＨＤ')
    .replace(new RegExp(SEP+'グループ','g'), 'Ｇ')
    .replace(/(?<=\S)[・･\s　]+(?:HD|ＨＤ)(?![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])/g, 'ＨＤ')
    .replace(/(?<=\S)[・･\s　]+(?:FG|ＦＧ)(?![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])/g, 'ＦＧ');
}
// スライド文章の「ランキング系セクションの銘柄名」だけ略記変換（ニュース・表紙・指数・業種は対象外）
function autoApplyRankAbbrev(text){
  const rankSections=new Set(['上昇率','下落率','寄与度','売買代金']);
  let cur=null;
  return text.split('\n').map(line=>{
    const secM=line.trim().match(/^\[(.+)\]$/);
    if(secM){ cur=secM[1]; return line; }
    if(cur && rankSections.has(cur) && line.includes('|')){
      const parts=line.split('|');
      parts[0]=autoAbbrevName(parts[0]);   // 銘柄名は先頭フィールド
      return parts.join('|');
    }
    return line;
  }).join('\n');
}
// 売買代金(円) → 「◯◯億円」に丸める
function autoYenToOku(v){
  const n=parseInt(String(v).replace(/[^\d]/g,''),10);
  if(!n) return v;
  return Math.round(n/1e8).toLocaleString('en-US')+'億円';
}
// 日経の行データ → 人が読める1行テキスト
function autoRowsToText(rows, withValue){
  return rows.map(r=>{
    let s = `${r.rank}位 ${r.code} ${r.name}（${r.industry}） 変動率${r.rate}% 株価${r.price} 前日比${r.change}`;
    if(withValue) s += ` 売買代金${autoYenToOku(r.value)}`;
    return s;
  }).join('\n');
}
// 指数は「日経平均・TOPIX・東証スタンダードTOP20・東証グロースCore」の4つに固定して渡す
function autoIndexToText(rows){
  const nikkei=rows.find(r=>r.name==='日経平均');
  const topix=rows.find(r=>r.name==='TOPIX');
  const std=rows.find(r=>/スタンダード/.test(r.name)&&/TOP20/.test(r.name));
  const gro=rows.find(r=>/グロース/.test(r.name)&&/Core/.test(r.name));
  const line=(nm,r)=>r?`${nm}｜${r.value}｜${r.change}｜${r.pct}`:'';
  return [line('日経平均',nikkei),line('TOPIX',topix),line('東証スタンダードTOP20',std),line('東証グロースCore',gro)].filter(Boolean).join('\n');
}
function autoSectorToText(rows){ return rows.map(r=>`${r.name} ${r.rate} PER${r.per}`).join('\n'); }
// ===== 「AIに送る全文」プレビュー（送信と同じ組み立て。CF側の資料整形も再現）=====
function autoFmtPayload(prompt, resources){
  const resText=(resources||[]).map(r=>`【${r.label}】\n${r.text}`).join('\n\n');
  return resText ? `以下の資料のみを根拠として、指示に厳密に従って回答してください。資料に無い情報を創作しないでください。\n\n===== 資料 =====\n${resText}\n\n===== 指示 =====\n${prompt}` : prompt;
}
// 全自動版の台本は、動画で場面ごとに使うため [区切り名] の行を付けさせる（自動版・手動版のコピーには付けない）
const AUTO_SCRIPT_TAGS = ['オープニング','指数','寄与度','業種','値上がり率','値下がり率','売買代金','ニュース','まとめ'];
// 【動画の読み上げとして】は【構成】のすぐ後ろに入れる（末尾だと長いルールの後ろで守られにくかった）
const AUTO_SCRIPT_VIDEO_RULES = `【動画の読み上げとして】\n・ランキングや数字は動画の画面に出ます。各区切りの最初の文を「〜では」「〜には」のような、何の話かを示す言い方で始めず、銘柄名や業種名から始めてください。\n・数字は全部を読まず、要点になるものだけにしてください。\n・ひとつの区切りの中で、同じ内容を、言い換えても同じ言葉でも、くり返し言わないでください。\n・オープニングとまとめで「本日」と言うところは、月日で言ってください。\n・オープニングでは、個別の指数の値動きは言わないでください。\n・「東証相場」や「東証」と書く必要はありません。\n`;
const AUTO_SCRIPT_PARTS_NOTE = `\n【出力の形】\n・動画の場面に合わせるため、台本の各部分の前に、次のうち当てはまる区切りを1行で書いてください。この行は読み上げません。\n${AUTO_SCRIPT_TAGS.map(t=>'['+t+']').join(' ')}`;
const AUTO_SCRIPT_FREE_ORDER = '・以下の【構成】の 2～6 は順番を問いません。\n';
// 台本から [区切り名] の行を除く（読み上げ・コピー・文字数で使う）
const AUTO_SCRIPT_TAG_RE = new RegExp('^\\s*[\\[［【]\\s*(' + AUTO_SCRIPT_TAGS.join('|') + ')\\s*[\\]］】]\\s*$');
function autoStripScriptTags(text){ return String(text||'').split('\n').filter(l=>!AUTO_SCRIPT_TAG_RE.test(l)).join('\n'); }
// 台本を区切りごとに分ける（{オープニング:'…', 指数:'…', …}）。区切りが無ければ {}
function autoScriptSections(text){
  const out={}; let cur=null;
  for(const line of String(text||'').replace(/\r\n/g,'\n').split('\n')){
    const m=line.match(AUTO_SCRIPT_TAG_RE);
    if(m){ cur=m[1]; if(!(cur in out)) out[cur]=''; continue; }
    if(cur && line.trim()) out[cur]+=(out[cur]?'\n':'')+line.trim();
  }
  return out;
}
const AUTO_SNS_PROMPT = `あなたはYouTube「東証マーケット振り返り」動画の担当です。本日のデータ（資料）を基に、サムネ案とX投稿文を作成してください。

【サムネ案（3本＋最有力）】
・スラッシュ区切りの1行（上段／中段／下段）。上段＝感情・問題提起／中段＝その日の注目点／下段＝具体的な問いかけ。
・「え、なんで？」と思わせるギャップを優先。順当な結論は禁止。
・強調：下段は、目を引きたい言葉を2か所、記号で挟んで色を付ける。前のほうの言葉を #言葉#（水色）、後ろのほうの言葉を %言葉%（黄色）で挟む。上段と中段には記号を付けない。
・禁止：！ ？ 数値 株価の方向性（上昇/下落の明示） スペース 引用符。1・3段目は全角8〜10文字、2段目は6〜9文字。強調の記号（# %）は文字数に数えない。

【X投稿文】
・その日の市場環境（相場全体を動かした出来事）と、それを受けてどういう銘柄が動いたかを書く。銘柄名は、注目すべきものに絞る。
・ランキングや変動率などの数値を細かく記述する必要はない。
・絵文字を交え、ハッシュタグも含めて全角120文字程度。銘柄名を入れて興味を引く。煽り・断定は避ける。
・見る人が検索しそうな・見たくなる銘柄名やキーワード（出来事・企業・製品・テーマの名前など）が出てきたら、その直前に「#」を付けてハッシュタグ化する。「#」と銘柄名の間は空けず、「#銘柄名」の前と後ろに半角スペースを入れる。銘柄名は正式名称のまま区切らない。ただし「ホールディングス」は省き（前の「・」や空白も残さない）、省いて3文字以内になるときは「HD」を付ける。
・ハッシュタグが5個に満たないときだけ、同様のルールで選定したハッシュタグを末尾に足し、合わせて5個までにする。本文中のハッシュタグと同じものは書かない。
・上記以外の、汎用的な用語（株式投資、日本株 など）のハッシュタグは不要。
・社名・銘柄名の前に「米」などの国名を付けない。国を言う必要があるときは「米国」と書く。

【締めの問い】
・まず、その日の市場で注目すべき点について短くまとめてください。
・その文章を、問いかけの形式に変換し、全角25文字程度にまとめてください。
　例：AはBである→AがBになったのはなぜか。　Bは～でAが広がったと思いますか。　など（あくまでも例で形式は問わない）
・問いは、注目点を受けて市場で起きたことについて問う形にする。
・問いは「〜でしょうか」か「〜と思いますか」で終える文章とする。

出力は必ず次の形式（区切り「===」を厳守）:
🎨サムネ案
①上段／中段／下段
②上段／中段／下段
③上段／中段／下段
最有力：①〜③のいずれか（理由）
===
🕊️X投稿文
（本文・絵文字あり。末尾のハッシュタグは、足すときだけ書く）
===
■注目点
（注目すべき点の短いまとめ）
■締めの問い
（問いかけの1文）`;
// 全自動版の X投稿文だけに足す1行（自動版のプロンプトは変えない）
const AUTO_SNS_FULL_NOTE = '\n・「東証相場」や「東証」と書く必要はありません。';
// ②③の返答の区切りの行（この順で1行ずつ）
const AUTO_MANUAL_REST_MARKS=['■サムネ/X','■スライド文章'];
// 締めの問い（2026-11-21 すみぽん）：返答の3つ目の部分の「■締めの問い」の次の1文。無ければ ''
function snsCloseQuestion(part){
  const lines=String(part||'').split('\n').map(l=>l.trim());
  const i=lines.findIndex(l=>l.replace(/[\s*]/g,'')==='■締めの問い');
  if(i<0) return '';
  return lines.slice(i+1).find(l=>l && !l.startsWith('■')) || '';
}
// X投稿文の本文の後ろ（末尾のハッシュタグだけの行より前）に、締めの問いをつなげる
function snsJoinQuestion(x, q){
  if(!q) return x;
  q=String(q).replace(/[Ａ-Ｚａ-ｚ０-９]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0));   // 問いの全角の英数字は半角に（本文の「AI」とそろえる）
  const lines=String(x||'').split('\n');
  let k=lines.length;
  while(k>0 && (!lines[k-1].trim() || /^([#＃][^\s#＃　]+[\s　]*)+$/.test(lines[k-1].trim()))) k--;
  if(k===0) return q+(x?'\n'+x:'');
  let last=lines[k-1].replace(/\s+$/,'');
  // 文の終わり（。！？）のあとに同じ行で付いている末尾のハッシュタグは、問いの後ろ（いちばん最後）へ移す（2026-11-21 すみぽん）
  const tail=last.match(/([。！？!?])((?:[\s　]*[#＃][^\s#＃　]+)+)$/);
  let moved='';
  if(tail){ moved=tail[2].trim().replace(/[\s　]+/g,' '); last=last.slice(0, last.length-tail[2].length); }
  lines[k-1]=last+(/[#＃][^\s#＃　]+$/.test(last)?' ':'')+q;   // 本文がハッシュタグで終わっていたら、タグに続かないよう空ける
  if(moved){
    const t=lines.findIndex((l,i)=>i>=k && l.trim());   // もともと末尾にあるハッシュタグの行
    if(t>=0) lines[t]=moved+' '+lines[t].trim(); else lines.splice(k,0,moved);
  }
  return lines.join('\n');
}
// ②③の返答を区切りの行で2つに分ける。区切りが欠けていたら止める（欄には入れない）
function autoManualSplitRest(text){
  const lines=String(text||'').split('\n');
  const at=AUTO_MANUAL_REST_MARKS.map(m=>lines.findIndex(l=>l.replace(/[*#\s]/g,'')===m.replace(/\s/g,'')));
  const miss=AUTO_MANUAL_REST_MARKS.filter((m,i)=>at[i]<0);
  if(miss.length) throw new Error('区切りの行が見つかりません：'+miss.join('・')+'（欄には入れていません）');
  if(!(at[0]<at[1])) throw new Error('区切りの行の順番が違います（欄には入れていません）');
  const part=(a,b)=>lines.slice(a+1,b).join('\n').trim();
  return { sns:part(at[0],at[1]), slide:part(at[1],lines.length) };
}
// ChatGPTの回答からコードブロック（\`\`\`）を外す。{text: 外した文, blocks: 各ブロックの中身}
// ブロックが無ければそのまま（ChatGPTのコピーボタンで中身だけ写した場合もそのまま通る）
function autoStripCodeFence(raw){
  const t=String(raw||'').replace(/\r\n/g,'\n').trim();
  const blocks=[]; const re=/\`\`\`[^\n]*\n([\s\S]*?)\n?\`\`\`/g; let m;
  while((m=re.exec(t))) blocks.push(m[1].trim());
  if(!blocks.length) return { text:t, blocks:[] };
  // 「===」などブロックの外に書かれた区切りは残す（ブロックの囲いだけ外す）
  const text=t.replace(re, (_,inner)=>inner.trim()).trim();
  return { text, blocks };
}
// 生成文の無駄な空行を除去（改行が2回以上連続 → 1回に。空白のみの行も空行として除去）
// ※スライド文章・全情報など構造区切りに空行を使う出力には適用しない
function autoStripBlankLines(text){
  return (text||'').replace(/\r\n/g,'\n').replace(/\n[ \t　]*(?=\n)/g,'').trim();
}
// 台本の数値からカンマを外す（58,753 → 58753）。数字のあとに3桁が続く「,」「，」だけ（2026-11-25 すみぽん）
function autoNoNumComma(text){ let t=String(text||''), p; do{ p=t; t=t.replace(/(\d)[,，](\d{3})(?!\d)/g,'$1$2'); }while(t!==p); return t; }
// 文字列を中央付近の「改行位置」で2分割（区切りは必ず改行に揃える。改行が無ければ後半は空）
function autoSplitAtMiddleNewline(text){
  const t=(text||'').replace(/\r\n/g,'\n').trim();
  const idxs=[]; for(let i=0;i<t.length;i++){ if(t[i]==='\n') idxs.push(i); }
  if(!idxs.length) return [t, ''];
  const mid=t.length/2;
  let best=idxs[0];
  for(const i of idxs){ if(Math.abs(i-mid)<Math.abs(best-mid)) best=i; }
  return [t.slice(0,best).trim(), t.slice(best+1).trim()];
}
// ==================== PARSER ====================
function parseInput(text){
  const data={date:'',sections:{}};
  let cur=null;
  for(const raw of text.split('\n')){
    const t=raw.trim();
    if(!t) continue;
    if(t.startsWith('日付:') || t.startsWith('日付：')){ data.date=t.replace(/^日付[：:]\s*/,'').trim(); continue; }
    if(/^\[.+\]$/.test(t)){ cur=t.slice(1,-1); if(!data.sections[cur]) data.sections[cur]=[]; continue; }
    // ランキングの銘柄名は、貼付のときに略していない文（前から保存してある文・手で直した文）でもＨＤ／ＦＧ／Ｇにそろえる（「レゾナック・HD」→「レゾナックＨＤ」。2026-12-07）
    if(cur!==null) data.sections[cur].push(/^(上昇率|下落率|寄与度|売買代金)$/.test(cur) && t.includes('|') ? t.replace(/^[^|]*/, n=>autoAbbrevName(n)) : t);
  }
  return data;
}
// 「+1,234.5」「-0.24%」「5,946億円」→ 数
function vidNum(v){ const n=parseFloat(String(v==null?'':v).replace(/[,，\s円%％倍]/g,'').replace(/[−▲]/g,'-').replace(/＋/g,'+')); return isFinite(n)?n:null; }
function vidOku(v){ const t=String(v||'').replace(/[,，\s]/g,''); const m=t.match(/(?:([\d.]+)兆)?(?:([\d.]+)億)?/); if(!m||(!m[1]&&!m[2])) return vidNum(t); return (m[1]?parseFloat(m[1])*10000:0)+(m[2]?parseFloat(m[2]):0); }
function vidSplitDash(lines){ const i=lines.findIndex(l=>/^-{3,}$/.test(l.trim())); return i<0 ? [lines, []] : [lines.slice(0,i), lines.slice(i+1)]; }
function vidCells(l){ return l.split('|').map(x=>x.trim()); }
// 取っておいた推移から、対象日までの months か月分を切り出す
function vidSliceHist(hist, months, date){
  const d=new Date(date+'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth()-Number(months||3));
  const since=d.toISOString().slice(0,10);
  const cut=a=>(a||[]).filter(x=>x.date>=since && x.date<=date);
  return { nikkei:cut(hist&&hist.nikkei), topix:cut(hist&&hist.topix) };
}
// ニュースのカードを、台本のニュースの部分で話す順に並べる（話していないものは後ろ。元の順を保つ）
// 見出し（無ければ説明）を4文字ずつずらして台本の中を探し、いちばん早く出てくる位置で決める
// （見出しは「米オープンＡＩの年換算売上高を巡る報道」のように空白が無いことが多く、区切った最初の語では見つからなかった）
function vidOrderNews(news, text){
  const norm=x=>String(x||'').normalize('NFKC').replace(/[\s、。・,，.:：「」『』（）()]/g,'');
  const t=norm(text);
  if(!t || !news || news.length<2) return news;
  const firstHit=src=>{
    const w=norm(src); let best=Infinity;
    for(let i=0;i+4<=w.length;i++){ const k=t.indexOf(w.slice(i,i+4)); if(k>=0 && k<best) best=k; }
    return best;
  };
  const pos=n=>{ const a=firstHit(n.title); return a<Infinity ? a : firstHit(n.body); };
  return news.map((n,i)=>({n,i,p:pos(n)})).sort((a,b)=>a.p-b.p || a.i-b.i).map(x=>x.n);
}
// 画面に出す文（冒頭の一言・まとめ）。まとめ画像のプロンプトと同じく「特長がわかる・全部は書かない・注目点だけ」
const VID_SCREEN_PROMPT = `以下の資料と台本をもとに、この日の東証マーケットを振り返る動画の画面に出す文を作ってください。
・headline：動画の最初に大きく出す文。この日のマーケット全体の特徴が一文でわかるように、20文字以内でまとめてください。どの日にも書けるような言葉は付けないでください。具体的な数字（「1732.85円高」「2.3%」など、指数や株価の値幅・騰落率・値段）は書かないでください（2026-12-17 すみぽん）。
・feature：最後の「まとめ」に出す、この日のマーケットの特長がわかる1文。40文字以内。
・points：まとめに出す注目点を3つ。title は何が起きたかがわかる見出しで15文字以内、body は40文字以内。title は個別銘柄の上げ下げそのものではなく、相場を動かした出来事やテーマを書き、数字は body に書いてください。全ての情報を書かず、注目点だけを選んでください。
・stocks：その注目点に関わる銘柄を、資料のランキング（寄与度・上昇率・下落率・売買代金）から0〜3件。code は証券コード、show は寄与度の数字を出すなら "contrib"、前日比を出すなら "pct"。
・closing：まとめの図の最後に出す、この日の相場の流れをひと言で表す1文。30文字以内。
・数字と銘柄名は資料と台本のとおりに書いてください。
・次の形の JSON だけを出力してください。
{"headline":"","feature":"","points":[{"title":"","body":"","stocks":[{"code":"","show":"pct"}]}],"closing":""}`;
const VID_HIST_MONTHS = 6;   // 株探から取るのはこの長さ（期間の選択の最長）。期間を変えるときは取り直さず切り出す

// ===== ここから 2026-12-03（2回目）に index.html から移したもの：①台本・②サムネ/X・③スライド文章・ChatGPT完了・ニュース画像 =====
// 移したものは中身を変えていない。画面の DOM を読んでいたものは、読む値を引数で受け取る形にした（ssg〜 の名前。画面は同じ名前の auto〜 から呼ぶ）。
function ssgContribToText(rows, lookup){ return rows.map(r=>`${r.code} ${r.name||lookup(r.code)||''} 寄与度${r.contrib} 株価${r.price}`).join('\n'); }
function ssgSrcMapOf(sources){ const m={}; (sources||[]).forEach(s=>{ m[s.key]=s; }); return m; }
// 取得データを resources 配列にまとめる（画面の autoBuildResources）。ctx = { meigaraTable, fcReport, lookup }
// opts.forExtract=true → URL取得データのみ（銘柄名一覧表・ニュース除く）／opts.raw=true → 構造化ではなく生テキスト
function ssgBuildResources(sources, opts, ctx){
  opts = opts || {}; ctx = ctx || {};
  const res=[];
  const byKey=ssgSrcMapOf(sources);
  const add=(label,text)=>{ if(text && String(text).trim()) res.push({label, text:String(text)}); };
  const get=(k, fn)=>{ const s=byKey[k]; if(!s) return ''; return opts.raw ? (s.text||'') : (s.rows&&s.rows.length ? fn(s.rows) : (s.text||'')); };
  const contrib=rows=>ssgContribToText(rows, ctx.lookup||(()=>null));
  add('指数（野村）', get('nomura_index', autoIndexToText));
  if(!opts.raw && !opts.noVolume){ const nv=byKey.nomura_index&&byKey.nomura_index.volumes; if(nv&&nv.length) add('各市場の出来高・時価総額（野村）', nv.map(v=>`${v.market}｜出来高${v.volume}｜時価総額${v.mcap}`).join('\n')); }
  add('日経平均寄与度 上位（株探）', get('kabutan_contrib_desc', contrib));
  add('日経平均寄与度 下位（株探）', get('kabutan_contrib_asc', contrib));
  add('業種別騰落 上位（株探）', get('kabutan_sector_desc', autoSectorToText));
  add('業種別騰落 下位（株探）', get('kabutan_sector_asc', autoSectorToText));
  add('株価上昇率ランキング（日経）', get('nikkei_rise', r=>autoRowsToText(r)));
  add('株価下落率ランキング（日経）', get('nikkei_drop', r=>autoRowsToText(r)));
  add('売買代金ランキング（日経）', get('nikkei_value', r=>autoRowsToText(r,true)));
  if(!opts.forExtract){
    if(ctx.meigaraTable)  add('銘柄名一覧表（正式名称・これに従って表記統一すること）', ctx.meigaraTable);
    const news=ctx.fcReport||'';
    add('急騰・急落銘柄の材料／当日ニュース（ChatGPT作成レポート）', news);
  }
  return res;
}
// ⑦ 台本のプロンプト（full＝全自動版）
function ssgScriptPrompt(vars, full){
  const base=apReplaceVariables(AP_COPY_TEXTS.script, vars);
  if(!full) return base;   // 自動版は今までどおり
  return base.replace(AUTO_SCRIPT_FREE_ORDER, '・【構成】の順番どおりに話してください。\n').replace('【ルールの原則】', AUTO_SCRIPT_VIDEO_RULES + '【ルールの原則】') + AUTO_SCRIPT_PARTS_NOTE;
}
// ④ スライド文章のプロンプト（todayStr＝「2026/12/03」の形）
function ssgSlidePrompt(todayStr){ return `本日の日付は ${todayStr} です。出力の「日付:」と[表紙]の日付は必ずこの日付にしてください。\n\n` + AP_COPY_TEXTS.presen1; }
// 【X投稿文】の決まりの中（出力の形より前）に入れる
function ssgSnsPrompt(full){ return full ? AUTO_SNS_PROMPT.replace('煽り・断定は避ける。', '煽り・断定は避ける。' + AUTO_SNS_FULL_NOTE) : AUTO_SNS_PROMPT; }
function ssgManualRestPrompt(full, todayStr){
  return `以下の【作業1】【作業2】を順に行い、2つの結果を続けて出力してください。
・それぞれの作業の指示は、その作業の中だけに当てはめてください。
・各結果の前に、次の区切りの行を1行だけ書いてください。区切りの行は書き換えないでください。
${AUTO_MANUAL_REST_MARKS.join('\n')}

【作業1】サムネ/X
${ssgSnsPrompt(full)}
・サムネ案とX投稿文の間の区切りの「===」は、そのまま書いてください。

【作業2】スライド文章
${ssgSlidePrompt(todayStr)}`;
}
// ChatGPTで手動 の作成のプロンプト（出力形式の指定は付けない。✅ CK の「指示」にもこれを使う）。res(opts)＝資料を作る関数
function ssgManualBase(k, full, vars, todayStr, res){
  if(k==='script') return autoFmtPayload(ssgScriptPrompt(vars, full), res({noVolume: full}));
  if(k==='rest')   return autoFmtPayload(ssgManualRestPrompt(full, todayStr), res());
  throw new Error('不明な工程: '+k);
}
function ssgManualCkPrompt(base, report){
  return `以下のレポートは、以下の指示でAIが生成したものです。\nレポートのファクトチェックを行い、誤っている個所と指示に沿っていない箇所のみを指摘してください。\n指摘は件数が多くても構わないので、すべて指摘してください。\n指摘がある場合には、指摘箇所、指摘内容、修正後内容を記載してください。\nレイアウトや出力形式に関する指摘は不要です。\n\n--指示--\n${base}\n\n--レポート--\n\n${report}`;
}
// ②③ の ✅ CK に入れるレポート（いまの欄の中身）
function ssgManualRestReport(thumb, x, slide){ const M=AUTO_MANUAL_REST_MARKS; return `${M[0]}\n${thumb}\n===\n${x}\n${M[1]}\n${slide}`; }
// 台本の返答 → 欄（音声①・音声②）。中央付近の改行で2つに分ける（画面の 📥 貼付（①台本）と同じ）
function ssgScriptFromAnswer(text){ return autoSplitAtMiddleNewline(autoNoNumComma(autoStripBlankLines(text))); }
// 読み間違える数を漢数字にする（2026-12-23 すみぽん「60196円・6万196円が 61196 と読まれる」、2026-12-30「61,060円も」）
// 1万以上で、間に 0 が挟まる数（60196、6万196、61060。最後に続く 0 だけの 61600 は対象外）を漢数字にする（六万百九十六、六万千六十）。ほかの数字はそのまま。
// 送る直前に裏で直すのはやめた（2026-12-30 すみぽん「目に見えないと何が原因かわからない。台本の置き換えに」）。
// 東証版は「🔤 台本に当てる」（ssgReadingsApplyAll）、米国版は場面ごとの台本を作るとき（us-core.js の usReading）に置き換える。投稿文は ssgKanjiToNum で数字に戻す
function ssgKanjiNum(v){
  const D='〇一二三四五六七八九', U=['','万','億','兆'];
  const four=(n,top)=>[[1000,'千'],[100,'百'],[10,'十'],[1,'']].map(([k,u])=>{ const d=Math.floor(n/k)%10; return !d ? '' : (d===1 && u && !(u==='千' && top) ? '' : D[d])+u; }).join('');   // 万より上は「一千万」
  let out=''; for(let i=0;v>0;i++,v=Math.floor(v/10000)){ const g=v%10000; if(g) out=four(g,i>0)+U[i]+out; }
  return out||D[0];
}
function ssgNumToKanji(text, onHit){   // onHit(元の数, 漢数字)
  const h=x=>x.replace(/[０-９]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/[,，]/g,'');
  const N='[0-9０-９]', dec=f=>f ? '点'+[...h(f.slice(1))].map(c=>'〇一二三四五六七八九'[c]).join('') : '';
  // 前後が英数字・小数点などのもの（コードなど）と、後ろに 万・億・兆 が続くものは触らない。小数（60196.25）は小数の分も一緒に漢数字にする
  const re=new RegExp(`(?<![A-Za-z0-9０-９.．,，_\\-])(?:(${N}{1,4})億)?(?:(${N}{1,4})万(${N}{1,4})|(${N}{1,3}(?:[,，]${N}{3})+|${N}{5,12}))([.．]${N}+)?(?![0-9０-９A-Za-z万億兆_\\-]|[.．,，]${N})`,'g');
  return String(text||'').replace(re, (all,oku,man,low,plain,frac)=>{
    if(oku && plain) return all;
    const v=plain ? +h(plain) : +h(oku||'0')*1e8 + +h(man)*1e4 + +h(low);
    if(!ssgNumHasGap(v)) return all;
    const to=ssgKanjiNum(v)+dec(frac); if(onHit) onHit(all, to); return to;
  });
}
const ssgNumHasGap = v => v>=10000 && /[1-9]0+[1-9]/.test(String(v));
// ssgNumToKanji の逆（六万千六十 → 61060、一億二万三百 → 1億2万300）。ssgNumToKanji が作る形の数だけ戻す（「六万」「数十万」などは触らない）
function ssgKanjiToNum(text){
  const D='〇一二三四五六七八九', K={ 十:10, 百:100, 千:1000 }, U={ 万:1e4, 億:1e8, 兆:1e12 };
  return String(text||'').replace(/([一二三四五六七八九十百千万億兆]+)(点[〇一二三四五六七八九]+)?/g, (all,num,frac)=>{
    let v=0, g=0, d=0;
    for(const c of num){ if(U[c]){ v+=(g+d)*U[c]; g=d=0; } else if(K[c]){ g+=(d||1)*K[c]; d=0; } else d=D.indexOf(c); }
    v+=g+d;
    if(!ssgNumHasGap(v) || ssgKanjiNum(v)!==num) return all;
    const f=frac ? '.'+[...frac.slice(1)].map(c=>D.indexOf(c)).join('') : '';
    if(v<1e8) return v+f;
    const cho=Math.floor(v/1e12), oku=Math.floor(v/1e8)%1e4, man=Math.floor(v/1e4)%1e4, low=v%1e4;
    return (cho?cho+'兆':'')+(oku?oku+'億':'')+(man?man+'万':'')+(low||'')+f;
  });
}
// 前半＋後半（区切りの行は残す）
function ssgScriptJoin(a, b){ a=String(a||'').trim(); b=String(b||'').trim(); return b ? (a+'\n'+b) : a; }

// X投稿文の「ホールディングス」を省く（2026-11-21 すみぽん）。前の「・」や空白も一緒に消す。
// 省いたあとの社名が3文字以内なら「HD」を付ける（テス→テスHD、大塚→大塚HD）。東京海上のように4文字以上はそのまま。
// 社名の切れ目は東証の銘柄名の辞書で確かめる（「発表した大塚ホールディングス」を「発表した大塚」にしない）。辞書に無いものは、ハッシュタグの中だけ文字数で決める
const snsHdCache=new WeakMap();
function ssgShortHoldings(text, dict){
  const esc=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const short=b=>[...b].length<=3 ? b+'HD' : b;
  const key=dict||ssgShortHoldings;
  let snsHdRe=snsHdCache.get(key);
  if(!snsHdRe){
    const bases=new Set();
    Object.values(dict||{}).forEach(n=>{
      const m=String(n).match(/^(.+?)[・\s　]*ホールディングス$/); if(!m) return;
      bases.add(m[1]); bases.add(m[1].normalize('NFKC'));
    });
    const list=[...bases].filter(Boolean).sort((a,b)=>b.length-a.length).map(esc);
    snsHdRe=list.length ? new RegExp('('+list.join('|')+')[・\\s　]*ホールディングス','g') : /(?!)/g;
    snsHdCache.set(key, snsHdRe);
  }
  snsHdRe.lastIndex=0;
  return String(text||'')
    .replace(snsHdRe,(m,b)=>short(b))
    .replace(/#([^\s#　・]+)[・\s　]*ホールディングス/g,(m,b)=>'#'+short(b))
    .replace(/[・ 　]*ホールディングス/g,'');
}
// ハッシュタグの中の「・」は消す（2026-12-19 すみぽん「・は省く。スペースもダメなので消すだけで。ハッシュタグだけ」。#ヒューレット・パッカード → #ヒューレットパッカード）。
// ハッシュタグ以外の文は触らない。タグの中は空白で区切られているので、消すだけ（空白を入れない）
function ssgCleanHashtags(t){ return String(t||'').replace(/[#＃][^\s#＃　]+/g, m=>m.replace(/[・･]/g,'')); }
// 固定ハッシュタグを投稿文末尾に付加（重複は除外）。raw＝⚙設定の「固定ハッシュタグ」
function ssgAppendFixedHashtags(text, raw){
  raw=String(raw||'').trim();
  if(!raw) return text;
  const tags=raw.split(/[\s　]+/).filter(Boolean).map(t=>t.startsWith('#')?t:'#'+t);
  const existing=new Set((text.match(/#[^\s#　]+/g)||[]));
  const add=tags.filter(t=>!existing.has(t));
  if(!add.length) return text;
  return (text.replace(/\s+$/,'')+' '+add.join(' ')).trim();
}
// サムネ案・X投稿文の回答 → { thumb, x, q }（欄に入れる文。画面の autoApplySnsText と同じ）
// 投稿文の全角の英数字・＆・％と全角の空白を半角に（ＫＤＤＩ → KDDI、ＦＯＯＤ　＆　ＬＩＦＥ → FOOD & LIFE。2026-12-14 すみぽん）
function ssgHalfWidth(t){ return String(t||'').replace(/[Ａ-Ｚａ-ｚ０-９＆％]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/　/g, ' '); }
function ssgSnsFromAnswer(text, blocks, dict, fixedTags){
  let parts=text.split(/\n?===+\n?/);
  if(parts.length<2 && blocks && blocks.length>=2) parts=blocks.slice(0,3);
  const thumb=(parts[0]||'').replace(/^🎨\s*サムネ案\s*/,'').trim();
  const x=(parts[1]||'').replace(/^🕊️?\s*X投稿文\s*/,'').trim();
  const q=snsCloseQuestion(parts[2]);
  return { thumb:autoStripBlankLines(thumb || text), x:ssgCleanHashtags(ssgHalfWidth(ssgAppendFixedHashtags(ssgShortHoldings(snsJoinQuestion(autoStripBlankLines(x), q), dict), fixedTags))), q };
}
// 📋 ニュース画像（photoNews の {{textbox}} に ② のレポートを差し込む）
function ssgNewsImagePrompt(news){ return apReplaceVariables(AP_COPY_TEXTS.photoNews, { textbox: news||'' }); }

// テキストのモデルの並び（ov＝⚙設定の「テキストモデル」。空＝自動）
function ssgModelChain(cls, ov){
  ov=ov||'';
  const auto=cls==='high'
    ? ['gemini-3.8-flash','gemini-3.7-flash','gemini-3.6-flash','gemini-3.5-flash','gemini-3-flash-preview','gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-2.5-flash']
    : ['gemini-3.5-flash-lite','gemini-3.1-flash-lite','gemini-3.8-flash','gemini-3.7-flash','gemini-3.6-flash','gemini-3-flash-preview','gemini-2.5-flash-lite','gemini-2.5-flash'];
  if(ov && /^claude-/.test(String(ov))) return [ov].concat(auto);
  if(ov) return [ov];
  return auto;
}

// 冒頭の一言・まとめだけのモデル（2026-12-10 すみぽん「これだけモデルを変えられるように」）。
// screenOv＝⚙設定「一言・まとめのモデル」。選んであればそれを先に試し、だめなら今までの並び（軽い用）に戻る。空なら今までどおり（テキストモデルの設定に従う）
function ssgScreenModelChain(screenOv, ov){
  screenOv=String(screenOv||'');
  if(!screenOv) return ssgModelChain('low', ov);
  return [screenOv].concat(ssgModelChain('low', '').filter(m=>m!==screenOv));
}
// スライド文章（④）→ 動画のデータ（指数の推移と画面の文は別に足す）。tradeDate＝取引のあった日（YYYY-MM-DD）
function ssgVidDataFromSlide(text, hist, tradeDate){
  const p=parseInput(text||''); const S=p.sections||{};
  const date=tradeDate;
  const idx=(S['指数']||[]).map(vidCells).filter(c=>c.length>=4).map(c=>({ name:c[0], close:vidNum(c[1]), change:vidNum(c[2]), pct:vidNum(c[3]) })).filter(x=>x.close!=null);
  const points=(arr, close)=>{
    const pts=(arr||[]).filter(x=>x.date<=date).map(x=>({date:x.date, close:x.close}));
    if(close!=null){ if(pts.length && pts[pts.length-1].date===date) pts[pts.length-1].close=close; else pts.push({date, close}); }
    return pts;
  };
  const nk=idx.find(x=>/日経平均/.test(x.name)), tp=idx.find(x=>/TOPIX/i.test(x.name));
  const charts=[];
  if(nk) charts.push({ ...nk, change:nk.change||0, pct:nk.pct||0, points:points(hist&&hist.nikkei, nk.close) });
  if(tp) charts.push({ ...tp, change:tp.change||0, pct:tp.pct||0, points:points(hist&&hist.topix, tp.close) });
  const others=idx.filter(x=>x!==nk && x!==tp).map(x=>({ ...x, change:x.change||0, pct:x.pct||0 }));
  const [cp, cm]=vidSplitDash(S['寄与度']||[]);
  const contribRow=c=>({ name:c[0], code:c[1]||'', value:vidNum(c[2]) });
  const contrib={ plus:cp.map(vidCells).filter(c=>c.length>=3).map(contribRow).filter(x=>x.value!=null), minus:cm.map(vidCells).filter(c=>c.length>=3).map(contribRow).filter(x=>x.value!=null) };
  const [su, sd]=vidSplitDash(S['業種']||[]);
  const secRow=c=>({ name:c[0], pct:vidNum(c[1]), per:c[2]||null });
  const sectors={ up:su.map(vidCells).filter(c=>c.length>=2).map(secRow).filter(x=>x.pct!=null), down:sd.map(vidCells).filter(c=>c.length>=2).map(secRow).filter(x=>x.pct!=null) };
  const stockRow=c=>({ name:c[0], code:c[1]||'', price:vidNum(c[2]), change:vidNum(c[3]), pct:vidNum(c[4]), amount:c[5]!=null?vidOku(c[5]):null });
  const stocks=k=>(S[k]||[]).map(vidCells).filter(c=>c.length>=5).map(stockRow).filter(x=>x.price!=null && x.pct!=null).map(x=>({ ...x, change:x.change||0 }));
  const news=(S['ニュース']||[]).map(vidCells).filter(c=>c[0]).map(c=>({ title:c[0], body:c.slice(1).join('｜') }));
  return { date, headline:'', charts, others, contrib, sectors, rise:stocks('上昇率'), fall:stocks('下落率'), trading:stocks('売買代金'), news, news_image:null, summary:null, thumbnail:null };
}
function ssgStripHd(t){ return String(t||'').replace(/ホールディングス/g,'').replace(/(?<=[^\sA-Za-z0-9Ａ-Ｚａ-ｚ０-９・ぁ-ゖ])(?:HD|ＨＤ)(?![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])/g,''); }
// 台本（③、[区切り名] つき）→ 場面ごとの読み上げ。raw＝区切りの行を残した台本の全文
function ssgVidNarration(raw){
  const sec=autoScriptSections(raw);
  const j=(...ks)=>ks.map(k=>sec[k]||'').filter(Boolean).join('\n');
  const map={ cover:j('オープニング'), index:j('指数'), contrib:j('寄与度'), sectors:j('業種'), rise:j('値上がり率'), fall:j('値下がり率'), trading:j('売買代金'), news:j('ニュース'), summary:j('まとめ') };
  // 読み上げでは「ホールディングス」を言わない（「キオクシア」で通じる。画面の銘柄名は「キオクシアHD」のまま）
  // 台本に略した「HD」「ＨＤ」が来たときも外す（2026-12-03 すみぽん「台本に HD が残っていた」）。
  // 社名のすぐ後ろ（前が英数字・空白でない）で、後ろに英数字が続かないものだけ（HDD・Full HD などは残す）
  // src は元の台本の区切りの文。「動画のデータを作る」を押し直したとき、src が同じなら前の文と音声を引き継ぐ
  const out={}; for(const [k,v] of Object.entries(map)) if(v) out[k]={ text:ssgStripHd(v), seconds:null, src:v };
  return out;
}
// 🎬 動画のデータを作る（画面の vidBuild の、株探から推移を取ったあとの部分）
// a = { text:スライド文章, months, date:スライド文章の日付（YYYY-MM-DD）, histFull, raw:台本の全文（区切りつき）, prev:前に作った動画のデータ, builtAt }
function ssgVidBuild(a){
  const { text, months, date, histFull, raw } = a;
  // 動画の日付は「取引のあった日」。スライド文章の日付は作った日（土日なら取引のない日）になるので、株探の日足でその日以前の最後の取引日にする
  const lastTrade=(histFull.nikkei||[]).map(x=>x.date).filter(d=>d<=date).pop() || date;
  const data=ssgVidDataFromSlide(text, vidSliceHist(histFull, months, lastTrade), lastTrade);
  let narration=ssgVidNarration(raw);
  if(narration.news) data.news=vidOrderNews(data.news, narration.news.text);
  const prev=a.prev||{};
  // 一言・まとめは「一言・まとめを AI で作る」で作る。ここでは前に作ったもの（同じ日のもの）を残すだけ
  if(prev.data && (prev.data.date===data.date || prev.data.date===date)){ data.headline=prev.data.headline||''; data.summary=prev.data.summary||null; }
  // 一言が無いとき（AI の前・AI が空で返したとき）は台本の1文目を使わず、指数の上げ下げから仮の一言を作る（2026-12-10 すみぽん「台本の1文目もやめて」）
  if(!data.headline) data.headline=ssgHeadlineFallback(data);
  // 台本に区切りが無いときは、前に入れた場面ごとの台本を消さない
  const noScript=!Object.keys(narration).length;
  if(noScript && prev.settings && prev.settings.narration) narration=prev.settings.narration;
  // 台本が前と同じ場面は、読み上げの長さを引き継ぐ（消すと場面が元の秒数に戻り、読み上げが途中で切れる）
  const prevNar=(prev.settings&&prev.settings.narration)||{};
  // 台本のその区切りが前と同じなら、前の文（手で直した文も）と音声の長さをそのまま使う（音声が外れないように）
  for(const [id,v] of Object.entries(narration)){
    const p0=prevNar[id]; if(!p0) continue;
    const same = p0.src!=null ? String(p0.src).trim()===String(v.src).trim() : [v.src, v.text].some(t=>String(p0.text||'').trim()===String(t||'').trim());
    // 前の文が「HD を外す前の自動の文」のまま（手で直していない）なら、HD を外した文にする（2026-12-03）。文が変わるので音声の長さは引き継がない
    const oldAuto = String(v.src||'').replace(/ホールディングス/g,'').trim();
    if(same && String(p0.text||'').trim()===oldAuto && oldAuto!==String(v.text||'').trim()) continue;
    if(same) narration[id]={ text:p0.text, seconds:p0.seconds??null, src:v.src };
  }
  const settings=Object.assign({}, prev.settings||{}, { narration });
  return { saved:{ months, data, settings, hist:{ nikkei:histFull.nikkei, topix:histFull.topix }, builtAt:a.builtAt||new Date().toISOString() }, noScript };
}
// 仮の一言：東証版は日経平均の上げ下げ（例「日経平均 上昇」。数字は書かない）、米国版は S&P500 の騰落率（例「S&P500 0.8%高」）。指数が無ければ ''
function ssgHeadlineFallback(data){
  const ch=(data&&data.charts)||[];
  if(data&&data.market==='us'){
    const c=ch.find(x=>/S&P/.test(x.name))||ch[0]; if(!c || c.pct==null) return '';
    const p=Math.abs(Number(c.pct)); return p<0.005 ? `${c.name} 横ばい` : `${c.name} ${p.toFixed(1)}%${c.pct>0?'高':'安'}`;
  }
  // 東証版は数字を書かない（2026-12-17 すみぽん「具体的な数字書くな」）。上げ下げだけ
  const c=ch.find(x=>/日経平均/.test(x.name)); if(!c || c.change==null) return '';
  const v=Math.round(Math.abs(Number(c.change))); return v===0 ? '日経平均 横ばい' : `日経平均 ${c.change>0?'上昇':'下落'}`;
}
// 冒頭の一言・まとめの AI の返答 → { headline, summary }
function ssgParseScreenText(text){
  const m=String(text||'').match(/\{[\s\S]*\}/); if(!m) throw new Error('画面の文の形が読めませんでした');
  let o; try{ o=JSON.parse(m[0].replace(/,\s*([}\]])/g,'$1')); }catch(e){ throw new Error('AI の答えを JSON の形で読めませんでした（'+e.message+'）'); }
  const stocks=a=>(Array.isArray(a)?a:[]).slice(0,3).map(x=>({ code:String(x&&x.code||'').trim(), show:(x&&x.show)==='contrib'?'contrib':'pct' })).filter(x=>x.code);
  return { headline:String(o.headline||'').trim(), summary:{ feature:String(o.feature||'').trim(), closing:String(o.closing||'').trim()||null, points:(Array.isArray(o.points)?o.points:[]).slice(0,3).map(x=>({ title:String(x.title||'').trim(), body:String(x.body||'').trim(), stocks:stocks(x.stocks) })).filter(x=>x.title) } };
}

// ===== 台本の読み替え（2026-12-03 すみぽん「台本の同じ単語を置き換える枠」）=====
// 読み上げで読み間違えそうな銘柄名などを、台本の中でまとめて置き換える（例：Sansan → サンサン）。
// rules は1行に1つ「元 → 読み」（→ の代わりに =、⇒、タブでもよい）。# で始まる行は無視。
// 読みの前後に空白を入れたいときは「」か "" で囲む（例：SUMCO → 「 サムコ 」）。囲みの中はそのまま使う。
// 読み替えの表を足し合わせる（同じ「元」は newText のほう）。dot の登録と、画面で dot の保存を読み込むときに使う
function ssgMergeReadings(oldText, newText){
  const keyOf=line=>{ const p=ssgParseReadings(line).rules[0]; return p ? p.from.toLowerCase() : null; };
  const newLines=String(newText||'').replace(/\r\n/g,'\n').split('\n').filter(l=>keyOf(l));
  const newKeys=new Set(newLines.map(keyOf));
  const kept=String(oldText||'').replace(/\r\n/g,'\n').split('\n').filter(l=>l.trim() && !newKeys.has(keyOf(l)));
  return kept.concat(newLines).join('\n');
}
function ssgParseReadings(rules){
  const out=[], bad=[];
  for(const line of String(rules||'').replace(/\r\n/g,'\n').split('\n')){
    const t=line.trim(); if(!t || t.startsWith('#')) continue;
    const m=t.match(/^(.+?)\s*(?:→|⇒|->|=|＝|\t)\s*(.+)$/);
    if(!m || !m[1].trim() || !m[2].trim()) { bad.push(t); continue; }
    let to=m[2].trim();
    const q=to.match(/^「(.*)」$/) || to.match(/^"(.*)"$/);
    if(q) to=q[1];
    if(!to.trim()) { bad.push(t); continue; }
    out.push({ from:m[1].trim(), to });
  }
  out.sort((a,b)=>b.from.length-a.from.length);   // 長いものから置き換える
  return { rules:out, bad };
}
// 台本に読み替えを当てる。区切りの行（[オープニング] など）は変えない。英字だけの「元」は大文字・小文字を区別せず、前後が英数字のときは置き換えない
function ssgApplyReadings(script, rules){
  const { rules:list, bad } = typeof rules==='string' ? ssgParseReadings(rules) : { rules:rules||[], bad:[] };
  const esc=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const counts=list.map(()=>0);
  const lines=String(script||'').split('\n').map(line=>{
    if(AUTO_SCRIPT_TAG_RE.test(line)) return line;
    // 置き換えた所は印にしておき、あとの規則で置き換え直さない
    const marks=[];
    list.forEach((r,i)=>{
      const ascii=/^[\x20-\x7e]+$/.test(r.from);
      const re=ascii ? new RegExp('(?<![A-Za-z0-9])'+esc(r.from)+'(?![A-Za-z0-9])','gi') : new RegExp(esc(r.from),'g');
      line=line.replace(re, ()=>{ counts[i]++; marks.push(r.to); return '\u0000'+(marks.length-1)+'\u0000'; });
    });
    return line.replace(/\u0000(\d+)\u0000/g, (_,n)=>marks[+n]);
  });
  return { text:lines.join('\n'), changes:list.map((r,i)=>({ from:r.from, to:r.to, count:counts[i] })), bad };
}

// 台本（音声①・②）と、動画の場面ごとの台本（video.settings.narration の text・src）に、読み替えの表と、読み間違える数の漢数字（ssgNumToKanji）を当てる。
// 数字は表に書かなくても当たる。changes の数は音声①・②で数える（数字のものは num:true）
function ssgReadingsApplyAll(o){
  const nums=new Map();
  const one=(t, count)=>{ const r=ssgApplyReadings(t, o.rules); r.text=ssgNumToKanji(r.text, count ? (from,to)=>{ const c=nums.get(from)||{ from, to, count:0, num:true }; c.count++; nums.set(from, c); } : null); return r; };
  const ra=one(o.a, true), rb=one(o.b, true);
  const changes=ra.changes.map((c,i)=>Object.assign({}, c, { count:c.count+rb.changes[i].count })).concat([...nums.values()]);
  let video=null;
  if(o.video && o.video.settings && o.video.settings.narration){
    video=JSON.parse(JSON.stringify(o.video));
    for(const n of Object.values(video.settings.narration)){
      if(n && typeof n.text==='string') n.text=one(n.text).text;
      if(n && typeof n.src==='string') n.src=one(n.src).text;
    }
  }
  return { a:ra.text, b:rb.text, video, changes, bad:ra.bad };
}
// 読み替えの表を、サーバーの表と合わせる（2026-12-30。表はアカウントごとに1つ、日付と関係なくサーバーに置く）。
// base＝前に合わせたときの表（無ければ null）。base から、この端末で足した・直した・消した行と、サーバー側（別の端末）で足した・直した・消した行の両方を入れる。
// 同じ行を両方で直したときはこの端末のほう（base が無い＝初めて合わせる端末では、サーバーのほう）。並びはこの端末の順
function ssgReadingsSync(base, local, server){
  const map=t=>{ const m=new Map(); for(const l of String(t||'').replace(/\r\n/g,'\n').split('\n')){ const line=l.trim(); if(!line) continue; const p=ssgParseReadings(line).rules[0]; let k=p ? p.from.toLowerCase() : '\n'+line; while(m.has(k)) k+='\n'; m.set(k, line); } return m; };
  const B=map(base), L=map(local), S=map(server), out=[];
  for(const [k,line] of L){
    const mine = base==null ? !S.has(k) : B.get(k)!==line;   // この端末で足した・直した行
    if(mine) out.push(line); else if(S.has(k)) out.push(S.get(k));
  }
  for(const [k,line] of S) if(!L.has(k) && !B.has(k)) out.push(line);
  const text=out.join('\n'), same=m=>[...m.values()].join('\n')===text;
  return { text, localSame:same(L), serverSame:[...S.values()].sort().join('\n')===out.slice().sort().join('\n'), count:ssgParseReadings(text).rules.length };
}

const api = { AP_HOLIDAYS, AP_COMMON, AP_COPY_TEXTS, AP_CODEBLOCK_NOTE, AP_CODEBLOCK_NOTE_SNS, AP_CODEBLOCK_IDS, AP_VERIFY_PROMPT, AP_FIX_PROMPT, AP_INTRO,
  apIsBusinessDay, apMostRecentBizDay, apPrevBizDayOf, apFormatDate, apReplaceVariables, ssgIso, ssgWorkDay, ssgBizDayOf, ssgEffDayOf,
  AUTO_CLOSE_HM, AUTO_OPEN_HM, autoJst, autoDataDay, AUTO_CODE_RE, ssgConvertNames, ssgMeigaraTable, ssgSrcMap, ssgGenAnalysisRank, ssgGenNameRank,
  ssgPromptVars, ssgDatesOf, ssgReasonPrompt, ssgCkPrompt,
  autoAbbrevName, autoApplyRankAbbrev, autoYenToOku, autoRowsToText, autoIndexToText, autoSectorToText, autoFmtPayload,
  AUTO_SCRIPT_TAGS, AUTO_SCRIPT_VIDEO_RULES, AUTO_SCRIPT_PARTS_NOTE, AUTO_SCRIPT_FREE_ORDER, AUTO_SCRIPT_TAG_RE, autoStripScriptTags, autoScriptSections,
  AUTO_SNS_PROMPT, AUTO_SNS_FULL_NOTE, AUTO_MANUAL_REST_MARKS, snsCloseQuestion, snsJoinQuestion, autoManualSplitRest, autoStripCodeFence,
  autoStripBlankLines, autoNoNumComma, autoSplitAtMiddleNewline, parseInput, vidNum, vidOku, vidSplitDash, vidCells, vidSliceHist, vidOrderNews,
  VID_SCREEN_PROMPT, VID_HIST_MONTHS, ssgHeadlineFallback, ssgScreenModelChain,
  ssgContribToText, ssgBuildResources, ssgScriptPrompt, ssgSlidePrompt, ssgSnsPrompt, ssgManualRestPrompt, ssgManualBase, ssgManualCkPrompt,
  ssgManualRestReport, ssgScriptFromAnswer, ssgScriptJoin, ssgShortHoldings, ssgAppendFixedHashtags, ssgCleanHashtags, ssgHalfWidth, ssgSnsFromAnswer, ssgNewsImagePrompt,
  ssgKanjiNum, ssgNumToKanji, ssgKanjiToNum, ssgReadingsSync, ssgModelChain, ssgVidDataFromSlide, ssgVidNarration, ssgStripHd, ssgVidBuild, ssgParseScreenText, ssgParseReadings, ssgMergeReadings, ssgApplyReadings, ssgReadingsApplyAll };
if (typeof module === 'object' && module && module.exports) module.exports = api;
else Object.assign(root, api);
})(typeof globalThis !== 'undefined' ? globalThis : this);
