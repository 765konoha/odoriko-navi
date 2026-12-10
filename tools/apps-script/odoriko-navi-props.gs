/**
 * 踊り子ナビ 小道具連携(小道具担当のスプレッドシートに貼るスクリプト)
 *
 * 「2026」シートの上部の操作欄から、踊り子ナビへ申請する。
 * 申請は踊り子ナビの管理画面(小道具管理)で、小道具ごとに選んで承認したときに反映される。
 *   ① 持ち主・状態を反映   … 読む範囲(D列。ふだんは「最新」)までで、一番右に書かれた人を持ち主にする
 *   ② 当日の持ち帰りを反映 … 対象日(D列)のお祭りの持ち帰りを、その日の受け渡し予定にする
 * 操作欄のチェックボックス「まず確認」「よければ申請」で動く(PC・スマホ共通)。
 * PC はメニュー「踊り子ナビ」からも実行できる(確認のポップアップが出る)。
 *
 * どのセルを誰と読むかは、踊り子ナビ側(Edge Function props-sheet-sync)が決める。
 * このスクリプトはシートを丸ごと送り、返ってきた結果を表示するだけ。
 * 設計: https://github.com/765konoha/odoriko-navi/blob/main/docs/PROPS_SHEET_SYNC.md
 *
 * 最初に1回: メニュー「踊り子ナビ」→「（管理者用）初期設定」(合言葉の登録とスマホ用の仕組みの有効化)
 */

// 踊り子ナビの受付口。貼り付けるときに、Supabase のプロジェクトの値に置き換える
// (どちらもアプリに含まれている公開の値。合言葉は初期設定でスクリプト プロパティに入れる)
const ENDPOINT = 'https://<プロジェクトID>.supabase.co/functions/v1/props-sheet-sync';
const PUBLISHABLE_KEY = 'sb_publishable_...';

const ALIAS_SHEET = '名前対応表';
// 操作欄はC列の見出しの先頭で探す(以前の見出しでも動くようにしておく)
const LABELS_HOLDERS = ['①', '■保有者・状態を更新'];
const LABELS_HANDOVERS = ['②', '■受け渡し予定を反映'];
// 読む範囲の選択肢の先頭。今日までに終わったお祭り(とそのリレー列)までを読む
const CHOICE_LATEST = '最新（終わったお祭りまで）';
const LABEL_RESULT = '結果';
const LABEL_HEADER = 'お祭り・イベント';
const LABEL_DATE = '日付';
// 操作欄の列(1 始まり): C=見出し D=入力 E=入力の説明 G=「まず確認」 I=「よければ申請」
const COL_LABEL = 3;
const COL_INPUT = 4;
const COL_CONFIRM = 7;
const COL_APPLY = 9;
const SEARCH_ROWS = 12;

// ---------- メニュー ----------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('踊り子ナビ')
    .addItem('① 今の持ち主・状態を確認・申請', 'runHoldersFromButton')
    .addItem('② お祭り当日の持ち帰りを確認・申請', 'runHandoversFromButton')
    .addSeparator()
    .addItem('（管理者用）読む範囲の選択肢を作り直す', 'refreshColumnChoices')
    .addItem('（管理者用）初期設定', 'setup')
    .addToUi();
  try {
    refreshAllColumnChoices_();
  } catch (e) {
    // 操作欄がまだ無いシートでは何もしない
  }
}

/**
 * 合言葉の登録と、スマホ用(チェックボックス)の仕組みの有効化。
 * 合言葉を空欄のままにすると新しく作って表示する(Supabase の Secrets に
 * PROPS_SYNC_TOKEN として同じ値を登録する)。チャットなどに貼らずに済むように。
 */
