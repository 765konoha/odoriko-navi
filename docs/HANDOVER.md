# 作業の引き継ぎメモ(2026-12-11)

作業に使っていたアカウントを移すため(Claude は担当者個人の新しいアカウント、
Google・スプレッドシート・GitHub は 765konoha)、
2026年10〜12月に行った作業と、今の状態・残っている作業をまとめる。
新しいアカウントで作業を続けるときは、まずこのメモと [PROPS_SHEET_SYNC.md](PROPS_SHEET_SYNC.md) を読む。

> このリポジトリは公開されている。合言葉(PROPS_SYNC_TOKEN)・個人のメールアドレス・
> スプレッドシートの URL はここに書かない(担当者が別に保管する)。

## 1. 作業の進め方

- 変更は `claude/…` のブランチで行い、PR を作る。**マージは依頼を受けてから**(squash マージ)。
  main へ push すると GitHub Actions が GitHub Pages へ自動で公開する。
- 公開前に確かめること:
  - `npm test`(vitest)・`npm run build`
  - Edge Function を変えたら `npm run build:function` と型チェック
  - DB を変えたら、ローカルの Postgres で migration を流して試す([tools/sql/README.md](../tools/sql/README.md))
  - 画面を変えたら、mock モード(`npm run dev:mock`)を Playwright で開いて操作・スクリーンショット
- **Supabase の SQL と Edge Function は担当者が手で適用する**。
  - SQL: SQL Editor に `supabase/migrations/00xx_….sql` を貼って流す(どれも何度流してもよい作り)
  - Edge Function: `npm run build:function` で作った `dist/functions/<名前>.ts` を貼ってデプロイ
  - Apps Script: `tools/apps-script/odoriko-navi-props.gs` の `ENDPOINT` と `PUBLISHABLE_KEY` を
    プロジェクトの値にして貼る(どちらもアプリに含まれている公開の値)
  - 依頼するときは、適用する順番(SQL → Edge Function → Apps Script)を必ず書く
- 報告は日本語で、適用が必要なものと順番をはっきり書く。

## 2. 守ること(古い端末・既存の利用者を壊さないため)

- 全面的なリファクタリング、状態管理ライブラリの導入、ルーティングの変更、Service Worker 構成の刷新はしない。
- `vite.config.ts` の base `/odoriko-navi/` を変えない。HashRouter を BrowserRouter に変えない。
  既存の URL `/f/:festivalSlug` と旧 URL のリダイレクトを変えない。
- manifest の name・short_name・icons を変えない。
- localStorage のキーを変えない・名前を変えない。`localStorage.clear()` を使わない。
  既読・確認済み・利用者の選択を消さない。Supabase のセッションを保存しているキーを消さない。
- API エラーの内部の詳細・トークン・Supabase の設定値を一般の利用者に見せない。
  console にトークン・パスワード・push の endpoint・個人情報を出さない。
- 既存の policy をいきなり消さない。push_subscriptions を truncate しない・既存の購読を消さない。
  VAPID key を変えない。Service Worker の scope・base path・通知 URL の形を変えない。
- 古い版のアプリが動かなくなる migration を作らない。新しい必須の列を default なしで足さない。
- 本番のスプレッドシートを書き換えるのは、担当者から依頼があったときだけ。

## 3. 2026年10〜12月の変更(PR)

| PR | 内容 | 適用が必要だったもの |
|---|---|---|
| #53 | 出欠の取り込みで、同じシリアルの回答が複数行あっても保存できる | Edge Function `sync-rehearsal-attendance` |
| #54 | 踊り子マスタの管理画面(打ち間違いのシリアルを統合・削除) | 0026 |
| #55 | 踊り子マスタでシリアルと名前を編集 | 0027 |
| #56 | 役職「歌い手・煽り」を「歌い手」「煽り」に分ける | 0028 |
| #57 | 荷物グループを、グループ数を指定してまとめて追加 | ― |
| #58 | リハの出欠集計を「リハ集計に含める」役職(踊り子一般・リーダー)だけで数える | 0029 |
| #59 | 同じ時刻の「集合」と「演舞」は、集合を先に表示 | ― |
| #60 | 小道具担当のスプレッドシートから、保有者・状態と当日の受け渡し予定を反映 | 0030・Edge Function `props-sheet-sync`(Verify JWT オフ)・Apps Script |
| #61 | 年が変わっても使える、読む範囲の「最新」、エラーを名前ごとにまとめる | Edge Function・Apps Script |
| #62 | PC は図形ボタンを置かずメニューから | Apps Script |
| #63 | 表示をもう一段わかりやすく(お祭りの名前で見出し、矢印の読み方など) | Edge Function・Apps Script |
| #64 | スプレッドシートからは「申請」、管理画面(小道具管理 →「申請」)で小道具ごとに承認して反映 | 0031・Edge Function・Apps Script |
| #65 | 踊り子マスタに「＋ 踊り子を追加」 | ― |
| #66 | 「現在の保管者」が不明(#N/A など)の行は登録しない/踊り子マスタのニックネーム/名前対応表の名前をアプリに出す | 0032・Edge Function |
| #67 | 当日の持ち帰りは、お祭りの列に名前がある小道具だけ | Edge Function(2026-12-10c) |

