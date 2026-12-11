-- =========================================================
-- スプレッドシートの名前対応表の名前を、踊り子マスタに出す
--
-- 0032 では、名前対応表の名前は「名簿に無く、ニックネームも空の人」の
-- ニックネームにしか入らなかった。名簿に載っている人やニックネームのある人は、
-- スプレッドシートでどう書かれているかが踊り子マスタから分からなかった。
--
--   * participant_sheet_names: 名前対応表の今の中身(シリアルと名前)
--     申請を承認するたびに、その申請の名前対応表でまるごと置き換える
--     (どの申請・いつの名前かは持たない)
--   * prop_sheet_fill_nicknames(承認のときに呼ばれる)で、上の表も置き換える
--   * admin_participant_sheet_names(): 踊り子マスタの画面が読む
--   * 承認済みの申請のうち一番新しいものから、今ある名前を入れておく
--
-- 新しい表と関数を足すだけなので、古い版のアプリもそのまま動く。
-- 何度流してもよい。
-- =========================================================

create table if not exists participant_sheet_names (
  serial     text not null,
  name       text not null,
  created_at timestamptz not null default now(),
  primary key (serial, name)
);

comment on table participant_sheet_names is
  'スプレッドシートの名前対応表の名前(A列)とシリアル(B列)。申請を承認するたびに置き換える';

-- 画面からは admin_participant_sheet_names() で読む。直接は読めない
alter table participant_sheet_names enable row level security;
revoke all on participant_sheet_names from anon, authenticated;

-- ---------------------------------------------------------
-- 名前対応表の中身で置き換える
-- p_aliases: [[スプレッドシートでの名前, シリアル], ...]
-- 配列でなければ何もしない(名前対応表を送らない古い受付口の申請)
-- ---------------------------------------------------------
create or replace function prop_sheet_save_sheet_names(p_aliases jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_aliases) is distinct from 'array' then
    return 0;
  end if;
  delete from participant_sheet_names where true;
  insert into participant_sheet_names (serial, name)
  select distinct normalize_serial(e->>1), btrim(e->>0)
    from jsonb_array_elements(p_aliases) as t(e)
   where jsonb_typeof(e) = 'array'
     and normalize_serial(coalesce(e->>1, '')) <> ''
     and btrim(coalesce(e->>0, '')) <> '';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

revoke all on function prop_sheet_save_sheet_names(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------
-- 0032 の関数に、上の置き換えを足す(中身はほかは 0032 と同じ)
-- ---------------------------------------------------------
create or replace function prop_sheet_fill_nicknames(p_aliases jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  perform prop_sheet_save_sheet_names(p_aliases);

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
-- 踊り子マスタの画面用: シリアルごとのスプレッドシートでの名前
-- ---------------------------------------------------------
create or replace function admin_participant_sheet_names()
returns table (serial text, names text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception '権限がありません。';
  end if;
  return query
  select s.serial, array_agg(s.name order by s.name)
    from participant_sheet_names s
   group by s.serial
   order by s.serial;
end $$;

revoke all on function admin_participant_sheet_names() from public, anon;
grant execute on function admin_participant_sheet_names() to authenticated;

-- ---------------------------------------------------------
-- 承認済みの申請のうち一番新しいもの(名前対応表つき)から入れておく
-- (表が空のときだけ。2回目以降に流しても上書きしない)
-- ---------------------------------------------------------
do $$
declare
  v_aliases jsonb;
begin
  if exists (select 1 from participant_sheet_names) then
    return;
  end if;
  select r.meta->'aliases' into v_aliases
    from prop_sheet_requests r
   where r.status = 'approved'
     and jsonb_typeof(r.meta->'aliases') = 'array'
   order by r.decided_at desc nulls last, r.created_at desc
   limit 1;
  if v_aliases is not null then
    perform prop_sheet_save_sheet_names(v_aliases);
  end if;
end $$;
