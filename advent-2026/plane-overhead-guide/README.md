# Day 11（12/11 金）頭上の飛行機ガイド

- **アプリ名（フォルダ名）**：`plane-overhead-guide`
- **ジャンル**：空
- **完成形**：スマホ向けWebアプリ（PWA）
- **組み合わせるデータ**：OpenSky × OurAirports × 行き先の天気
- **AI・技術の見どころ**：位置からの特定＋解説

## 作るもの

スマホで開くと、今頭上を飛んでいる飛行機の機種、出発地、行き先、到着地の天気を教える

## 使い道

空を見上げたときの「あれはどこ行き？」に答える

## 確かめ方（評価）

空港の近くで、表示した便と実際に見えた飛行機が一致した割合を数える

評価のスクリプトと結果は `eval/` に置く。

## 1日で作る工夫・注意

OpenSkyは2026年3月からOAuth2の認証が必要。方位センサーは使わず、「半径10km以内で一番低く飛んでいる飛行機」から並べる。APIキーはサーバー側に置く

## 使い方

デモ：（公開後に記入）

### 画面（スマホ向け）

1. 「今いる場所で探す」で位置を使う（または「空港の近くで試す」：羽田・伊丹・成田・福岡）。位置は約100m 単位に丸めて送り、保存しない
2. **空のレーダー**：北が上、外の円が半径10km。点が大きいほど低い（見えやすい）。三角は進む向き。いちばん低い1機は金色
3. **カード**（低い順）：便名（例：全日本空輸 69便）・登録記号、出発地 → 行き先、機種、「北西の空・見上げる角度」・高さ・距離・速さ・上昇／降下、行き先の空港の天気（METAR）
4. 「AI に解説してもらう」：押したときだけ、計算した事実をもとに AI が一言で（全体で1日10回・1人3回。数字は照合）
5. 30秒ごとに10回まで自動で更新（OpenSky の1日の上限を使いすぎないように）。ホーム画面に置ける（PWA）
6. 右上で英語。URL：`?at=haneda`（空港の近くから始める）

### API

| | 内容 |
| --- | --- |
| `GET /api/overhead?lat=35.55&lon=139.84` | 半径10km の中を飛んでいる飛行機を低い順に。機種・経路・行き先の天気つき |
| `POST /api/explain` | `{"icao24": "86222e", "lat": 34.76, "lon": 135.47, "lang": "ja"}`。飛行機の情報はサーバーで取り直してから AI が解説 |

### 手元で動かす

```sh
cd advent-2026/plane-overhead-guide
pnpm data   # 機体・機種・空港・航空会社の表を作る（OpenSky の機体データ約108MB を data/ に取る）
pnpm dev    # http://localhost:5211（--host つきなので、同じ Wi-Fi のスマホからも開ける）
pnpm eval   # 評価（4つの空港の近くで5分おきに6回。約30分）
```

## 必要な環境変数

- `OPENSKY_CLIENT_ID`・`OPENSKY_CLIENT_SECRET`：OpenSky の API クライアント（opensky-network.org の Account → API Client で作る）
- `ANTHROPIC_API_KEY`：AI の解説（`CLAUDE_MODEL` でモデルを切り替えられる）
- Upstash Redis（公開デモでは必須）：位置（10秒）・経路（1日）・天気（10分）・解説（10分）の保存と、回数の上限

## 実装チェックリスト

- [ ] データの取得方法と利用条件（ライセンス・クレジット表記・非商用の有無）を確認し、下の「データと出典」に書いた
- [ ] 大きなデータは事前に取得して `data/`（Git管理外）に置いた。取得スクリプトは `scripts/` に置いた
- [ ] 実装の計画をこのファイルの「実装メモ」に書いた
- [ ] 動くものができた（`src/`）
- [ ] 確かめ方のスクリプトを動かし、結果を `eval/RESULTS.md` に書いた
- [ ] 画面またはREADMEに出典を表示した
- [ ] スマホなど実機での動作確認をした（必要な場合）
- [ ] デプロイした
- [ ] 記事の下書き `ARTICLE.md` を書いた

## データと出典

