-- =========================================================
-- 小道具スプレッドシート連携: 申請と承認
--
-- スプレッドシートから「申請」を受け取り、運営が管理画面で小道具ごとに選んで
-- 承認したときに反映する(0030 の反映関数をそのまま使う)。
--
--   prop_sheet_requests            申請(1回の「申請する」で1件)
--   prop_sheet_submit_request()    受付口(Edge Function)が申請を作る。service_role だけ
--   prop_sheet_decide_request()    管理画面が承認・却下する。authenticated
--
-- 同じ種類の承認待ちの申請が後から来たら、古い方は「置き換え済み」にする
-- (②は同じお祭りの日のものだけ)。古いシートの内容で上書きしないため。
--
-- 表と関数を足すだけなので、流しても既存のデータは変わらない(何度流してもよい)。
-- 受付口を差し替えるまでは、今までどおりシートから直接反映される。
-- =========================================================

create table if not exists prop_sheet_requests (
  id           uuid primary key default gen_random_uuid(),
  action       text not null check (action in ('holders', 'handovers')),
  -- 見出し(「ふくこい 11/15 のリレーまで（BW列）」「燦忘年会 12/26」)
  target       text,
  status       text not null default 'pending'
                 check (status in ('pending', 'approved', 'rejected', 'superseded')),
  -- 選べる行: [{ kind: new|change|handover|cancel, line: 表示, payload?: 反映関数に渡すもの, item_id? }]
  items        jsonb not null default '[]'::jsonb,
  -- ②: { date, label, keep: [uuid], silent: [payload] }  ①: {}
  meta         jsonb not null default '{}'::jsonb,
  -- 申請に入らなかったもの(承認する人に見せる)
  errors       jsonb not null default '[]'::jsonb,
  notices      jsonb not null default '[]'::jsonb,
  summary      text,
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid,
  result       jsonb
);
create index if not exists idx_prop_sheet_requests_status
  on prop_sheet_requests (status, created_at desc);

alter table prop_sheet_requests enable row level security;
drop policy if exists "admin read prop_sheet_requests" on prop_sheet_requests;
create policy "admin read prop_sheet_requests"
  on prop_sheet_requests for select to authenticated using (true);

-- 2026-10-30 以降は新しい表に権限が自動で付かない(0025)。書き込みは関数だけ
grant select on prop_sheet_requests to authenticated;
grant select, insert, update, delete on prop_sheet_requests to service_role;

-- =========================================================
-- 申請を作る(受付口から)
-- =========================================================
create or replace function prop_sheet_submit_request(
  p_action  text,
  p_target  text,
  p_items   jsonb,
  p_meta    jsonb,
  p_errors  jsonb,
  p_notices jsonb,
  p_summary text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id         uuid;
  v_superseded integer;
begin
  if p_action not in ('holders', 'handovers') then
    raise exception 'action が不正です。';
  end if;

  update prop_sheet_requests
     set status = 'superseded', decided_at = now()
   where status = 'pending'
     and action = p_action
     and (p_action = 'holders' or meta->>'date' = p_meta->>'date');
  get diagnostics v_superseded = row_count;

  insert into prop_sheet_requests (action, target, items, meta, errors, notices, summary)
    values (p_action, p_target,
            coalesce(p_items, '[]'::jsonb), coalesce(p_meta, '{}'::jsonb),
            coalesce(p_errors, '[]'::jsonb), coalesce(p_notices, '[]'::jsonb),
            p_summary)
    returning id into v_id;

  return jsonb_build_object('id', v_id, 'superseded', v_superseded);
end $$;

revoke all on function prop_sheet_submit_request(text, text, jsonb, jsonb, jsonb, jsonb, text)
  from public, anon, authenticated;
grant execute on function prop_sheet_submit_request(text, text, jsonb, jsonb, jsonb, jsonb, text)
  to service_role;

-- =========================================================
-- 承認・却下(管理画面から)
-- p_selected: 反映する行の番号(items の 0 始まり)。null なら全部
--
-- ②で外した行は「この小道具には触らない」(今ある予定も残す)として扱う。
-- =========================================================
create or replace function prop_sheet_decide_request(
  p_id       uuid,
  p_approve  boolean,
  p_selected integer[] default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_req      prop_sheet_requests;
  v_entry    jsonb;
  v_index    integer;
  v_pick     boolean;
  v_items    jsonb := '[]'::jsonb;
  v_keep     uuid[] := '{}';
  v_count    integer := 0;
  v_total    integer;
  v_result   jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then
    raise exception '権限がありません。';
  end if;

  select * into v_req from prop_sheet_requests where id = p_id for update;
  if not found then
    raise exception '申請が見つかりません。画面を読み込み直してください。';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'この申請はすでに処理されています。画面を読み込み直してください。';
  end if;

  if not p_approve then
    update prop_sheet_requests
       set status = 'rejected', decided_at = now(), decided_by = auth.uid()
     where id = p_id;
    return jsonb_build_object('status', 'rejected');
  end if;

  v_total := jsonb_array_length(v_req.items);
  for v_entry, v_index in
    select e, (o - 1)::integer
      from jsonb_array_elements(v_req.items) with ordinality as t(e, o)
  loop
    v_pick := p_selected is null or v_index = any (p_selected);
    if v_pick then
      v_count := v_count + 1;
    end if;
    if v_entry->>'kind' in ('new', 'change', 'handover') then
      if v_pick then
        v_items := v_items || jsonb_build_array(v_entry->'payload');
      elsif v_entry->>'kind' = 'handover' then
        v_keep := v_keep || (v_entry->'payload'->>'item_id')::uuid;
      end if;
    elsif v_entry->>'kind' = 'cancel' and not v_pick then
      v_keep := v_keep || (v_entry->>'item_id')::uuid;
    end if;
  end loop;

  if v_count = 0 then
    raise exception '反映する小道具を1つ以上選んでください（反映しないときは「却下」）。';
  end if;

  if v_req.action = 'holders' then
    v_result := prop_sheet_apply_holders(
      v_items, 'スプレッドシートから反映（' || coalesce(v_req.target, '') || '）');
  else
    v_items := v_items || coalesce(v_req.meta->'silent', '[]'::jsonb);
    v_keep := v_keep || coalesce(
      (select array_agg(x::uuid) from jsonb_array_elements_text(v_req.meta->'keep') as x),
      '{}');
    v_result := prop_sheet_apply_handovers(
      (v_req.meta->>'date')::date, v_req.meta->>'label', v_items, v_keep);
  end if;

  update prop_sheet_requests
     set status = 'approved', decided_at = now(), decided_by = auth.uid(),
         result = v_result || jsonb_build_object('selected', v_count, 'total', v_total)
   where id = p_id;

  insert into prop_sheet_sync_runs (action, target, applied_count, error_count, summary)
    values (v_req.action, v_req.target, v_count, jsonb_array_length(v_req.errors),
            '承認して反映（' || v_count || ' / ' || v_total || ' 件）'
              || case when v_req.summary is null then '' else E'\n\n' || v_req.summary end);

  return v_result || jsonb_build_object('selected', v_count, 'total', v_total);
end $$;

revoke all on function prop_sheet_decide_request(uuid, boolean, integer[]) from public, anon;
grant execute on function prop_sheet_decide_request(uuid, boolean, integer[]) to authenticated;
