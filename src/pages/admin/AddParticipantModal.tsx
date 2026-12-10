import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Festival, FestivalRole, ParticipantMasterEntry } from "../../types/domain";
import { listFestivals, listRoles } from "../../lib/adminApi";
import { addParticipant } from "../../lib/participantMasterApi";
import { normalizeSerial } from "../../lib/serial";
import { findSimilarSerials } from "../../lib/serialSimilarity";
import { reportAdminError } from "../../lib/adminError";

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

/** 関数が返す日本語の理由だけを出す(通信などの詳細はログへ) */
function friendlyError(err: unknown): string {
  reportAdminError("master:add", err);
  const message = err instanceof Error ? err.message : "";
  return /[ぁ-んァ-ヶ一-龠]/.test(message)
    ? message
    : "追加できませんでした。通信環境を確認して、もう一度お試しください。";
}

/**
 * 踊り子マスタに無い人を1人追加するモーダル。
 * 名前は祭りごとの名簿が持つので、名前を付けるときは載せる祭りを選んでもらう。
 */
export default function AddParticipantModal({
  entries,
  onDone,
  onClose,
}: {
  entries: ParticipantMasterEntry[];
  /** 追加できたら、そのシリアルと画面に出す文を返す */
  onDone: (serial: string, message: string) => void;
  onClose: () => void;
}) {
  const [serial, setSerial] = useState("");
  const [festivals, setFestivals] = useState<Festival[]>([]);
  const [festivalId, setFestivalId] = useState("");
  const [roles, setRoles] = useState<FestivalRole[]>([]);
  const [roleId, setRoleId] = useState("");
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  // 名簿に載せないときの呼び名
  const [masterNickname, setMasterNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listFestivals()
      .then((list) => {
        if (!cancelled) {
          // 開催中の祭りを先に
          setFestivals([...list].sort((a, b) => Number(b.isActive) - Number(a.isActive)));
        }
      })
      .catch((err) => reportAdminError("master:festivals", err));
    return () => {
      cancelled = true;
    };
  }, []);

  // 祭りを選んだら、その祭りの役職を読む
  useEffect(() => {
    setRoles([]);
    setRoleId("");
    if (!festivalId) return;
    let cancelled = false;
    listRoles(festivalId)
      .then((list) => {
        if (!cancelled) setRoles(list);
      })
      .catch((err) => reportAdminError("master:roles", err));
    return () => {
      cancelled = true;
    };
  }, [festivalId]);

  // Esc で閉じる(追加中は閉じない)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const target = normalizeSerial(serial);
  const duplicate = entries.find((e) => e.serial === target) ?? null;
  const similar = useMemo(() => {
    if (target === "" || duplicate) return [];
    return (
      findSimilarSerials([...entries.map((e) => e.serial), target]).get(target) ?? []
    );
  }, [entries, target, duplicate]);

  const festival = festivals.find((f) => f.id === festivalId) ?? null;
  const defaultRole = roles.find((r) => r.isDefault);
  const nameMissing = festival != null && name.trim() === "";
  const canSubmit = target !== "" && !duplicate && !nameMissing && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    const trimmedName = name.trim();
    const shownName = nickname.trim() || trimmedName;
    try {
      const added = await addParticipant({
        serial: target,
        festival: festival ? { id: festival.id, name: festival.name } : null,
        name: trimmedName,
        // ニックネームが空なら名前を使う(アプリの表示やスプレッドシートの照合に使うため)
        nickname: shownName,
        roleId: roleId || null,
        masterNickname: festival ? undefined : masterNickname,
      });
      onDone(
        added,
        festival
          ? `${added}(${shownName})を追加し、${festival.name}の名簿に載せました。`
          : masterNickname.trim()
            ? `${added}(${masterNickname.trim()})を追加しました。`
            : `${added} を追加しました。ニックネームは、一覧の「編集」からあとで付けられます。`,
      );
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    // 下部ナビ(z-50)より上に重ねる
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/40 px-4 pb-4 sm:items-center"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-participant-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
        className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-2xl bg-white p-4 shadow-xl"
      >
        <div className="flex items-start gap-2">
          <h2 id="add-participant-title" className="flex-1 text-lg font-bold text-slate-800">
            踊り子を追加
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-bold text-slate-600"
          >
            閉じる
          </button>
        </div>

        <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto">
          <label className="block">
            <span className="text-sm font-medium text-slate-600">シリアル(必須)</span>
            <input
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              autoFocus
              autoComplete="off"
              placeholder="例: 123、K-010"
              className={`${inputClass} font-mono`}
            />
          </label>
          {target !== "" && target !== serial.trim() && !duplicate && (
            <p className="-mt-3 text-xs text-slate-500">「{target}」として登録します。</p>
          )}
          {duplicate && (
            <p className="-mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
              {target} は既にあります
              {duplicate.nickname || duplicate.name
                ? `(${duplicate.nickname || duplicate.name})`
                : ""}
              。名前を直すときは、一覧の「編集」を使ってください。
            </p>
          )}
          {similar.length > 0 && (
            <p className="-mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              ⚠ 似たシリアルがあります: {similar.join("、")}。打ち間違いではありませんか?
            </p>
          )}

          <label className="block">
            <span className="text-sm font-medium text-slate-600">祭りの名簿にも載せる</span>
            <select
              value={festivalId}
              onChange={(e) => setFestivalId(e.target.value)}
              className={inputClass}
            >
              <option value="">載せない(シリアルだけ追加)</option>
              {festivals.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                  {f.isActive ? "" : "(終了)"}
                </option>
              ))}
            </select>
          </label>
          {!festival && (
            <label className="block">
              <span className="text-sm font-medium text-slate-600">ニックネーム</span>
              <input
                value={masterNickname}
                onChange={(e) => setMasterNickname(e.target.value)}
                placeholder="例: たくみ"
                className={inputClass}
              />
              <span className="mt-1 block text-xs leading-relaxed text-slate-500">
                アプリの表示と、スプレッドシートの名前の照合に使います。名簿に載せない人の呼び名です。
              </span>
            </label>
          )}

          {festival && (
            <div className="space-y-3 rounded-lg bg-slate-50 p-3">
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-xs text-slate-500">名前(必須)</span>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className="text-xs text-slate-500">ニックネーム</span>
                  <input
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="空なら名前と同じ"
                    className={inputClass}
                  />
                </label>
              </div>
              <label className="block">
                <span className="text-xs text-slate-500">役職</span>
                <select
                  value={roleId}
                  onChange={(e) => setRoleId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">{defaultRole ? defaultRole.name : "踊り子一般"}</option>
                  {roles
                    .filter((r) => !r.isDefault)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </label>
              <p className="text-xs leading-relaxed text-slate-500">
                ニックネームは、アプリの表示とスプレッドシートの名前の照合に使います。
                リハ集計に含める役職(ふだんは踊り子一般・リーダー)だと、この祭りのリハの出欠集計にも入ります。
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={!canSubmit}
          className="mt-4 w-full rounded-xl bg-slate-900 py-3 text-sm font-bold text-white disabled:opacity-40"
        >
          {busy ? "追加中…" : target ? `${target} を追加する` : "追加する"}
        </button>
      </form>
    </div>
  );
}
