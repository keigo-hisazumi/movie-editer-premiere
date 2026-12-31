# movie-editer-premiere

movie-editer で書き出したカットと字幕から、Premiere Pro のプロジェクトを自動で作る拡張パネル。

## 主な機能

- studio（movie-editer-studio）の「書き出し」で、トピックごとの Premiere のプロジェクト（.prproj）ができる
- プロジェクトには、カットしたシーケンス（映像は元動画、音声は処理済みの声）と字幕トラック（サブタイトル）が入る
- 版ごとに別のファイル（`<動画名>_topic_XX_rNNNN.prproj`）にするので、Premiere で仕上げたプロジェクトは上書きしない
- 同じ版のプロジェクトが既にあれば、作り直さずに開く
- ショートを新しい版で作り直すときは、前の版のショートのプロジェクトと Premiere がその横に作ったもの（自動保存・プレビューなど）を serve が消す。前の版のプロジェクトを Premiere で開いたままなら、パネルが保存せずに閉じる（閉じないと、保存・自動保存でまたファイルができるため）
- 字幕のスタイル（大森字幕など）は Premiere に当てる API が無いので、serve が .prproj に直接書き込む。依頼に `close_after: true` があれば、パネルは作ったプロジェクトを保存して閉じ、`closed: true` 付きで done を返す。serve がスタイルを書き込んだ後、パネルがプロジェクトを開き直す（開いたままだと、書き込んだものを Premiere の保存が上書きするため）
- 依頼の結果と一緒に Premiere の版（例：27.0）を serve に送る。serve は .prproj の形を確かめた版かを見て、確かめていない版なら字幕のスタイル・見出しの仕上がりを確認するよう知らせる
- パネルに、serve との接続の状態と、作ったプロジェクトの記録を出す
- studio の「ショートを作る」では、縦型レイアウト・BGM・効果音・画像のシーケンスに、字幕を字幕トラック（Premiere で編集できる）として、
  画面の文字（見出し・名前など）を自分で一度作った型のシーケンス（`overlay.prproj`）として重ねる

## 使い方

1. Premiere Pro と movie-editer の本体（serve。`shorts setup service` で常駐させたもの）を同じ Mac で動かす
2. studio でカットと字幕を直し、「書き出し」を押す
3. Premiere にプロジェクトが開き、`output/<動画名>/topic_XX/` に .prproj が保存される

Premiere が開いていないときは依頼が待ちになり、Premiere を起動すると作られます。

### ショートの画面の文字の型（最初に一度だけ）

見出し・名前・キャッチコピーなどの画面の文字は、自分で一度作った型のプロジェクトのシーケンスを、ショートのいちばん上のトラックに重ねて入れます。
文字は Premiere のグラフィック（テキスト）のままなので、ショートのプロジェクトでも直せます（重ねたシーケンスをダブルクリックして開く）。

1. Premiere で新しいプロジェクトを作る
2. 1080x1920・30fps のシーケンスを作る（長さはショートより長く。例：3 分の黒いカラーマット、または空のまま 3 分の所までテキストを伸ばす）
3. 横書き文字ツールで、上部タイトルの1行目（仮の文字）・2行目・下の名前・キャッチコピーを作り、フォント・大きさ・色・縁取り・位置を整える。
   どのテキストもシーケンスの頭から終わりまで伸ばす
4. 上下の黒帯（見出しと名前の下地）も、長方形のグラフィック（塗りは黒）で作り、テキストの下のトラックに頭から終わりまで置く。
   中央（顔の所）は空けておく（下のトラックの顔の映像が見えるように）。
   ショートの XML は Crop（「切り抜き（レガシー）」）を使わないので、顔の映像・画像のうち帯にはみ出した分は、この黒帯で隠れる
5. 映像トラックだけにする（音声のクリップは置かない）
6. movie-editer の出力フォルダ直下の `_premiere/overlay.prproj`（例：`output/_premiere/overlay.prproj`）に保存する
   （場所は movie-editer の `config.local.yaml` の `premiere.templates` で変えられる）

- 型のプロジェクトのシーケンスは1つだけにする（ショートのプロジェクトには、読み込んだ最初のシーケンスを重ねる）
- 型のシーケンスはショートより長く作っておく（重ねた後、ショートの終わりで切る。短いときはそのままなので、終わりまで届かない）
- 見出しの1行目はトピックごとに違うので、ショートのプロジェクトで直す（直す文字はパネルの記録と studio に出る）。
  スクリプトで文字を書き換えないのは、Premiere 27 でスクリプトからテンプレート（.mogrt）の文字を書き換えると Premiere ごと落ちたため
- 型が無いときは、画面の文字を入れずに作る（パネルの記録に出る）

## 仕組み

- movie-editer の export が XML（`<動画名>_topic_XX_studio.xml`）と字幕（`studio.srt`）を書き、依頼 `topic_XX/premiere.json` を出す
- パネルは 3 秒ごとに serve の `GET /api/premiere/jobs` を見て、依頼があれば ExtendScript（`extension/host/host.jsx`）で
  新しいプロジェクト → XML の読み込み → 字幕の読み込みと字幕トラック →（ショートなら）画面の文字の型を重ねる → 保存 を行い、結果を `POST /api/premiere/jobs/<動画名>/<ID>` に書き戻す
- .prproj は Adobe の非公開の形式なので、ファイルを直接は書かず、Premiere 自身に作らせている
- UXP（Premiere の新しい拡張の仕組み）には字幕トラックを作る API がまだ無いため、CEP と ExtendScript を使っている

## 導入（Mac）

ふつうは [ME Hub](https://github.com/keigo-hisazumi/movie-editer-hub) で入れます（clone は要りません）。

1. ME Hub の「準備」の「Premiere の拡張パネル」で「入れる」を押す（Releases の「最新版」の `movie-editer-premiere-panel.zip` を
   `~/Library/Application Support/Adobe/CEP/extensions/movie-editer` に入れ、署名していない拡張を読めるようにする）
2. Premiere Pro を起動し直し、ウィンドウ ▸ エクステンション ▸ movie-editer でパネルを開く

新しい版が出ると、ME Hub の「準備」に「更新する」が出ます。入れたら Premiere を起動し直します。

### Releases に置くもの

main にマージするたびに、`.github/workflows/release.yml` が `extension/` の中身を zip にして、Releases の「最新版」（タグ `latest`）に
`movie-editer-premiere-panel.zip` と `panel.json`（版・SHA-256・コミット）を置き直します。
版は `extension/CSXS/manifest.xml` の `ExtensionBundleVersion` なので、パネルを変えたら上げます（上げないと ME Hub は更新を出しません）。

### 手で入れるとき（開発用）

1. このリポジトリを clone する
2. `./scripts/install-mac.sh` を実行する（拡張をコピーし、署名していない拡張を読めるようにする）
3. Premiere Pro を起動し直す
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
