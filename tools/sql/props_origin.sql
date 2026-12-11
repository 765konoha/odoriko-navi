-- 小道具を「今回シートから登録」「以前からある」に仕分ける(読むだけ。何も変えない)
-- 「今回」= スプレッドシートから初めて反映した時刻(の5分前)以降に登録されたもの
with first_sheet as (
  select least(
    (select min(created_at) from prop_history where note like 'スプレッドシートから反映%'),
    (select min(created_at) from prop_sheet_sync_runs)
  ) - interval '5 minutes' as at
),
touched as (
  select distinct prop_item_id from prop_history where note like 'スプレッドシートから反映%'
)
select
  case
    when i.created_at >= (select at from first_sheet) then '1 今回シートから登録'
    when i.id in (select prop_item_id from touched) then '2 以前からある（シートと一致して更新済み）'
    else '3 以前からある（シートに無い）'
  end as 由来,
  i.category   as 種類,
  i.identifier as 番号,
  coalesce(p.nickname, i.current_holder_serial, '') as 持っている人,
  case when i.is_archived then 'アーカイブ済み' else '' end as アーカイブ,
  to_char(i.created_at at time zone 'Asia/Tokyo', 'MM/DD HH24:MI') as 登録日時
from prop_items i
left join lateral (
  select nickname from festival_participants fp
   where fp.serial = i.current_holder_serial and fp.nickname <> ''
   limit 1
) p on true
order by 由来, 種類, 番号;
