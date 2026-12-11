-- 申請と承認(0031)の確認。ローカルの Postgres で、全 migration を流した後に流す(本番では流さない)
-- 確かめること: 置き換え / anon は承認できない / 一部だけ承認 / 二重承認はエラー /
--               0 件はエラー / ②で取り消しを外すと予定が残る / 却下 / authenticated は表へ直接書けない
\set ON_ERROR_STOP 1
insert into participants (serial) values ('100'),('200'),('300') on conflict do nothing;
-- 既存の小道具: 鈴1(100), 鈴2(100)
select prop_sheet_apply_holders('[{"category":"鈴","identifier":"1","holders":["100"]},{"category":"鈴","identifier":"2","holders":["100"]}]'::jsonb, 'setup');
-- 鈴2 に 12/26 のスプシ由来の予定(→300)を作っておく
select prop_sheet_apply_handovers('2026-12-26', '燦忘年会 12/26',
  jsonb_build_array(jsonb_build_object('item_id', (select id from prop_items where identifier='2'), 'receivers', '["300"]'::jsonb)), '{}');

set role service_role;
-- ① の申請を2回(1回目は置き換えられる)
select prop_sheet_submit_request('holders','old','[]','{}','[]','[]','old');
select prop_sheet_submit_request('holders','ふくこい 11/15 まで（BT列）',
  jsonb_build_array(
    jsonb_build_object('kind','new','line','鈴 3: 200','payload', jsonb_build_object('category','鈴','identifier','3','holders', '["200"]'::jsonb)),
    jsonb_build_object('kind','change','line','鈴 1: 100 → 300','payload', jsonb_build_object('item_id',(select id from prop_items where identifier='1'),'category','鈴','identifier','1','holders','["300"]'::jsonb))
  ), '{}', '["エラーの例"]', '[]', 'summary') as r \gset
reset role;
select action, target, status from prop_sheet_requests order by created_at;

-- anon は呼べない
set role anon;
\set ON_ERROR_STOP 0
select prop_sheet_decide_request((select id from prop_sheet_requests where status='pending'), true, null);
reset role;
\set ON_ERROR_STOP 1

-- 運営: 2行目(鈴1の変更)だけ承認
set role authenticated;
set request.jwt.sub = '00000000-0000-0000-0000-000000000001';
select prop_sheet_decide_request((select id from prop_sheet_requests where status='pending'), true, array[1]);
\set ON_ERROR_STOP 0
-- 2回目はエラー
select prop_sheet_decide_request((select id from prop_sheet_requests where target like 'ふくこい%'), true, null);
\set ON_ERROR_STOP 1
reset role;
select identifier, current_holder_serial from prop_items order by identifier;
select status, result from prop_sheet_requests where target like 'ふくこい%';
select action, applied_count, error_count, left(summary, 30) from prop_sheet_sync_runs order by created_at desc limit 1;

-- ② の申請: 鈴1 を 200 が持ち帰り / 鈴2 の予定の取り消し
set role service_role;
select prop_sheet_submit_request('handovers','燦忘年会 12/26',
  jsonb_build_array(
    jsonb_build_object('kind','handover','line','鈴 1: 300 → 200','payload', jsonb_build_object('item_id',(select id from prop_items where identifier='1'),'receivers','["200"]'::jsonb)),
    jsonb_build_object('kind','cancel','line','取り消し: 鈴 2','item_id',(select id from prop_items where identifier='2'))
  ), jsonb_build_object('date','2026-12-26','label','燦忘年会 12/26','keep','[]'::jsonb,'silent','[]'::jsonb), '[]','[]','s2');
reset role;
set role authenticated;
set request.jwt.sub = '00000000-0000-0000-0000-000000000001';
\set ON_ERROR_STOP 0
-- 0件はエラー
select prop_sheet_decide_request((select id from prop_sheet_requests where status='pending'), true, array[]::int[]);
\set ON_ERROR_STOP 1
-- 取り消しは外して、持ち帰りだけ承認
select prop_sheet_decide_request((select id from prop_sheet_requests where status='pending'), true, array[0]);
reset role;
select i.identifier, t.to_serial, t.status, t.sheet_date from prop_transfers t join prop_items i on i.id=t.prop_item_id order by i.identifier, t.created_at;

-- 却下
set role service_role;
select prop_sheet_submit_request('holders','x', '[{"kind":"new","line":"鈴 9","payload":{"category":"鈴","identifier":"9"}}]','{}','[]','[]','s');
reset role;
set role authenticated;
set request.jwt.sub = '00000000-0000-0000-0000-000000000001';
select prop_sheet_decide_request((select id from prop_sheet_requests where status='pending'), false, null);
-- authenticated は表を直接書けない
\set ON_ERROR_STOP 0
insert into prop_sheet_requests (action) values ('holders');
\set ON_ERROR_STOP 1
select count(*) as visible from prop_sheet_requests;
reset role;
select target, status from prop_sheet_requests order by created_at;
