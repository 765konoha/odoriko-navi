import { useMemo, useState } from "react";
import type { PropsAdminData } from "./PropsAdminPage";
import {
  decideSheetRequest,
  type SheetRequest,
} from "../../../lib/propsAdminApi";
import type { RequestItem } from "../../../lib/propSheet";
import { reportAdminError } from "../../../lib/adminError";
import { formatDateLabel, formatTime, toDateString } from "../../../lib/time";

const ACTION_LABEL: Record<SheetRequest["action"], string> = {
  holders: "① 持ち主・状態",
  handovers: "② 当日の持ち帰り",
};

const STATUS_LABEL: Record<SheetRequest["status"], string> = {
  pending: "承認待ち",
  approved: "承認",
  rejected: "却下",
  superseded: "新しい申請に置き換え",
};

/** 行の種類ごとのまとまり(上から表示する順) */
const GROUPS: { kind: RequestItem["kind"]; title: string; folded: boolean }[] = [
  { kind: "change", title: "変わるもの（前 → 後）", folded: false },
  { kind: "handover", title: "持ち帰り（渡す人 → 持ち帰る人）", folded: false },
  { kind: "cancel", title: "取り消す受け渡し予定", folded: false },
  // 初回は100件を超えるので、たたんでおく(選んだ状態のまま)
  { kind: "new", title: "新しく登録する小道具", folded: true },
];

/** 申請から時間がたつと、その間にアプリで受け渡しが済んでいることがある */
const STALE_MS = 24 * 60 * 60 * 1000;

function when(iso: string): string {
  return `${formatDateLabel(toDateString(iso))} ${formatTime(iso)}`;
}

/** 関数が返す日本語の案内はそのまま、それ以外(通信や内部のエラー)は言い換える */
function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  return /[ぁ-んァ-ン一-龥]/.test(message)
    ? message
    : "処理できませんでした。通信環境を確認して、もう一度お試しください。";
}

