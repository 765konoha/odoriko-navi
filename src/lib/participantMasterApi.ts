import { supabase } from "./supabase";
import {
  mockParticipantMaster,
  mockRegistrations,
} from "../data/mock/participants";
import type { ParticipantMasterEntry } from "../types/domain";
import { normalizeSerial } from "./serial";
import { createParticipant, updateParticipant } from "./adminApi";

// 踊り子マスタ(participants)の管理(要ログイン)。
// シリアルの変更・統合・削除は付け替える表が多いので、まとめて1回で行う RPC を使う
// (supabase/migrations/0026_participant_master_admin.sql / 0027_participant_rename.sql)。
// 名前は祭りごとの名簿(festival_participants)が持っているので、そちらを書き換える。

function client() {
  if (!supabase) throw new Error("Supabaseが設定されていません");
  return supabase;
}

/** 統合・削除の前に見せる「何が起きるか」の1行 */
export interface MasterChangeLine {
  /** info: そのまま進む / warn: 消えるものがある / error: このままではできない */
  level: "info" | "warn" | "error";
  message: string;
}

interface MasterRow {
  serial: string;
  name: string | null;
  nickname: string | null;
  festival_names: string[] | null;
  attendance_count: number;
  prop_count: number;
  transfer_count: number;
  push_count: number;
  last_seen_at: string | null;
}

// mock モード(Supabase 未設定)では、画面の流れを確かめられるよう手元で消す
let mockRows: ParticipantMasterEntry[] | null = null;
function mockMaster(): ParticipantMasterEntry[] {
  mockRows ??= mockParticipantMaster();
  return mockRows;
}

/**
 * シリアルごとの、小道具スプレッドシートの名前対応表での名前(0033)。
 * まだ 0033 を流していない DB でも一覧は出せるよう、読めなければ空にする。
 */
async function listSheetNames(): Promise<Map<string, string[]>> {
  const { data, error } = await client().rpc("admin_participant_sheet_names");
  if (error) return new Map();
  return new Map(
    ((data ?? []) as { serial: string; names: string[] | null }[]).map((r) => [
      r.serial,
      r.names ?? [],
    ]),
  );
}

export async function listParticipantMaster(): Promise<ParticipantMasterEntry[]> {
  if (!supabase) return mockMaster().map((r) => ({ ...r }));
  const [{ data, error }, sheetNames] = await Promise.all([
    client().rpc("admin_participant_master"),
    listSheetNames(),
  ]);
  if (error) throw error;
  return ((data ?? []) as MasterRow[]).map((r) => ({
    serial: r.serial,
    name: r.name,
    nickname: r.nickname,
    festivalNames: r.festival_names ?? [],
    sheetNames: sheetNames.get(r.serial) ?? [],
    attendanceCount: r.attendance_count,
    propCount: r.prop_count,
    transferCount: r.transfer_count,
    pushCount: r.push_count,
    lastSeenAt: r.last_seen_at,
  }));
}

