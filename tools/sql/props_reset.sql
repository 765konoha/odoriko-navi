-- 【2】アプリの小道具情報をすべて消す(元に戻せない)
-- 消すもの: 小道具、受け渡し予定、履歴、一緒に持つ人、イベントへの割り当て、
--           スプレッドシートの申請と反映記録
-- 残すもの: イベント(小道具タブの「イベント」)、踊り子・名簿
-- 途中で失敗したら何も消えない(1つのまとまりとして実行する)
do $$
declare
  v_items integer;
begin
  delete from prop_sheet_requests;
  delete from prop_sheet_sync_runs;
  -- 受け渡し予定・履歴・一緒に持つ人・割り当ては、小道具と一緒に消える
  delete from prop_items;
  get diagnostics v_items = row_count;
  raise notice '小道具を % 件消しました。', v_items;
end $$;
