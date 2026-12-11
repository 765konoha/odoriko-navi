// Supabase Edge Function: props-sheet-sync
//
// 小道具担当のスプレッドシート(Apps Script)から呼ばれ、次の2つを確認・申請する。
//   * action "holders"   … 持ち主・状態の反映(読む範囲の列まで)
//   * action "handovers" … お祭り当日の持ち帰り(対象日の受け渡し予定)
// apply が false なら確認だけ。true なら申請を作る(反映は管理画面で承認したとき)。
//
// 呼び出しは Apps Script だけ。ヘッダーの x-sync-token を、Secrets の
// PROPS_SYNC_TOKEN と照らし合わせる(ログインの仕組みは使わない)。
// シートの読み方は _shared/propSheet.ts と docs/PROPS_SHEET_SYNC.md。

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  analyzeSheet,
  buildHandoverSync,
  buildHolderSync,
  columnIndex,
  columnLetter,
  createResolver,
  findEventGroups,
  formatReport,
  isTimelineColumn,
  rangeLabel,
  shortDate,
  type DbSnapshot,
  type DbTransfer,
  type RequestItem,
} from "../_shared/propSheet.ts";

// 差し替えたことを確かめられるよう、結果に出す
const FUNCTION_VERSION = "2026-12-11c";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-sync-token",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** 合言葉の比較(長さ以外の情報を時間で漏らさない) */
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 受け取ったシートを、決まった大きさの文字列の表にそろえる */
function toGrid(value: unknown): string[][] | null {
  if (!Array.isArray(value) || value.length > 3000) return null;
  return value.map((row) =>
    Array.isArray(row)
      ? row.slice(0, 300).map((c) => String(c ?? "").slice(0, 500))
      : [],
  );
}

function fail(message: string, status = 200): Response {
  return json({ ok: false, version: FUNCTION_VERSION, message }, status);
}

// deno-lint-ignore no-explicit-any
type Admin = SupabaseClient<any, "public", any>;

/** Supabase は1回に1000行までなので、分けて全部読む */
async function selectAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