| データ | URL | ライセンス・条件 | 取得 |
| --- | --- | --- | --- |
| 飛行機の位置（状態ベクトル） | OpenSky Network REST API（https://openskynetwork.github.io/opensky-api/rest.html） | 非商用。**利用条件のページ（/about/terms-of-use）は 403 で読めなかったので、公開前にブラウザで確かめる** | 開いたとき（同じ場所は10秒保存） |
| 機種・登録記号 | OpenSky の機体データベース `aircraft-database-complete-2025-08.csv`（https://opensky-network.org/datasets/metadata/）。旅客機・ターボプロップ・ヘリと日本の機体の約14.7万機を `lib/aircraft.tsv.gz`（約0.9MB）に | OpenSky（上と同じ） | 2026-11-29 |
| 機種の名前 | OpenSky の `doc8643AircraftTypes.csv`（ICAO Doc 8643） | OpenSky（上と同じ） | 2026-11-29 |
| 便の経路 | Virtual Radar Server standing-data（https://github.com/vradarserver/standing-data） | CC0 | 必要なときに航空会社ごとに取得（1日保存） |
| 空港 | OurAirports（https://davidmegginson.github.io/ourairports-data/airports.csv） | パブリックドメイン（Unlicense） | 2026-11-29 |
| 空港・航空会社の日本語の名前 | Wikidata（P239：空港の ICAO コード、P230：航空会社の ICAO コード） | CC0 | 2026-11-29 |
| 行き先の天気 | NOAA Aviation Weather Center の METAR（https://aviationweather.gov/data/api/） | 米国政府の作成物（著作権なし）。1分に100回まで | 10分保存 |
| 答え合わせ（評価だけ） | adsb.lol（https://api.adsb.lol/） | ODbL | 評価のとき |

クレジット表記：画面の下に出典をまとめて出す（`lib/sources.ts`）。

## 実装メモ

### 計画（2026-11-29）

**データ（下調べの結果）**

| 知りたいこと | 取り方 | 利用条件 |
| --- | --- | --- |
| 頭上の飛行機の位置・高さ・便名 | OpenSky `GET /api/states/all?lamin..lomax&extended=1`（OAuth2 の client credentials。トークンは30分）。半径10km の四角なら1回1クレジット、1日4,000クレジット | 非商用（利用条件のページは 403 で読めず。公開前に確かめる） |
| どこから来てどこへ行くか | **便名 → 経路**：Virtual Radar Server の standing-data（GitHub、航空会社ごとの CSV。例 `ANA21,…,RJTT-RJOO`） | **CC0** |
| 機種 | **機体の番号（icao24）→ 機種**：OpenSky の機体データベース（`aircraft-database-complete-2025-08.csv`、108MB）。VRS の機体データは日本の機体（86xxxx）がほとんど入っていない | OpenSky（条件は上と同じ） |
| 空港の名前と位置 | OurAirports `airports.csv` | パブリックドメイン（Unlicense） |
| 行き先の天気 | NOAA Aviation Weather の METAR（`/api/data/metar?ids=RJOO&format=json`）。空港で実際に観測した天気 | 米国政府（著作権なし）。1分に100回まで |

- OpenSky の REST API には、経路（出発地・行き先）と機種を返すところがない（`/flights` は前日以前だけ）。そこで経路と機種は別のデータから引く
- adsbdb（便名 → 経路）は手軽だが、経路データに「許可なく公開・複製してはいけない」と書かれているので使わない

**流れ（案）**

1. スマホで開くと位置（Geolocation）を聞く。サーバー（`api/overhead`）が OpenSky に半径10km の四角で聞き、円の中の飛行機を「低い順」に並べる（方位センサーは使わない）
2. 1機ずつ：便名から経路（VRS）、機体の番号から機種（OpenSky の機体データ）、行き先の空港の METAR を引く。距離・高さ・向き・速さはコードで計算
3. AI：いちばん低い飛行機について、「あれは羽田から伊丹へ向かう全日空21便、ボーイング787。伊丹はいま晴れ、12℃」のような一言を、計算した事実だけで書く（数字は照合）
4. PWA：ホーム画面に置けるように manifest と service worker

### 決めたこと（2026-11-29、利用者と相談）

- 位置は OpenSky（仕様どおり）。API クライアントのキーを作って `.env` に入れる
- 評価は自動で：①OpenSky と別の受信網（adsb.lol）で、同じ時刻に頭上の機体が一致するか、②経路のデータ（VRS）が実際の飛び方（位置と向き）と合うか、を羽田・成田・伊丹の近くで数える（人が空港に行って数えるかわりに）
- AI の解説は、飛行機を押したときだけ。回数は全体で1日10回・IP ごとに3回（いつもの上限）