/** 統合で何が起きるか(apply = true で反映。error があれば反映されない) */
export async function mergeParticipant(
  from: string,
  to: string,
  apply: boolean,
): Promise<MasterChangeLine[]> {
  if (!supabase) {
    const lines: MasterChangeLine[] = [
      { level: "info", message: `${from} の記録を ${to} に付け替えます(mock)。` },
      { level: "info", message: `${from} はマスタから消えます。` },
    ];
    if (apply) mockRows = mockMaster().filter((r) => r.serial !== from);
    return lines;
  }
  const { data, error } = await client().rpc("admin_merge_participant", {
    p_from: from,
    p_to: to,
    p_apply: apply,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as MasterChangeLine[];
}

/** 削除で何が起きるか(apply = true で反映。error があれば反映されない) */
export async function deleteMasterParticipant(
  serial: string,
  apply: boolean,
): Promise<MasterChangeLine[]> {
  if (!supabase) {
    const lines: MasterChangeLine[] = [
      { level: "info", message: `${serial} はマスタから消えます(mock)。` },
    ];
    if (apply) mockRows = mockMaster().filter((r) => r.serial !== serial);
    return lines;
  }
  const { data, error } = await client().rpc("admin_delete_participant", {
    p_serial: serial,
    p_apply: apply,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as MasterChangeLine[];
}

/**
 * シリアルを変更する(apply = true で反映)。
 * 新しいシリアルは表記をそろえてから使う。既にあるシリアルには変更できない
 * (同じ人をまとめるときは統合を使う)。
 */
export async function renameParticipant(
  from: string,
  to: string,
  apply: boolean,
): Promise<MasterChangeLine[]> {
  if (!supabase) {
    const target = normalizeSerial(to);
    if (mockMaster().some((r) => r.serial === target)) {
      return [{ level: "error", message: `シリアル「${target}」は既にあります。` }];
    }
    if (apply) {
      mockRows = mockMaster().map((r) =>
        r.serial === from ? { ...r, serial: target } : r,
      );
    }
    return [{ level: "info", message: `${from} を ${target} に変更します(mock)。` }];
  }
  const { data, error } = await client().rpc("admin_rename_participant", {
    p_from: from,
    p_to: to,
    p_apply: apply,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as MasterChangeLine[];
}

/** 祭りごとの名簿の登録(名前・ニックネームは祭りごとに持っている) */
export interface MasterRegistration {
  /** festival_participants.id */
  id: string;
  festivalName: string;
  name: string;
  nickname: string;
}

export async function listRegistrations(
  serial: string,
): Promise<MasterRegistration[]> {
  if (!supabase) return mockRegistrations(serial);
  const { data, error } = await client()
    .from("festival_participants")
    .select("id, festival_id, name, nickname")
    .eq("serial", serial);
  if (error) throw error;
  const rows = (data ?? []) as {
    id: string;
    festival_id: string;
    name: string;
    nickname: string;
  }[];
  if (rows.length === 0) return [];
  const { data: festivals, error: festivalError } = await client()
    .from("festivals")
    .select("id, name")
    .in("id", rows.map((r) => r.festival_id));
  if (festivalError) throw festivalError;
  const nameById = new Map(
    ((festivals ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]),
  );
  return rows
    .map((r) => ({
      id: r.id,
      festivalName: nameById.get(r.festival_id) ?? "",
      name: r.name,
      nickname: r.nickname,
    }))
    .sort((a, b) => a.festivalName.localeCompare(b.festivalName, "ja"));
}

/** 名簿の名前・ニックネームを書き換える(変わったものだけを渡す) */
export async function updateRegistrations(
  serial: string,
  changed: MasterRegistration[],
): Promise<void> {
  if (!supabase) {
    const last = changed[changed.length - 1];
    if (last) {
      mockRows = mockMaster().map((r) =>
        r.serial === serial ? { ...r, name: last.name, nickname: last.nickname } : r,
      );
    }
    return;
  }
  for (const r of changed) {
    await updateParticipant(r.id, r.name, r.nickname);
  }
}

export interface NewParticipantInput {
  serial: string;
  /** 名簿にも載せる祭り。null ならマスタだけ(名前は付かない) */
  festival: { id: string; name: string } | null;
  name: string;
  nickname: string;
  /** 名簿に載せるときの役職。null なら踊り子一般 */
  roleId: string | null;
  /** 名簿に載せないときの呼び名(マスタのニックネーム。空なら付けない) */
  masterNickname?: string;
}

/**
 * マスタに無い人を1人追加する。祭りを選んだら、その祭りの名簿にも載せる
 * (名前・ニックネームは名簿が持つため)。
 * 既にあるシリアルは追加しない(同じ人なら「編集」、名簿は祭りの「参加者」で)。
 */
export async function addParticipant(input: NewParticipantInput): Promise<string> {
  const serial = normalizeSerial(input.serial);
  if (serial === "") throw new Error("シリアルを入力してください。");
  if (!supabase) {
    if (mockMaster().some((r) => r.serial === serial)) {
      throw new Error(`シリアル「${serial}」は既にあります。`);
    }
    mockRows = [
      ...mockMaster(),
      {
        serial,
        name: input.festival ? input.name : input.masterNickname?.trim() || null,
        nickname: input.festival ? input.nickname : input.masterNickname?.trim() || null,
        festivalNames: input.festival ? [input.festival.name] : [],
        sheetNames: [],
        attendanceCount: 0,
        propCount: 0,
        transferCount: 0,
        pushCount: 0,
        lastSeenAt: null,
      },
    ];
    return serial;
  }

  // 一覧を開いた後に誰かが足していないか、追加の直前にも確かめる
  const { data: existing, error: findError } = await client()
    .from("participants")
    .select("serial")
    .eq("serial", serial)
    .maybeSingle();
  if (findError) throw findError;
  if (existing) throw new Error(`シリアル「${serial}」は既にあります。`);

  if (input.festival) {
    await createParticipant(
      input.festival.id,
      { serial, name: input.name, nickname: input.nickname },
      input.roleId ? [input.roleId] : [],
    );
  } else {
    const nickname = input.masterNickname?.trim() ?? "";
    const { error } = await client()
      .from("participants")
      .insert(nickname ? { serial, nickname } : { serial });
    if (error) throw error;
  }
  return serial;
}

/**
 * 踊り子マスタのニックネーム(どの名簿にも載っていない人の呼び名)を保存する。
 * 空にすると消す。名簿に載っている人は名簿の名前が優先される。
 */
export async function updateMasterNickname(serial: string, nickname: string): Promise<void> {
  const value = nickname.trim();
  if (!supabase) {
    mockRows = mockMaster().map((r) =>
      r.serial === serial && r.festivalNames.length === 0
        ? { ...r, name: value || null, nickname: value || null }
        : r,
    );
    return;
  }
  const { error } = await client()
    .from("participants")
    .update({ nickname: value || null })
    .eq("serial", serial);
  if (error) throw error;
}
