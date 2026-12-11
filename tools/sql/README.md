# 運用・確認用の SQL

migration(`supabase/migrations/`)とは別に、運用や確認で使った SQL を置く。
本番で使うものは Supabase の SQL Editor に貼って流す。

## 運用(本番の SQL Editor で使う)

| ファイル | すること | 変更 |
|---|---|---|
| `props_origin.sql` | 小道具を「シートから登録」「以前からある(シートと一致)」「以前からある(シートに無い)」に仕分ける | 読むだけ |
| `props_archive_old.sql` | 「以前からある(シートに無い)」をまとめてアーカイブ。受け渡し待ちは履歴付きで取り消す。最後に「戻すときの時刻」が出る | あり(戻せる) |
| `props_archive_undo.sql` | 上のアーカイブを戻す(時刻を貼る) | あり |
| `props_reset_check.sql` | 小道具の情報を消す前の件数確認 | 読むだけ |
| `props_reset.sql` | アプリの小道具の情報をすべて消す(イベント・踊り子は残す)。2026-12-10 に本番で使用 | **元に戻せない** |

## ローカルの Postgres で migration を試す

```bash
service postgresql start
su postgres -c "createdb navitest"
P='su postgres -c "psql -q -d navitest -v ON_ERROR_STOP=1"'
eval "$P" < tools/sql/local-test/supabase_stub.sql
# 0022 は pg_cron を使うので、ローカルでは飛ばす
for f in $(ls supabase/migrations/*.sql | grep -v 0022_rehearsal_eve_cron); do eval "$P" < $f > /dev/null || echo "FAIL $f"; done
# 申請と承認の確認
su postgres -c "psql -q -d navitest" < tools/sql/local-test/prop_sheet_requests_test.sql
```

- `psql -f` だと postgres ユーザーがファイルを読めないことがあるので、標準入力で渡す。
- 新しい migration は2回流して、2回目もエラーにならない(何度流してもよい)ことを確かめる。