async function loadSnapshot(admin: Admin, date: string | null): Promise<{
  db: DbSnapshot;
  serials: Set<string>;
  roster: { serial: string; nickname: string }[];
}> {
  const [participants, roster, display, items, coHolders] = await Promise.all([
    // nickname は 0032 で足した列。まだ流していなければシリアルだけ読む
    selectAll<{ serial: string; nickname?: string | null }>((f, t) =>
      admin.from("participants").select("serial, nickname").range(f, t),
    ).catch(() =>
      selectAll<{ serial: string; nickname?: string | null }>((f, t) =>
        admin.from("participants").select("serial").range(f, t),
      ),
    ),
    selectAll<{ serial: string; nickname: string }>((f, t) =>
      admin.from("festival_participants").select("serial, nickname").range(f, t),
    ),
    selectAll<{ serial: string; nickname: string; name: string }>((f, t) =>
      admin.from("participant_display").select("serial, nickname, name").range(f, t),
    ),
    selectAll<{
      id: string;
      category: string;
      identifier: string;
      condition: string;
      current_holder_serial: string | null;
      is_archived: boolean;
    }>((f, t) =>
      admin
        .from("prop_items")
        .select("id, category, identifier, condition, current_holder_serial, is_archived")
        .range(f, t),
    ),
    selectAll<{ prop_item_id: string; serial: string }>((f, t) =>
      admin.from("prop_item_co_holders").select("prop_item_id, serial").range(f, t),
    ),
  ]);

  // 未完了の予定と、対象日のスプシ由来の予定
  let query = admin
    .from("prop_transfers")
    .select("id, prop_item_id, status, sheet_date, to_serial");
  query = date
    ? query.or(`status.eq.pending,sheet_date.eq.${date}`)
    : query.eq("status", "pending");
  const { data: transferRows, error: transferError } = await query;
  if (transferError) throw transferError;
  const transfers = (transferRows ?? []) as {
    id: string;
    prop_item_id: string;
    status: string;
    sheet_date: string | null;
    to_serial: string;
  }[];
  const receivers = new Map<string, string[]>();
  if (transfers.length > 0) {
    const { data, error } = await admin
      .from("prop_transfer_receivers")
      .select("transfer_id, serial")
      .in("transfer_id", transfers.map((t) => t.id));
    if (error) throw error;
    for (const r of (data ?? []) as { transfer_id: string; serial: string }[]) {
      receivers.set(r.transfer_id, [...(receivers.get(r.transfer_id) ?? []), r.serial]);
    }
  }

  const coByItem = new Map<string, string[]>();
  for (const c of coHolders) {
    coByItem.set(c.prop_item_id, [...(coByItem.get(c.prop_item_id) ?? []), c.serial]);
  }
  const db: DbSnapshot = {
    items: items.map((i) => ({
      id: i.id,
      category: i.category,
      identifier: i.identifier,
      condition: i.condition,
      holders: [
        ...new Set([
          ...(i.current_holder_serial ? [i.current_holder_serial] : []),
          ...(coByItem.get(i.id) ?? []),
        ]),
      ].sort(),
      isArchived: i.is_archived,
    })),
    transfers: transfers.map(
      (t): DbTransfer => ({
        id: t.id,
        itemId: t.prop_item_id,
        status: t.status,
        sheetDate: t.sheet_date,
        receivers: [...new Set([t.to_serial, ...(receivers.get(t.id) ?? [])])].sort(),
      }),
    ),
    names: new Map(display.map((d) => [d.serial, d.nickname || d.name])),
  };
  // 名簿に載っていない人は、踊り子マスタのニックネームでも照合する(0032)
  const listed = new Set(roster.map((r) => r.serial));
  const masterOnly = participants
    .filter((p) => !listed.has(p.serial) && (p.nickname ?? "").trim() !== "")
    .map((p) => ({ serial: p.serial, nickname: (p.nickname ?? "").trim() }));
  return {
    db,
    serials: new Set(participants.map((p) => p.serial)),
    roster: [...roster, ...masterOnly],
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return fail("POST で呼んでください。", 405);

  const expected = Deno.env.get("PROPS_SYNC_TOKEN") ?? "";
  if (expected === "") {
    return fail("受付口の合言葉(PROPS_SYNC_TOKEN)が設定されていません。", 500);
  }
  if (!sameToken(req.headers.get("x-sync-token") ?? "", expected)) {
    return fail("合言葉が違います。スクリプトの設定(SYNC_TOKEN)を確認してください。", 401);
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      action?: string;
      apply?: boolean;
      grid?: unknown;
      year?: number;
      baseColumn?: string;
      targetDate?: string;
      aliases?: unknown;
    } | null;
    if (!body) return fail("送られてきた内容が読めませんでした。");
    const grid = toGrid(body.grid);
    if (!grid) return fail("シートの内容が読めませんでした。");
    const apply = body.apply === true;
    const aliases = Array.isArray(body.aliases)
      ? (body.aliases as unknown[])
          .filter((a): a is unknown[] => Array.isArray(a))
          .map((a) => [String(a[0] ?? ""), String(a[1] ?? "")] as [string, string])
          .slice(0, 2000)
      : [];

    const targetDate =
      typeof body.targetDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
        ? body.targetDate
        : null;
    const year =
      Number.isInteger(body.year) && (body.year as number) > 2000
        ? (body.year as number)
        : targetDate
          ? Number(targetDate.slice(0, 4))
          : new Date().getFullYear();

    const analyzed = analyzeSheet(grid, year);
    if ("error" in analyzed) return fail(analyzed.error);
    const layout = analyzed.layout;

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const head = apply ? "【申請しました】" : "【確認】";

    /**
     * 申請を作る(反映は管理画面で承認したとき)。選べる行が無ければ作らない。
     * 戻り値は見出しに足す1行。
     */
    const submit = async (
      action: "holders" | "handovers",
      target: string,
      items: RequestItem[],
      meta: Record<string, unknown>,
      result: { errors: string[]; notices: string[] },
      summary: string,
    ): Promise<string> => {
      if (items.length === 0) return "\n申請するものはありません。";
      const { data, error } = await admin.rpc("prop_sheet_submit_request", {
        p_action: action,
        p_target: target,
        p_items: items,
        p_meta: meta,
        p_errors: result.errors,
        p_notices: result.notices,
        p_summary: summary.slice(0, 4000),
      });
      if (error) throw error;
      const r = data as { superseded: number };
      return (
        `\n${items.length} 件を申請しました。アプリの「小道具管理」で承認されると反映されます。` +
        (r.superseded > 0 ? "\n（前の承認待ちの申請は、この申請に置き換えました）" : "")
      );
    };

    if (body.action === "holders") {
      const baseCol = columnIndex(body.baseColumn ?? "");
      if (!isTimelineColumn(layout, baseCol)) {
        return fail(
          "①の右のセルの「読む範囲」が読めません。「最新（終わったお祭りまで）」を選んでください。",
        );
      }
      const { db, serials, roster } = await loadSnapshot(admin, null);
      const resolve = createResolver({ aliases, roster, serials });
      const result = buildHolderSync(layout, baseCol, resolve, db);
      const target = rangeLabel(layout, baseCol);
      const targetWithColumn = `${target}（${columnLetter(baseCol)}列）`;
      let title = `${head}持ち主・状態（${target}）`;
      if (apply) {
        title += await submit(
          "holders",
          target,
          result.requestItems,
          { column: columnLetter(baseCol), aliases },
          result,
          formatReport(`持ち主・状態（${targetWithColumn}）`, result),
        );
      }
      return json({
        ok: true,
        version: FUNCTION_VERSION,
        message: formatReport(title, result),
        errors: result.errors,
        changes: [...result.added, ...result.changes],
        notices: result.notices,
        pending: result.requestItems.length,
      });
    }

    if (body.action === "handovers") {
      if (!targetDate) return fail("②の右のセルに、お祭りの日を入れてください。");
      const groups = findEventGroups(layout, targetDate);
      if (groups.length === 0) {
        return fail(
          `${shortDate(targetDate)} のお祭りが見つかりませんでした。②の右のセルの日付と、表の「日付」の行を確かめてください（複数日のお祭りは最終日の日付）。`,
        );
      }
      if (groups.length > 1) {
        return fail(
          `${shortDate(targetDate)} のお祭りが複数あります（${groups.map((g) => g.name).join("、")}）。「日付」の行を確かめてください。`,
        );
      }
      const group = groups[0];
      const lastDate = group.dates[group.dates.length - 1];
      const { db, serials, roster } = await loadSnapshot(admin, lastDate);
      const resolve = createResolver({ aliases, roster, serials });
      const result = buildHandoverSync(layout, group, resolve, db);
      let title = `${head}当日の持ち帰り（${result.label}）`;
      if (apply) {
        title += await submit(
          "handovers",
          result.label,
          result.requestItems,
          {
            date: result.date,
            label: result.label,
            keep: result.keep,
            silent: result.silent,
            // 承認したとき、名前の無い人のニックネームにする(0032)
            aliases,
          },
          result,
          formatReport(`当日の持ち帰り（${result.label}）`, result),
        );
      }
      return json({
        ok: true,
        version: FUNCTION_VERSION,
        message: formatReport(title, result),
        errors: result.errors,
        changes: [...result.added, ...result.changes],
        notices: result.notices,
        pending: result.requestItems.length,
      });
    }

    return fail("action は holders か handovers を指定してください。");
  } catch (err) {
    // 内部の詳細はログにだけ残す(スプレッドシートには出さない)
    console.error("props-sheet-sync failed:", err instanceof Error ? err.message : err);
    return fail("反映中にエラーが起きました。時間をおいてもう一度お試しください。", 500);
  }
});
