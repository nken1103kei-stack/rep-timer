import { category } from "./catalog";
import { cardioSeconds, setsOf, volumeOf } from "./stats";
import type { AppData, LogEntry } from "./types";

/** One record as a spreadsheet row (see docs/spreadsheet-sync.md): weights in kg, the day as the app counts it. */
export type SheetRow = {
  id: string;
  at: number;
  day: string;
  name: string;
  category: string;
  weightKg: number;
  reps: number;
  sets: number;
  volumeKg: number;
  cardioMin: number;
};

/** Apps Script web app URLs only, so the server never posts records anywhere else. */
export const SHEET_URL = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;

/** Japan time, with the day changing at 4:00 like the app's menu list. */
const DAY_SHIFT_MS = (9 - 4) * 3600_000;
export const sheetDay = (at: number) => new Date(at + DAY_SHIFT_MS).toISOString().slice(0, 10);

const round1 = (n: number) => Math.round(n * 10) / 10;

export function toSheetRow(log: LogEntry): SheetRow {
  const id = log.category ?? "other";
  const like = { ...log, category: id };
  const cardio = id === "cardio";
  return {
    id: log.id,
    at: log.at,
    day: sheetDay(log.at),
    name: log.name ?? "",
    category: category(id).label,
    weightKg: cardio ? 0 : Math.max(...setsOf(like).map((s) => s.weight)),
    reps: cardio ? 0 : log.reps,
    sets: log.sets,
    volumeKg: round1(volumeOf(like)),
    cardioMin: cardio ? round1(cardioSeconds(like) / 60) : 0,
  };
}

/** What changed between the stored copy and the new one: new or edited records, and newly deleted ids. */
export function sheetDiff(before: Pick<AppData, "logs" | "deletedLogs"> | null, after: Pick<AppData, "logs" | "deletedLogs">) {
  const old = new Map((before?.logs ?? []).map((l) => [l.id, JSON.stringify(l)]));
  const upserts = (after.logs ?? []).filter((l) => old.get(l.id) !== JSON.stringify(l)).map(toSheetRow);
  const wasDeleted = new Set(before?.deletedLogs ?? []);
  const deletes = (after.deletedLogs ?? []).filter((id) => !wasDeleted.has(id));
  return { upserts, deletes };
}

/** The tab REPS writes to, and its header row. */
export const SHEET_TAB = "筋トレ記録";
export const SHEET_HEAD = ["記録ID", "日時", "日付", "種目", "部位", "重量(kg)", "回数", "セット", "総挙上(kg)", "有酸素(分)"];

/** Japan time as the sheet reads a date and time, e.g. 2026/11/18 12:00. */
export const sheetTime = (at: number) => {
  const d = new Date(at + 9 * 3600_000).toISOString();
  return `${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}`;
};

/** One row's cells. Text that a sheet would read as a formula is kept as text. */
export function sheetCells(r: SheetRow): (string | number)[] {
  const text = (s: string) => (/^[=+\-@]/.test(s) ? `'${s}` : s);
  return [r.id, sheetTime(r.at), r.day, text(r.name), r.category, r.weightKg, r.reps, r.sets, r.volumeKg, r.cardioMin];
}

/** Every record as CSV for =IMPORTDATA(...), oldest first. */
const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows: (string | number)[][]) => rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function sheetCsv(logs: LogEntry[]): string {
  const rows = [...logs].sort((a, b) => a.at - b.at).map(toSheetRow);
  return toCsv([SHEET_HEAD, ...rows.map((r) => [r.id, sheetTime(r.at), r.day, r.name, r.category, r.weightKg, r.reps, r.sets, r.volumeKg, r.cardioMin])]);
}

/** Body parts in the daily summary, in the order a sheet shows them. */
export const DAILY_PARTS = ["胸", "背中", "肩", "腕", "脚", "腹筋", "その他"];
/**
 * The header of the daily summary. PFC sheets look 日付 and セット数 up by name within the first five columns,
 * so those two stay at the front.
 */
export const DAILY_HEAD = ["日付", "セット数", ...DAILY_PARTS, "有酸素分", "総挙上量kg"];

/**
 * One row per training day for the link URL (=IMPORTDATA), oldest first: total strength sets, sets per body part
 * (for a heatmap), cardio minutes and total volume. A day with cardio only has 0 sets, so a sheet can tell strength days apart.
 */
export function sheetDailyCsv(logs: LogEntry[]): string {
  const days = new Map<string, { sets: number; parts: number[]; volume: number; cardio: number }>();
  for (const r of logs.map(toSheetRow)) {
    const d = days.get(r.day) ?? { sets: 0, parts: DAILY_PARTS.map(() => 0), volume: 0, cardio: 0 };
    if (r.category === "有酸素") d.cardio += r.cardioMin;
    else {
      d.sets += r.sets;
      d.volume += r.volumeKg;
      const i = DAILY_PARTS.indexOf(r.category);
      d.parts[i === -1 ? DAILY_PARTS.length - 1 : i] += r.sets;
    }
    days.set(r.day, d);
  }
  const rows = [...days].sort(([a], [b]) => (a < b ? -1 : 1)); // oldest first, the order they were recorded
  return toCsv([DAILY_HEAD, ...rows.map(([day, d]) => [day, d.sets, ...d.parts, round1(d.cardio), Math.round(d.volume)])]);
}
