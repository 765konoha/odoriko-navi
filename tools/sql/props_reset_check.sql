-- 【1】消える件数の確認(読むだけ。何も変えない)
select '小道具' as 表, count(*) as 件数 from prop_items
union all select '受け渡し予定(済み・取り消し含む)', count(*) from prop_transfers
union all select '履歴', count(*) from prop_history
union all select '一緒に持つ人', count(*) from prop_item_co_holders
union all select 'イベントへの割り当て', count(*) from prop_event_assignments
union all select 'スプレッドシートの申請', count(*) from prop_sheet_requests
union all select 'スプレッドシートの反映記録', count(*) from prop_sheet_sync_runs
union all select '（残す）イベント', count(*) from prop_events;
