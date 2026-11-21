# movie-editer-premiere

movie-editer で書き出したカットと字幕から、Premiere Pro のプロジェクトを自動で作る拡張パネル。

## 主な機能

- studio（movie-editer-studio）の「書き出し」で、トピックごとの Premiere のプロジェクト（.prproj）ができる
- プロジェクトには、カットしたシーケンス（映像は元動画、音声は処理済みの声）と字幕トラック（サブタイトル）が入る
- 版ごとに別のファイル（`<動画名>_topic_XX_rNNNN.prproj`）にするので、Premiere で仕上げたプロジェクトは上書きしない
- 同じ版のプロジェクトが既にあれば、作り直さずに開く
- パネルに、serve との接続の状態と、作ったプロジェクトの記録を出す
- studio の「ショートを作る」では、縦型レイアウト・BGM・効果音・画像のシーケンスに、字幕と画面の文字（見出し・名前など）を
  テンプレート（.mogrt）から Premiere の中で編集できるテキスト（グラフィック）として入れる

## 使い方

1. Premiere Pro と movie-editer の serve（studio が起動するもの）を同じ Mac で動かす
2. studio でカットと字幕を直し、「書き出し」を押す
3. Premiere にプロジェクトが開き、`output/<動画名>/topic_XX/` に .prproj が保存される

Premiere が開いていないときは依頼が待ちになり、Premiere を起動すると作られます。

### ショートの字幕・画面の文字のテンプレート（最初に一度だけ）

> いまは使っていません。Premiere 27.0 で、Premiere で書き出した .mogrt をスクリプト（importMGT）で置くと Premiere ごと落ちたため、
> テンプレートは読み込まず、字幕は字幕トラック（サブタイトル）にしています（`host.jsx` の `ME_USE_MOGRT`）。

字幕と画面の文字は、自分で作ったテンプレート（モーショングラフィックステンプレート、.mogrt）を置き、文字だけを書き換えて入れます。
フォント・大きさ・色・縁取り・位置はテンプレートのとおりになります。

1. Premiere でテキストを作り（横書き文字ツール）、見た目と位置を整える
2. タイムラインのそのクリップを右クリック ▸ 「モーショングラフィックステンプレートとして書き出し」で、
   保存先を「ローカルドライブ」、場所を movie-editer の出力フォルダ直下の `_premiere/`（例：`output/_premiere/`）にして書き出す
3. 名前は次のとおり（`layout.texts` の name。style.md の yaml）

| ファイル | 中身 |
| --- | --- |
| `caption.mogrt` | 字幕（画面下の1行。文字は字幕ごとに書き換える） |
| `heading.mogrt`（`heading1.mogrt` でも可） | 上部タイトルの1行目（文字はトピックの見出しに書き換える） |
| `heading2.mogrt`・`name.mogrt`・`tagline.mogrt` | 毎回同じ文字（文字が同じなら書き換えないので、一部の色を変えた見た目もそのまま残る） |

- 文字を書き換えると、テンプレートで一部だけ変えた色（見出しの [強調] など）は、1文字目の見た目にそろいます
- テンプレートが無いものは、字幕なら字幕トラック（サブタイトル）にし、画面の文字は入れません。テンプレートの文字を書き換えられなかったときも、字幕は字幕トラックにします（パネルの記録と studio に出ます）

## 仕組み

- movie-editer の export が XML（`<動画名>_topic_XX_studio.xml`）と字幕（`studio.srt`）を書き、依頼 `topic_XX/premiere.json` を出す
- パネルは 3 秒ごとに serve の `GET /api/premiere/jobs` を見て、依頼があれば ExtendScript（`extension/host/host.jsx`）で
  新しいプロジェクト → XML の読み込み →（ショートなら）テンプレートから字幕・画面の文字 → 字幕の読み込みと字幕トラック → 保存 を行い、結果を `POST /api/premiere/jobs/<動画名>/<ID>` に書き戻す
- .prproj は Adobe の非公開の形式なので、ファイルを直接は書かず、Premiere 自身に作らせている
- UXP（Premiere の新しい拡張の仕組み）には字幕トラックを作る API がまだ無いため、CEP と ExtendScript を使っている

## 導入（Mac）

1. このリポジトリを clone する（movie-editer の隣など）
2. `./scripts/install-mac.sh` を実行する（拡張を `~/Library/Application Support/Adobe/CEP/extensions/movie-editer` にコピーし、署名していない拡張を読めるようにする）
3. Premiere Pro を起動し直し、ウィンドウ ▸ エクステンション ▸ movie-editer でパネルを開く

`git pull` で新しくしたら、もう一度 `install-mac.sh` を実行して Premiere を起動し直します。
Windows は `scripts/install-windows.ps1` で入りますが、serve が Mac にあると XML・字幕のパスが開けないので、いまは Mac だけで使います。

## 技術スタック

- Adobe CEP（HTML・JavaScript のパネル。Node.js の http で serve に繋ぐ）
- ExtendScript（Premiere Pro の操作）
- Node.js の test runner（Premiere に依存しない部分のテスト）

## 開発

### 必要な環境

- Node.js 22 以上（検査とテストだけ。パネル自体は Premiere の中で動く）

### コマンド

```bash
npm ci
npm run lint   # JS・ExtendScript の構文と manifest の検査
npm test       # 依頼の扱い（extension/lib/jobs.js）のテスト
npm run build  # lint と同じ検査
```

## ディレクトリ構成

```text
extension/
  CSXS/manifest.xml   # CEP の拡張の定義（Premiere Pro 22 以上）
  index.html          # パネルの画面
  panel.js            # serve に依頼を取りに行き、host.jsx を呼ぶ
  lib/jobs.js         # 依頼の扱い（Premiere に依存しない部分）
  host/host.jsx       # ExtendScript：プロジェクトを作る
scripts/
  install-mac.sh      # Mac に入れる
  install-windows.ps1 # Windows に入れる
  check.mjs           # 構文と manifest の検査
tests/                # node --test のテスト
```

## デプロイ

配布はしていません。clone して `scripts/install-mac.sh` で Premiere に入れます。

## 開発ルール

[`AGENTS.md`](./AGENTS.md)（正本）

## ライセンス

MIT
