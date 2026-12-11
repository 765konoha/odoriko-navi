-- 「3 以前からある（シートに無い）」の小道具を、まとめてアーカイブする
-- * 受け渡し待ちの予定は、履歴を残して取り消してからアーカイブする
-- * スプレッドシートからまだ一度も反映していなければ、何もしない(全部が対象になってしまうため)
-- * 最後に出る「戻すときの時刻」を控えておくと、元に戻せる
do $$
declare
  v_first     timestamptz;
  v_now       timestamptz := now();
  v_items     uuid[];
  v_t         record;
  v_cancelled integer := 0;
begin
  select least(
    (select min(created_at) from prop_history where note like 'スプレッドシートから反映%'),
    (select min(created_at) from prop_sheet_sync_runs)
  ) - interval '5 minutes' into v_first;
  if v_first is null then
    raise exception 'まだスプレッドシートから反映されていません。先に①を申請・承認してください。';
  end if;

  select coalesce(array_agg(i.id), '{}') into v_items
    from prop_items i
   where not i.is_archived
     and i.created_at < v_first
     and not exists (
       select 1 from prop_history h
        where h.prop_item_id = i.id and h.note like 'スプレッドシートから反映%');

  for v_t in
    select id from prop_transfers
     where prop_item_id = any (v_items) and status = 'pending'
  loop
    perform prop_sheet_cancel_transfer(v_t.id, '利用終了(一括アーカイブ)のため取り消し');
    v_cancelled := v_cancelled + 1;
  end loop;

  update prop_items
     set is_archived = true, updated_at = v_now
   where id = any (v_items);

  raise notice 'アーカイブ: % 件 / 取り消した受け渡し予定: % 件', cardinality(v_items), v_cancelled;
  raise notice '戻すときの時刻: %', v_now;
end $$;