function setup() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const has = !!props.getProperty('SYNC_TOKEN');
  const res = ui.prompt(
    '初期設定',
    '管理者用の設定です。わからない場合は「キャンセル」を押してください。\n\n' +
      '踊り子ナビの合言葉（PROPS_SYNC_TOKEN と同じ値）を入力してください。\n' +
      (has ? '設定済みの合言葉を変えない場合は、空欄のまま OK。' : '空欄のまま OK を押すと、新しく作って表示します。'),
    ui.ButtonSet.OK_CANCEL,
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  let token = res.getResponseText().trim();
  let created = false;
  if (!token && !has) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    created = true;
  }
  if (token) props.setProperty('SYNC_TOKEN', token);

  const ss = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'onEditInstalled')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('onEditInstalled').forSpreadsheet(ss).onEdit().create();
  refreshAllColumnChoices_();
  ui.alert(
    created
      ? '初期設定が終わりました。\n\n次の合言葉を、Supabase の Edge Functions → Secrets に PROPS_SYNC_TOKEN として登録してください（この画面を閉じると再表示できません）。\n\n' + token
      : '初期設定が終わりました。スマホのチェックボックスからも実行できます。',
  );
}

// ---------- PC(メニュー。関数名は以前の図形ボタンの割り当てと同じまま) ----------

function runHoldersFromButton() {
  runWithDialog_('holders');
}

function runHandoversFromButton() {
  runWithDialog_('handovers');
}

function runWithDialog_(action) {
  const ui = SpreadsheetApp.getUi();
  const sheet = targetSheet_();
  const preview = callSync_(sheet, action, false);
  writeResult_(sheet, preview, '確認');
  if (!preview.ok || (preview.changes || []).length === 0) {
    ui.alert(preview.message);
    return;
  }
  const question = (preview.errors || []).length > 0
    ? 'エラーの小道具を除いて、アプリに申請しますか？\n（アプリの「小道具管理」で承認されると反映されます）'
    : 'アプリに申請しますか？\n（アプリの「小道具管理」で承認されると反映されます）';
  const answer = ui.alert('踊り子ナビ', preview.message + '\n\n' + question, ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  const result = callSync_(sheet, action, true);
  writeResult_(sheet, result, '申請');
  ui.alert(afterApplyMessage_(result));
}

/**
 * 申請した後のポップアップ。中身は確認のときに見たので、件数だけにする
 * (全文は結果欄に残る)。
 */
function afterApplyMessage_(result) {
  if (!result.ok) return result.message;
  const head = String(result.message || '').split('\n\n')[0];
  const errors = (result.errors || []).length;
  return head + (errors > 0
    ? '\n\nエラーの ' + errors + ' 件は申請に入っていません。シートを直したら、もう一度実行してください。'
    : '');
}

// ---------- スマホ(チェックボックス) ----------

function onEditInstalled(e) {
  const range = e && e.range;
  if (!range || range.getNumRows() !== 1 || range.getNumColumns() !== 1) return;
  const sheet = range.getSheet();
  const col = range.getColumn();
  if (col !== COL_CONFIRM && col !== COL_APPLY) return;
  if (range.getValue() !== true) return;
  const rows = controlRows_(sheet);
  if (!rows) return;
  const action = range.getRow() === rows.holders
    ? 'holders'
    : range.getRow() === rows.handovers ? 'handovers' : null;
  if (!action) return;

  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) return;
  try {
    const apply = col === COL_APPLY;
    writeResult_(sheet, { ok: true, message: '実行中…' }, '');
    const result = callSync_(sheet, action, apply);
    writeResult_(sheet, result, apply ? '申請' : '確認');
  } finally {
    range.setValue(false);
    lock.releaseLock();
  }
}

// ---------- 送信 ----------