function RequestCard({
  request,
  onDone,
}: {
  request: SheetRequest;
  onDone: (message: string) => Promise<void>;
}) {
  // 最初は全部選んだ状態。外したものだけ反映しない
  const [unchecked, setUnchecked] = useState<Set<number>>(new Set());
  // たたんでいるまとまりのうち、開いたもの
  const [opened, setOpened] = useState<Set<RequestItem["kind"]>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const indexed = useMemo(
    () => request.items.map((item, index) => ({ item, index })),
    [request.items],
  );
  const selected = indexed.filter(({ index }) => !unchecked.has(index));
  const stale = Date.now() - new Date(request.createdAt).getTime() > STALE_MS;

  function toggle(index: number) {
    setUnchecked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function setGroup(kind: RequestItem["kind"], on: boolean) {
    setUnchecked((prev) => {
      const next = new Set(prev);
      for (const { item, index } of indexed) {
        if (item.kind !== kind) continue;
        if (on) next.delete(index);
        else next.add(index);
      }
      return next;
    });
  }

  async function decide(approve: boolean) {
    if (approve && selected.length === 0) return;
    if (
      !approve &&
      !window.confirm(
        "この申請を却下します。アプリには何も反映されません。\n\nスプレッドシートを直したら、もう一度申請してもらってください。",
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      const result = await decideSheetRequest(
        request.id,
        approve,
        selected.map(({ index }) => index),
      );
      await onDone(
        approve
          ? `${selected.length} 件を反映しました。` +
              (result.nicknames > 0
                ? `名前対応表から ${result.nicknames} 人のニックネームを踊り子マスタに入れました。`
                : "")
          : "申請を却下しました。",
      );
    } catch (err) {
      reportAdminError("props:sheet-request", err);
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
      <header>
        <p className="text-base font-bold text-slate-900">
          {ACTION_LABEL[request.action]}
          {request.target ? `（${request.target}）` : ""}
        </p>
        <p className="text-sm text-slate-500">
          {when(request.createdAt)} にスプレッドシートから申請
        </p>
      </header>

      {stale && (
        <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-800">
          申請から1日以上たっています。その間にアプリで受け渡しが済んでいると、
          古い内容で上書きされます。心配なときは却下して、スプレッドシートから申請し直してもらってください。
        </p>
      )}

      {request.errors.length > 0 && (
        <details className="rounded-lg bg-red-50 p-2 text-sm text-red-800">
          <summary className="cursor-pointer font-bold">
            申請に入らなかったもの {request.errors.length} 件（スプレッドシートで直す）
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {request.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </details>
      )}

      {GROUPS.map(({ kind, title, folded }) => {
        const rows = indexed.filter(({ item }) => item.kind === kind);
        if (rows.length === 0) return null;
        const on = rows.filter(({ index }) => !unchecked.has(index)).length;
        const list = (
          <ul className="mt-2 space-y-1">
            {rows.map(({ item, index }) => (
              <li key={index}>
                <label className="flex items-start gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-5 w-5 shrink-0"
                    checked={!unchecked.has(index)}
                    onChange={() => toggle(index)}
                    disabled={busy}
                  />
                  <span>{item.line}</span>
                </label>
              </li>
            ))}
          </ul>
        );
        const open = !folded || opened.has(kind);
        const heading = `${title}（${on} / ${rows.length} 件を選択）`;
        return (
          <section key={kind} className="rounded-lg border border-slate-200 p-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {folded ? (
                <button
                  type="button"
                  className="text-left text-sm font-bold text-slate-700"
                  aria-expanded={open}
                  onClick={() =>
                    setOpened((prev) => {
                      const next = new Set(prev);
                      if (next.has(kind)) next.delete(kind);
                      else next.add(kind);
                      return next;
                    })
                  }
                >
                  {open ? "▼" : "▶"} {heading}
                </button>
              ) : (
                <span className="text-sm font-bold text-slate-700">{heading}</span>
              )}
              <span className="ml-auto flex gap-3 text-sm">
                <button
                  type="button"
                  className="font-bold text-blue-700"
                  onClick={() => setGroup(kind, true)}
                  disabled={busy}
                >
                  すべて選ぶ
                </button>
                <button
                  type="button"
                  className="font-bold text-slate-500"
                  onClick={() => setGroup(kind, false)}
                  disabled={busy}
                >
                  すべて外す
                </button>
              </span>
            </div>
            {open && list}
          </section>
        );
      })}

      {error && (
        <p role="alert" className="text-sm font-bold text-red-600">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-full bg-blue-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-40"
          onClick={() => void decide(true)}
          disabled={busy || selected.length === 0}
        >
          {busy ? "処理中…" : `選んだ ${selected.length} 件を承認して反映`}
        </button>
        <button
          type="button"
          className="rounded-full bg-white px-5 py-2 text-sm font-bold text-slate-600 shadow-sm disabled:opacity-40"
          onClick={() => void decide(false)}
          disabled={busy}
        >
          却下
        </button>
      </div>
      {selected.length === 0 && (
        <p className="text-sm text-slate-500">
          反映するものを1つ以上選んでください。何も反映しないときは「却下」。
        </p>
      )}
    </article>
  );
}

/** スプレッドシートからの申請(小道具ごとに選んで承認する) */
export default function PropSheetRequestsTab({ data }: { data: PropsAdminData }) {
  const [flash, setFlash] = useState<string | null>(null);
  const pending = data.sheetRequests.filter((r) => r.status === "pending");
  const decided = data.sheetRequests.filter((r) => r.status !== "pending");

  async function handleDone(message: string) {
    setFlash(message);
    await data.reload();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        小道具担当がスプレッドシートから申請した内容です。チェックを付けたものだけ、承認したときにアプリへ反映されます。
      </p>
      {flash && (
        <p role="status" className="rounded-lg bg-green-50 p-2 text-sm font-bold text-green-800">
          {flash}
        </p>
      )}

      {pending.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-slate-500 shadow-sm">
          承認待ちの申請はありません。
        </p>
      ) : (
        pending.map((r) => <RequestCard key={r.id} request={r} onDone={handleDone} />)
      )}

      {decided.length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-bold text-slate-700">最近の申請</h2>
          <ul className="space-y-1">
            {decided.map((r) => (
              <li key={r.id} className="rounded-xl bg-white p-3 text-sm shadow-sm">
                <span className="font-bold text-slate-900">
                  {STATUS_LABEL[r.status]}
                </span>{" "}
                <span className="text-slate-600">
                  {ACTION_LABEL[r.action]}
                  {r.target ? `（${r.target}）` : ""}・{when(r.createdAt)} の申請
                  {r.status === "approved" && r.selected != null && r.total != null
                    ? `・${r.selected} / ${r.total} 件を反映`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