それぞれの理由・確認したことは各 PR の説明にある。

## 4. 本番の今の状態(2026-12-11 時点で分かっていること)

- **Supabase の migration**: 0032 まで適用済み(担当者の報告による)。
- **Edge Function `props-sheet-sync`**: #67 の版(2026-12-10c)に差し替え済みのはず。
  版はレスポンスの `version` に出る。確かめるときは担当者に Supabase の画面で見てもらう。
- **小道具のデータ**: 2026-12-10 に、アプリに入っていた小道具の情報を一度すべて消し
  ([tools/sql/props_reset.sql](../tools/sql/props_reset.sql))、スプレッドシートから申請・承認し直した。
  12-11 の確認では ① は「反映が必要なものはありません」。
- **スプレッドシート(765konoha のドライブ。テスト用として作業してきたもの)**:
  - 「2026」シートの最上段3行が操作欄(①今の持ち主・状態/②お祭り当日の持ち帰り/結果)。
    レイアウトは [PROPS_SHEET_SYNC.md](PROPS_SHEET_SYNC.md) の「操作欄」の表。
  - 「名前対応表」「使い方」シートあり。共有はアカウントを指定した共有だけ。
- **本番として使うスプレッドシート(別ファイル)**: まだ連携の設定をしていない(下の「残っている作業」)。

## 5. 残っている作業

- [ ] **本番として使うスプレッドシートに連携を入れる**
  - Google スプレッドシート形式であること(.xlsx のままだと編集できない)
  - 操作欄3行・「状態」列(色分け)・「名前対応表」「使い方」シートを、テスト用と同じ形で作る
  - 拡張機能 → Apps Script にスクリプトを貼る →(管理者用)初期設定(合言葉は今の値を入れる。
    空欄で新しく作ったときは Supabase の `PROPS_SYNC_TOKEN` も変える)
  - 作業する Google アカウント(765konoha)に編集権限があること
- [ ] **スマホ用の仕組み(チェックボックスのトリガー)を 765konoha で作り直す**
  - トリガーは「初期設定」を実行した人のアカウントで動く。前のアカウントで作ったものは、
    そのアカウントが使えなくなると止まる。765konoha で「(管理者用)初期設定」を実行する
  - 前のアカウントのトリガーは、Apps Script →「トリガー」から消しておく(残っても二重には動かない)
- [ ] **ブランチ `claude/props-sheet-ui-plain`(未マージ)**: メニューの項目名を新しい見出しにそろえる
  (「① 今の持ち主・状態を確認・申請」など)。マージしたら Apps Script を貼り直す。急ぎではない
- [ ] **スプレッドシート側のデータ**: 赤襷「予備」が2行(どちらも保管者あり)なので番号を分ける。
  名簿にいない人は、踊り子マスタの「＋ 踊り子を追加」か名前対応表で解決する
- [ ] **前のアカウントで共有していたもの**: スプレッドシートの共有から外す。
  新しい Claude アカウントの Google 接続は 765konoha でつなぐ(Claude のログインと接続の
  アカウントは別にできる。スプレッドシートは 765konoha のものなので共有の設定が要らない)。
  新しいセッションで読み込まれる

## 6. 運用で使った SQL

[tools/sql/](../tools/sql/) に置いた。どれも SQL Editor で使う。

| ファイル | 使いどころ |
|---|---|
| `props_origin.sql` | 小道具を「シートから登録」「以前からある」に仕分ける(読むだけ) |
| `props_archive_old.sql` / `props_archive_undo.sql` | シートに無い古い小道具をまとめてアーカイブ/元に戻す |
| `props_reset_check.sql` / `props_reset.sql` | アプリの小道具情報をすべて消す前の件数確認/すべて消す(元に戻せない) |
| `local-test/` | ローカルの Postgres で migration を試すための準備と、申請・承認の確認 |