function callSync_(sheet, action, apply) {
  try {
    const token = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
    if (!token) {
      return { ok: false, message: 'まだ初期設定がされていません。管理者に連絡してください（管理者は PC でメニュー「踊り子ナビ」→「（管理者用）初期設定」）。' };
    }
    const rows = controlRows_(sheet);
    if (!rows) {
      return { ok: false, message: 'このシートには操作欄がありません。操作欄のあるシート（「2026」など）で実行してください。' };
    }

    const body = {
      action: action,
      apply: apply,
      grid: readGrid_(sheet),
      year: Number(sheet.getName()) || undefined,
      aliases: readAliases_(),
    };
    if (action === 'holders') {
      const choice = String(sheet.getRange(rows.holders, COL_INPUT).getDisplayValue()).trim();
      if (choice === '' || choice.indexOf('最新') === 0) {
        body.baseColumn = latestBaseColumn_(sheet);
      } else {
        const m = choice.match(/^([A-Za-zＡ-Ｚａ-ｚ]+)列/);
        if (!m) return { ok: false, message: '①の右のセルで、読む範囲（ふだんは「最新」）を選んでください。' };
        body.baseColumn = m[1];
      }
    } else {
      const value = sheet.getRange(rows.handovers, COL_INPUT).getValue();
      if (!(value instanceof Date)) {
        return { ok: false, message: '②の右のセルに、お祭りの日（複数日なら最終日）を入れてください。' };
      }
      body.targetDate = Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd');
      body.year = value.getFullYear();
    }

    const res = UrlFetchApp.fetch(ENDPOINT, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        apikey: PUBLISHABLE_KEY,
        Authorization: 'Bearer ' + PUBLISHABLE_KEY,
        'x-sync-token': token,
      },
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
    });
    try {
      return JSON.parse(res.getContentText());
    } catch (err) {
      return { ok: false, message: '踊り子ナビから想定外の応答がありました（HTTP ' + res.getResponseCode() + '）。' };
    }
  } catch (err) {
    return { ok: false, message: '踊り子ナビに接続できませんでした。時間をおいてもう一度お試しください。' };
  }
}

/**
 * 実行するシート。メニューを使ったときに開いているシート。
 * 年が変わって「2027」シートを足しても、開いているシートの操作欄で動く。
 */
function targetSheet_() {
  return SpreadsheetApp.getActiveSheet();
}

/** 操作欄の行番号 */
function controlRows_(sheet) {
  if (sheet.getMaxColumns() < COL_APPLY || sheet.getMaxRows() < 3) return null;
  const labels = sheet
    .getRange(1, COL_LABEL, Math.min(SEARCH_ROWS, sheet.getMaxRows()), 1)
    .getDisplayValues();
  const find = (prefix) => {
    const i = labels.findIndex((r) => String(r[0]).trim().indexOf(prefix) === 0);
    return i >= 0 ? i + 1 : null;
  };
  const findAny = (prefixes) =>
    prefixes.map(find).filter((r) => r != null)[0] || null;
  const holders = findAny(LABELS_HOLDERS);
  const handovers = findAny(LABELS_HANDOVERS);
  const result = find(LABEL_RESULT);
  return holders && handovers && result ? { holders: holders, handovers: handovers, result: result } : null;
}

/** シートを丸ごと文字の表にする(日付は yyyy-MM-dd) */
function readGrid_(sheet) {
  const range = sheet.getDataRange();
  const values = range.getValues();
  const display = range.getDisplayValues();
  return values.map((row, r) =>
    row.map((v, c) =>
      v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : display[r][c],
    ),
  );
}

/** 名前対応表(A列: スプシでの名前、B列: シリアル。1行目は見出し) */
function readAliases_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(ALIAS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet
    .getRange(2, 1, sheet.getLastRow() - 1, 2)
    .getDisplayValues()
    .filter((r) => String(r[0]).trim() && String(r[1]).trim());
}

/**
 * 結果欄に書く。欄は1行分の高さなので、1行目に要約を置き、全文はその下に続ける
 * (セルを選ぶと全文が読める)。
 */
function writeResult_(sheet, result, how) {
  const rows = controlRows_(sheet);
  if (!rows) return;
  const message = String((result && result.message) || '');
  let text = message;
  if (how) {
    const stamp = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'M/d HH:mm');
    const errors = (result.errors || []).length;
    const changes = (result.changes || []).length;
    const summary = !result.ok
      ? message.split('\n')[0]
      : how === '申請'
        ? (changes > 0 ? '申請しました（アプリでの承認待ち）' : '申請するものはありません')
          + (errors > 0 ? '　エラーの ' + errors + ' 件は申請に入っていません' : '')
        : errors === 0 && changes === 0
          ? '確認：反映が必要なものはありません'
          : '確認：' + [
              errors > 0 ? 'エラー ' + errors + ' 件' : '',
              changes > 0 ? '申請できるもの ' + changes + ' 件' : '',
            ].filter(String).join('・');
    text = stamp + ' ' + summary + '　→ セルを選ぶと全文\n\n' + message;
  }
  sheet.getRange(rows.result, COL_INPUT).setValue(text.slice(0, 5000));
}

