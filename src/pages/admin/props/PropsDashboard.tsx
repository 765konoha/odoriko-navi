import { useEffect, useState } from "react";
import type { PropsAdminData } from "./PropsAdminPage";
import { giversOf, serialsLabel } from "../../../lib/props";
import { listSheetSyncRuns, type SheetSyncRun } from "../../../lib/propsAdminApi";
import { formatDateLabel, formatTime, toDateString } from "../../../lib/time";

const SYNC_ACTION_LABEL: Record<SheetSyncRun["action"], string> = {
  holders: "① 持ち主・状態を反映",
  handovers: "② 当日の持ち帰りを反映",
};

/** スプレッドシートからの最後の反映(小道具担当がシートのメニュー・チェックボックスで行う) */
function SheetSyncStatus() {
  const [runs, setRuns] = useState<SheetSyncRun[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void listSheetSyncRuns().then((r) => {
      if (!cancelled) setRuns(r);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!runs || runs.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-base font-bold text-slate-700">
        スプレッドシートからの反映
      </h2>
      <div className="space-y-2">
        {runs.map((r) => (
          <details key={r.id} className="rounded-xl bg-white p-3 shadow-sm">
            <summary className="cursor-pointer text-sm">
              <span className="font-bold text-slate-900">
                {formatDateLabel(toDateString(r.createdAt))} {formatTime(r.createdAt)}{" "}
                {SYNC_ACTION_LABEL[r.action]}
              </span>
              <span className="text-slate-600">
                {r.target ? `（${r.target}）` : ""} 反映 {r.appliedCount}件
              </span>
              {r.errorCount > 0 && (
                <span className="font-bold text-red-600"> / エラー {r.errorCount}件</span>
              )}
            </summary>
            {r.summary && (
              <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">
                {r.summary}
              </p>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}

export default function PropsDashboard({
  data,
  onOpenRequests,
}: {
  data: PropsAdminData;
  onOpenRequests: () => void;
}) {
  const waiting = data.sheetRequests.filter((r) => r.status === "pending").length;
  const active = data.items.filter((i) => !i.isArchived);
  const pending = data.transfers.filter((t) => t.status === "pending");
  const noHolder = active.filter((i) => !i.currentHolderSerial);
  const brokenish = active.filter((i) =>
    ["damaged", "broken", "repairing"].includes(i.condition),
  );
  const lost = active.filter((i) => i.condition === "lost");
  const upcoming = [...data.events]
    .filter((e) => e.eventDate)
    .sort((a, b) => (a.eventDate ?? "").localeCompare(b.eventDate ?? ""))
    .find((e) => (e.eventDate ?? "") >= new Date().toISOString().slice(0, 10));

  const tiles = [
    { label: "登録小道具", value: active.length, tone: "" },
    {
      label: "受け渡し待ち",
      value: pending.length,
      tone: pending.length > 0 ? "text-blue-700" : "",
    },
    {
      label: "保有者未設定",
      value: noHolder.length,
      tone: noHolder.length > 0 ? "text-amber-700" : "",
    },
    {
      label: "破損・故障・修理中",
      value: brokenish.length,
      tone: brokenish.length > 0 ? "text-amber-700" : "",
    },
    {
      label: "紛失",
      value: lost.length,
      tone: lost.length > 0 ? "text-red-600" : "",
    },
    { label: "アーカイブ", value: data.items.length - active.length, tone: "" },
  ];

  return (
    <div className="space-y-4">
      {waiting > 0 && (
        <button
          type="button"
          onClick={onOpenRequests}
          className="flex w-full items-center gap-2 rounded-2xl bg-amber-50 p-4 text-left shadow-sm"
        >
          <span className="text-sm font-bold text-amber-900">
            スプレッドシートからの申請が {waiting} 件、承認待ちです
          </span>
          <span className="ml-auto shrink-0 text-sm font-bold text-blue-700">確認する ›</span>
        </button>
      )}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="text-sm text-slate-500">{t.label}</p>
            <p className={`text-2xl font-bold ${t.tone}`}>
              {t.value}
              <span className="text-sm font-normal text-slate-500">件</span>
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-sm text-slate-500">次回イベント</p>
        <p className="text-base font-bold text-slate-900">
          {upcoming
            ? `${upcoming.eventDate} ${upcoming.name}`
            : "予定されているイベントはありません"}
        </p>
      </div>

      <SheetSyncStatus />

      {pending.length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-bold text-slate-700">
            受け渡し待ち
          </h2>
          <div className="space-y-2">
            {pending.slice(0, 5).map((t) => {
              const item = data.items.find((i) => i.id === t.propItemId);
              return (
                <div key={t.id} className="rounded-xl bg-white p-3 shadow-sm">
                  <p className="text-sm font-bold text-slate-900">
                    {item?.displayName ?? "(不明な小道具)"}
                  </p>
                  <p className="text-sm text-slate-600">
                    {serialsLabel(giversOf(t, item, pending), data.names)} →{" "}
                    {serialsLabel(t.receivers, data.names)}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
