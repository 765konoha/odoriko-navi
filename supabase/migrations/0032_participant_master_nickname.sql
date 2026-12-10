-- =========================================================
-- 踊り子マスタのニックネーム
--
-- 名前は祭りごとの名簿(festival_participants)が持っているため、どの名簿にも
-- 載っていない人(小道具だけ持っている人など)は名前が無く、シリアルだけが出ていた。
--
--   * participants.nickname を足す(null 可。名簿に載っていない人の呼び名)
--   * participant_display(アプリ全体で使う名前)は、名簿の名前を優先し、
--     名簿に無い人はマスタのニックネームを返す
--   * スプレッドシートの申請を承認したとき、名前対応表(A列の名前・B列のシリアル)の
--     名前を、名前の無い人のニックネームとして入れる(名前のある人は変えない)
--
-- null 可の列を足し、ビューの列は変えないので、古い版のアプリもそのまま動く。
-- 何度流してもよい。
-- =========================================================

alter table participants add column if not exists nickname text;

comment on column participants.nickname is
  'どの祭りの名簿にも載っていない人の呼び名。名簿に載っていれば名簿の名前が優先';

-- 名簿の名前を優先し、無ければマスタのニックネーム
create or replace view participant_display as
  select distinct on (serial) serial, name, nickname
  from (
    select fp.serial, fp.name, fp.nickname, 0 as priority, fp.created_at
      from festival_participants fp
    union all
    select p.serial, p.nickname, p.nickname, 1, p.created_at
      from participants p
     where btrim(coalesce(p.nickname, '')) <> ''
  ) x
  order by serial, priority, created_at desc;

grant select on participant_display to anon, authenticated;

-- ---------------------------------------------------------
-- 名前対応表の名前を、名前の無い人のニックネームにする
-- p_aliases: [[スプレッドシートでの名前, シリアル], ...](上の行を優先)
-- 返り値: 入れた人数
-- ---------------------------------------------------------
create or replace function prop_sheet_fill_nicknames(p_aliases jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  with alias as (
    select distinct on (serial) serial, name
      from (
        select normalize_serial(btrim(e->>1)) as serial,
               btrim(e->>0) as name,
               o
          from jsonb_array_elements(
                 case when jsonb_typeof(p_aliases) = 'array' then p_aliases
                      else '[]'::jsonb end) with ordinality as t(e, o)
         where jsonb_typeof(e) = 'array'
      ) a
     where serial <> '' and name <> ''
     order by serial, o
  )
  update participants p
     set nickname = alias.name
    from alias
   where p.serial = alias.serial
     and btrim(coalesce(p.nickname, '')) = ''
     and not exists (select 1 from festival_participants fp where fp.serial = p.serial);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function prop_sheet_fill_nicknames(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------
-- 承認(0031)に、名前対応表の名前を入れる処理を足す。
-- 申請の meta.aliases に名前対応表が入っている(受付口 2026-12-10b 以降)
-- ---------------------------------------------------------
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
  v_names    integer := 0;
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

  if v_req.meta ? 'aliases' then
    v_names := prop_sheet_fill_nicknames(v_req.meta->'aliases');
  end if;

  v_result := v_result || jsonb_build_object(
    'selected', v_count, 'total', v_total, 'nicknames', v_names);

  update prop_sheet_requests
     set status = 'approved', decided_at = now(), decided_by = auth.uid(),
         result = v_result
   where id = p_id;

  insert into prop_sheet_sync_runs (action, target, applied_count, error_count, summary)
    values (v_req.action, v_req.target, v_count, jsonb_array_length(v_req.errors),
            '承認して反映（' || v_count || ' / ' || v_total || ' 件）'
              || case when v_req.summary is null then '' else E'\n\n' || v_req.summary end);

  return v_result;
end $$;

revoke all on function prop_sheet_decide_request(uuid, boolean, integer[]) from public, anon;
grant execute on function prop_sheet_decide_request(uuid, boolean, integer[]) to authenticated;