// ---------- 読む範囲の選択肢 ----------

/** 操作欄のあるすべてのシートで、読む範囲の選択肢を作り直す */
function refreshAllColumnChoices_() {
  SpreadsheetApp.getActive().getSheets().forEach((s) => {
    try {
      refreshColumnChoicesOf_(s);
    } catch (e) {
      // 操作欄の無いシートなどは飛ばす
    }
  });
}

/** メニューから: 開いているシートの選択肢を作り直す */
function refreshColumnChoices() {
  refreshColumnChoicesOf_(targetSheet_());
}

/** 「AO列 原宿 リレー 8/29・30」のような選択肢を見出しから作る */
function refreshColumnChoicesOf_(sheet) {
  const rows = controlRows_(sheet);
  if (!rows) return;
  const grid = sheet.getDataRange().getDisplayValues();
  const labelRow = (label) =>
    grid.findIndex((r) => String(r[COL_LABEL - 1]).replace(/\s+/g, '') === label);
  const headerRow = labelRow(LABEL_HEADER);
  if (headerRow < 0) return;
  const dateRow = labelRow(LABEL_DATE);
  const header = grid[headerRow];
  let end = header.findIndex((h) => String(h).replace(/\s+/g, '') === '現在の保管者');
  if (end < 0) end = header.length;

  const choices = [];
  let event = '';
  let date = '';
  for (let c = 3; c < end; c++) {
    const h = String(header[c]).replace(/\s+/g, ' ').trim();
    const isRelay = h.indexOf('リレー') === 0 || h === '';
    if (!isRelay) {
      event = h;
      date = dateRow >= 0 ? String(grid[dateRow][c]).trim() : '';
    }
    const name = isRelay ? event + ' ' + (h || 'リレー') : event;
    choices.push(columnLetter_(c) + '列 ' + name + (date ? ' ' + date : ''));
  }
  const rule = SpreadsheetApp.newDataValidation()
    .requireValueInList([CHOICE_LATEST].concat(choices.reverse()), true)
    .setAllowInvalid(false)
    .build();
  sheet.getRange(rows.holders, COL_INPUT).setDataValidation(rule);
}

/**
 * 「最新」のときの読む範囲: 今日までに終わった最後のお祭りの、リレー列の最後まで。
 * 日付が無い列(「光が丘」など)は並び順で判断する。
 */
function latestBaseColumn_(sheet) {
  const range = sheet.getDataRange();
  const display = range.getDisplayValues();
  const values = range.getValues();
  const labelRow = (label) =>
    display.findIndex((r) => String(r[COL_LABEL - 1]).replace(/\s+/g, '') === label);
  const headerRow = labelRow(LABEL_HEADER);
  const dateRow = labelRow(LABEL_DATE);
  const header = headerRow >= 0 ? display[headerRow] : [];
  let end = header.findIndex((h) => String(h).replace(/\s+/g, '') === '現在の保管者');
  if (end < 0) end = header.length;
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');

  const events = [];
  for (let c = 3; c < end; c++) {
    const h = String(header[c]).replace(/\s+/g, '');
    if (h === '' || h.indexOf('リレー') === 0) continue;
    const v = dateRow >= 0 ? values[dateRow][c] : '';
    events.push({ col: c, date: v instanceof Date ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : null });
  }
  let last = -1;
  events.forEach((e, i) => {
    if (e.date && e.date <= today) last = i;
  });
  if (last < 0) return columnLetter_(3);
  const next = events[last + 1];
  return columnLetter_((next ? next.col : end) - 1);
}

function columnLetter_(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
