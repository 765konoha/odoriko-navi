# odoriko-navi(踊り子ナビ)

よさこいの踊り子向け PWA。運営管理画面・小道具管理・小道具担当のスプレッドシート連携を含む。
これまでの経緯・今の状態・残っている作業は [docs/HANDOVER.md](docs/HANDOVER.md)、
スプレッドシート連携の設計は [docs/PROPS_SHEET_SYNC.md](docs/PROPS_SHEET_SYNC.md)。

## 進め方

- やりとり・報告・コミットメッセージ・PR の説明は日本語。
- `claude/…` のブランチで作業し PR を作る。**マージは依頼を受けてから**(squash)。main への push で本番に公開される。
- 公開前に `npm test`・`npm run build` を通す。Edge Function を変えたら `npm run build:function`。
  DB を変えたら、ローカルの Postgres で migration を2回流して試す(`tools/sql/README.md`)。
- Supabase の SQL・Edge Function・Apps Script は担当者が手で適用する。適用するもの・順番(SQL → Edge Function → Apps Script)・
  貼るファイルを報告に書く。
- このリポジトリは公開。合言葉・個人のメールアドレス・スプレッドシートの URL をコミットしない。

## 守ること

`docs/HANDOVER.md` の「守ること」に従う。特に:
- base `/odoriko-navi/`、HashRouter、URL `/f/:festivalSlug`、manifest、localStorage のキー、Service Worker・通知の形を変えない。
- 古い版のアプリが動かなくなる migration を作らない(新しい列は null 可か default 付き)。
- 一般の利用者にエラーの内部の詳細を見せない。console に個人情報・トークンを出さない。
