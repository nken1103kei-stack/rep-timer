import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, AnimatePresence, motion, useMotionValue } from "motion/react";
import { Check, Crown, Download, Lock, LogOut, Pencil, Play, Sheet as SheetIcon, StickyNote, Trash2, Upload } from "lucide-react";
import { DEFAULT_REST, uid, useStore } from "../lib/store";
import { exportCsv, importCsv } from "../lib/csv";
import { CATEGORIES, DEFAULT_TEMPLATE, fromUnit, type CategoryId } from "../lib/catalog";
import { cardioSeconds, formatDate, formatMinSec, formatSet, formatVolume, formatWeight, setsOf, volumeOf } from "../lib/stats";
import { cardioPlan, initialRecord, recordFeedback, SET_TYPE, toLog, type RecordForm } from "../lib/record";
import { showToast } from "../lib/toast";
import {
  getSheetFeed,
  getSheetLink,
  googleSheetsToken,
  makeSheetFeed,
  removeSheetLink,
  resendToSheet,
  saveSheetLink,
  selectGoogleSheet,
  signInWithGoogle,
  signOut,
  startGoogleSheets,
  stopSheetFeed,
  takeSheetsReturn,
  usePro,
  useSession,
  type SheetLinkStatus,
} from "../lib/sync";
import { pickSpreadsheet } from "../lib/picker";
import { buildSegments, formatDuration, formatTempo, totalMs, tutOf, type Tempo, type TimerKind } from "../lib/timer";
import type { Exercise, LogEntry, Preset, SetEntry } from "../lib/types";
import { haptic } from "../lib/feedback";
import { CardioFields, CategoryBadge, NumberInput, PrimaryButton, revealField, SetFields, SetRows, Sheet, spring, Stepper } from "./ui";
import { openProSheet, ProBadge, ProLock, useProGate } from "./Pro";
import { newRest, RestBanner, type RestRun } from "./RestTimer";
import { E1rmChart } from "./Charts";
import { e1rmSeries, logsOfExercise, type ExerciseHistory } from "../lib/analytics";
import { coachFirst } from "../lib/coach";
import type { ProFeature } from "../lib/proSheet";

const inputClass =
  "glass h-13 w-full rounded-2xl px-4 text-base font-semibold outline-none placeholder:text-slate-400 focus:outline-2 focus:outline-accent";

export function MenuEditor({ open, id, onClose }: { open: boolean; id: string | null; onClose: () => void }) {
  const existing = useStore((s) => s.exercises.find((e) => e.id === id));
  const addExercise = useStore((s) => s.addExercise);
  const updateExercise = useStore((s) => s.updateExercise);
  const [form, setForm] = useState<Omit<Exercise, "id">>({ ...DEFAULT_TEMPLATE("other"), category: "other" });

  useEffect(() => {
    if (!open) return;
    setForm(existing ? { ...existing } : { ...DEFAULT_TEMPLATE("other"), category: "other" });
  }, [open, existing]);

  const setCategory = (next: CategoryId) => {
    // Switching into or out of cardio swaps between minutes and weight/reps/sets.
    const crossing = (next === "cardio") !== (form.category === "cardio");
    setForm({ ...form, ...(crossing ? { ...DEFAULT_TEMPLATE(next), detail: undefined, workSec: undefined, restSec: undefined } : {}), name: form.name, category: next });
  };

  const save = () => {
    const name = form.name.trim();
    if (!name) return;
    const memo = form.memo?.trim() || undefined;
    if (existing) updateExercise(existing.id, { ...form, name, memo });
    else addExercise({ ...form, name, memo });
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={existing ? "メニューを編集" : "メニューを追加"}
      testId="menu-editor"
      footer={
        <PrimaryButton onClick={save} disabled={!form.name.trim()} testId="menu-save">
          {existing ? "保存" : "メニューに追加"}
        </PrimaryButton>
      }
    >
      <div className="space-y-3 pt-1 pb-2">
        <input
          autoFocus={!existing}
          className={inputClass}
          placeholder="種目名"
          aria-label="種目名"
          value={form.name}
          maxLength={40}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="部位">
          {CATEGORIES.map((c) => {
            const active = form.category === c.id;
            return (
              <motion.button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid="category-option"
                data-cat={c.id}
                whileTap={{ scale: 0.9 }}
                onClick={() => setCategory(c.id)}
                className="relative flex h-10 items-center justify-center gap-1.5 rounded-xl text-sm font-bold"
                style={{ color: active ? "#fff" : "#0b0c0f" }}
              >
                {active ? (
                  <motion.span layoutId="category-pick" transition={spring} className="absolute inset-0 rounded-xl" style={{ background: c.color }} />
                ) : (
                  <span className="absolute inset-0 rounded-xl bg-white/70" />
                )}
                <span className="relative size-2 rounded-full" style={{ background: active ? "#fff" : c.color }} />
                <span className="relative">{c.label}</span>
              </motion.button>
            );
          })}
        </div>
        {form.category === "cardio" ? (
          <SetFields category={form.category} form={form} onChange={(f) => setForm({ ...form, ...f })} />
        ) : (
          <SetRows
            sets={setsOf(form)}
            onChange={(sets) => setForm({ ...form, weight: sets[0].weight, reps: sets[0].reps, sets: sets.length, detail: sets })}
          />
        )}
      </div>
    </Sheet>
  );
}

export function LogSheet({
  id,
  onClose,
  onEdit,
  onStart,
}: {
  id: string | null;
  onClose: () => void;
  onEdit: (id: string) => void;
  /** Cardio: runs the menu's timer, which records what was done when it ends. */
  onStart: (id: string) => void;
}) {
  const exercise = useStore((s) => s.exercises.find((e) => e.id === id));
  const logs = useStore((s) => s.logs);
  const unit = useStore((s) => s.unit);
  const addLog = useStore((s) => s.addLog);
  const updateExercise = useStore((s) => s.updateExercise);
  const [form, setForm] = useState<RecordForm>({ sets: [], cardio: { reps: 0, rest: 0, sets: 1 } });
  const [saved, setSaved] = useState(false);
  const [rest, setRest] = useState<RestRun | null>(null);
  const restTimes = useStore((s) => s.restTimes) ?? DEFAULT_REST;
  const gate = useProGate();

  useEffect(() => {
    if (exercise) setForm(initialRecord(exercise, logsOfExercise(logs, exercise)[0]));
    setSaved(false);
    setRest(null);
    // Only reset when a different menu is opened, not after each record.
  }, [id]);

  const history = exercise ? logsOfExercise(logs, exercise) : [];
  const cardio = exercise?.category === "cardio";
  const typed = history.map((l) => ({ ...l, category: exercise?.category ?? "other" }) as const);
  const best = typed.reduce((m, l) => Math.max(m, ...setsOf(l).map((x) => x.weight)), 0);
  const volume = typed.reduce((sum, l) => sum + volumeOf(l), 0);

  return (
    <Sheet
      open={!!exercise}
      onClose={onClose}
      testId="log-sheet"
      title={
        exercise && (
          <div className="flex items-center gap-2">
            <CategoryBadge id={exercise.category} />
            <span className="flex-1 truncate">{exercise.name}</span>
            <motion.button
              type="button"
              whileTap={{ scale: 0.85 }}
              aria-label="メニューを編集"
              data-testid="log-edit"
              onClick={() => onEdit(exercise.id)}
              className="glass grid size-9 place-items-center rounded-full"
            >
              <Pencil size={15} />
            </motion.button>
          </div>
        )
      }
    >
      {exercise && (
        <div className="space-y-3 pt-1">
          <AnimatePresence>
            {rest && (
              <RestBanner
                key={rest.id}
                run={rest}
                unit={unit}
                onChange={setRest}
                onDone={() => setRest(null)}
              />
            )}
          </AnimatePresence>
          <div className="grid grid-cols-3 gap-2">
            {cardio ? (
              <Stat label="最長" value={history.length ? formatMinSec(Math.max(...typed.map(cardioSeconds))) : "–"} />
            ) : (
              <Stat label="ベスト" value={best ? formatWeight(best, unit) : "–"} />
            )}
            <Stat label="記録" value={`${history.length}`} />
            {cardio ? (
              <Stat label="合計時間" value={history.length ? formatMinSec(typed.reduce((m, l) => m + cardioSeconds(l), 0)) : "–"} />
            ) : (
              <Stat label="総ボリューム" value={volume ? formatVolume(volume, unit) : "–"} />
            )}
          </div>
          <MemoField value={exercise.memo ?? ""} onChange={(memo) => updateExercise(exercise.id, { memo: memo || undefined })} />
          {!cardio && (
            <ProLock label="推定1RMグラフは Pro で使えます" testId="e1rm-lock" feature="e1rm">
              <E1rmChart points={e1rmSeries(history, exercise.category)} unit={unit} />
            </ProLock>
          )}
          {cardio ? (
            <CardioFields
              value={form.cardio}
              onChange={(c) => {
                setForm({ ...form, cardio: c });
                updateExercise(exercise.id, cardioPlan(c));
              }}
            />
          ) : (
            <>
              {history[0] && <PreviousRecord log={history[0]} text={formatSet({ ...history[0], category: exercise.category }, unit)} sets={form.sets} onChange={(sets) => setForm({ ...form, sets })} />}
              <SetRows
              sets={form.sets}
              onChange={(sets) => setForm({ ...form, sets })}
              resting={rest?.next ? rest.next.index - 1 : rest ? form.sets.length - 1 : null}
              onRest={(i, el) =>
                gate(
                  () => {
                  // Opens ready, not running: the time can be set before tapping スタート.
                  const type = form.sets[i].type ?? "N";
                  setRest(newRest(type, restTimes[type], form.sets[i + 1] ? { index: i + 1, set: form.sets[i + 1] } : null));
                  },
                  "rest",
                  el,
                )()
              }
              />
            </>
          )}
          {cardio && (
            <PrimaryButton testId="cardio-start" onClick={() => onStart(exercise.id)}>
              <Play size={18} fill="currentColor" /> タイマーを開始
            </PrimaryButton>
          )}
          <PrimaryButton
            testId="log-save"
            tone={cardio ? "ghost" : saved ? "ink" : "accent"}
            onClick={() => {
              const draft = toLog(exercise, form);
              const note = recordFeedback(history, draft, exercise.category, unit);
              addLog(draft);
              if (note) showToast({ text: note });
              setSaved(true);
              setTimeout(() => setSaved(false), 1200);
            }}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={String(saved)}
                initial={{ y: 12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -12, opacity: 0 }}
                className="flex items-center gap-2"
              >
                {saved ? (
                  <>
                    <Check size={18} strokeWidth={3} /> 記録しました
                  </>
                ) : cardio ? (
                  "タイマーを使わずに記録"
                ) : (
                  "記録する"
                )}
              </motion.span>
            </AnimatePresence>
          </PrimaryButton>

          <div className="pt-2">
            <div className="mb-2 text-xs font-bold tracking-wider text-mute">履歴</div>
            <ul className="space-y-2 pb-2" data-testid="log-history">
              <AnimatePresence initial={false}>
                {history.map((log) => (
                  <LogRow
                    key={log.id}
                    log={log}
                    text={formatSet({ ...log, category: exercise.category }, unit) + (log.tempo ? ` · TUT${tutOf(log.tempo, log.reps)}秒` : "")}
                  />
                ))}
              </AnimatePresence>
              {history.length === 0 && <li className="py-6 text-center text-sm text-mute">まだ記録はありません</li>}
            </ul>
          </div>
        </div>
      )}
    </Sheet>
  );
}

/** Last time's numbers next to today's, and one tap to add to every set: more weight or one more rep. */
function PreviousRecord({ log, text, sets, onChange }: { log: LogEntry; text: string; sets: SetEntry[]; onChange: (s: SetEntry[]) => void }) {
  const unit = useStore((s) => s.unit);
  const step = unit === "kg" ? 2.5 : fromUnit(5, "lb");
  const chip = "h-9 shrink-0 rounded-full bg-accent/10 px-3 font-display text-sm font-bold text-accent";
  return (
    <div className="glass flex items-center gap-2 rounded-2xl py-2 pr-2 pl-3" data-testid="prev-record">
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-bold tracking-wider text-mute">前回 {formatDate(log.at)}</div>
        <div className="truncate font-display text-sm font-bold">{text}</div>
      </div>
      <motion.button
        type="button"
        whileTap={{ scale: 0.9 }}
        className={chip}
        aria-label="全セットの重量を増やす"
        data-testid="bump-weight"
        onClick={() => {
          haptic(8);
          onChange(sets.map((s) => ({ ...s, weight: Math.round((s.weight + step) * 100) / 100 })));
        }}
      >
        +{unit === "kg" ? "2.5kg" : "5lbs"}
      </motion.button>
      <motion.button
        type="button"
        whileTap={{ scale: 0.9 }}
        className={chip}
        aria-label="全セットの回数を増やす"
        data-testid="bump-reps"
        onClick={() => {
          haptic(8);
          onChange(sets.map((s) => ({ ...s, reps: s.reps + 1 })));
        }}
      >
        +1回
      </motion.button>
    </div>
  );
}

/** One exercise's whole history and 1RM graph, also for exercises no longer in today's list. */
export function ExerciseHistorySheet({ history, onClose }: { history: ExerciseHistory | null; onClose: () => void }) {
  const unit = useStore((s) => s.unit);
  const shown = useRef(history);
  if (history) shown.current = history;
  const h = shown.current;
  const cardio = h?.category === "cardio";
  const best = h ? h.logs.reduce((m, l) => Math.max(m, ...setsOf(l).map((x) => x.weight)), 0) : 0;
  return (
    <Sheet
      open={!!history}
      onClose={onClose}
      above
      testId="history-sheet"
      title={
        h && (
          <div className="flex items-center gap-2">
            <CategoryBadge id={h.category} />
            <span className="flex-1 truncate">{h.name}</span>
          </div>
        )
      }
    >
      {h && (
        <div className="space-y-3 pt-1 pb-2">
          <div className="grid grid-cols-2 gap-2">
            {cardio ? (
              <Stat label="最長" value={formatMinSec(Math.max(...h.logs.map(cardioSeconds)))} />
            ) : (
              <Stat label="ベスト" value={best ? formatWeight(best, unit) : "–"} />
            )}
            <Stat label="記録" value={`${h.logs.length}`} />
          </div>
          {!cardio && (
            <ProLock label="推定1RMグラフは Pro で使えます" testId="e1rm-lock" feature="e1rm">
              <E1rmChart points={e1rmSeries(h.logs, h.category)} unit={unit} />
            </ProLock>
          )}
          <ul className="space-y-2" data-testid="log-history">
            <AnimatePresence initial={false}>
              {h.logs.map((log) => (
                <LogRow key={log.id} log={log} text={formatSet(log, unit) + (log.tempo ? ` · TUT${tutOf(log.tempo, log.reps)}秒` : "")} />
              ))}
            </AnimatePresence>
          </ul>
        </div>
      )}
    </Sheet>
  );
}

export const MEMO_MAX = 60;

/** One-line note for the day's menu (form cues, machine settings). It shows on the menu card and is not carried to the next day. */
function MemoField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="glass flex items-center gap-2 rounded-2xl px-3" data-testid="memo-field">
      <StickyNote size={16} className="shrink-0 text-mute" />
      <input
        value={value}
        maxLength={MEMO_MAX}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => revealField(e.currentTarget)}
        placeholder="一言メモ（フォームのコツなど）"
        aria-label="一言メモ"
        data-testid="memo-input"
        className="h-12 min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none placeholder:text-slate-400"
      />
      {value && <span className="shrink-0 font-display text-[11px] font-bold text-mute">{value.length}/{MEMO_MAX}</span>}
    </label>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass rounded-2xl px-3 py-2">
      <div className="text-[10px] font-bold tracking-wider text-mute">{label}</div>
      <div className={`font-display font-extrabold whitespace-nowrap italic ${value.length > 6 ? "text-lg leading-8" : "text-2xl"}`}>{value}</div>
    </div>
  );
}

/** Swiping opens the row and shows 削除; tapping that deletes, with an undo in the toast. */
const LOG_REVEAL = 88;

function LogRow({ log, text }: { log: LogEntry; text: string }) {
  const x = useMotionValue(0);
  const [revealed, setRevealed] = useState(false);
  const reveal = (on: boolean) => {
    setRevealed(on);
    void animate(x, on ? -LOG_REVEAL : 0, spring);
  };
  return (
    <motion.li
      layout
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      className="relative"
      data-testid="log-row"
    >
      <div className="absolute inset-y-0 right-0 flex items-center">
        <button
          type="button"
          aria-label="この記録を削除"
          data-testid="log-delete"
          disabled={!revealed}
          onClick={() => {
            haptic([10, 30, 10]);
            useStore.getState().removeLog(log.id);
            showToast({ text: "記録を削除しました", undo: () => useStore.getState().restoreLog(log) });
          }}
          className="flex h-full w-20 flex-col items-center justify-center rounded-2xl bg-danger text-xs font-bold text-white"
        >
          <Trash2 size={18} /> 削除
        </button>
      </div>
      <motion.div
        style={{ x, touchAction: "pan-y" }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -LOG_REVEAL, right: 0 }}
        dragElastic={{ left: 0.2, right: 0 }}
        dragMomentum={false}
        onDragEnd={(_, info) => reveal(revealed ? info.offset.x < LOG_REVEAL / 2 : info.offset.x < -LOG_REVEAL / 2)}
        onTap={() => revealed && reveal(false)}
        className="relative flex items-center justify-between rounded-2xl bg-white px-4 py-3"
      >
        <span className="text-sm font-semibold text-mute">{formatDate(log.at)}</span>
        <span className="font-display text-lg font-bold">{text}</span>
      </motion.div>
    </motion.li>
  );
}

type PresetForm = Omit<Preset, "id"> & { kind: TimerKind; tempo: Tempo };

const BLANK: PresetForm = { name: "", kind: "interval", work: 30, rest: 15, rounds: 8, work2: 30, transition: 10, tempo: [3, 1, 2, 0], reps: 10, tempoStart: "top" };

const KINDS: { id: TimerKind; label: string; pro: boolean }[] = [
  { id: "interval", label: "インターバル", pro: false },
  { id: "superset", label: "スーパーセット", pro: true },
  { id: "tempo", label: "テンポ", pro: true },
];

export function PresetEditor({ open, id, onClose }: { open: boolean; id: string | null; onClose: () => void }) {
  const existing = useStore((s) => s.presets.find((p) => p.id === id));
  const canDelete = useStore((s) => s.presets.length > 1);
  const savePreset = useStore((s) => s.savePreset);
  const removePreset = useStore((s) => s.removePreset);
  const selectPreset = useStore((s) => s.selectPreset);
  const pro = usePro();
  const [form, setForm] = useState<PresetForm>(BLANK);

  useEffect(() => {
    if (!open) return;
    setForm(existing ? { ...BLANK, ...existing, kind: existing.kind ?? "interval", tempo: existing.tempo ?? BLANK.tempo } : BLANK);
  }, [open, existing]);

  const kind = form.kind;
  const valid = kind === "interval" ? form.work + form.rest > 0 : kind === "superset" ? form.work > 0 : (form.reps ?? 0) > 0 && form.tempo.some((t) => t > 0);
  const total = totalMs(buildSegments({ prepare: 0, ...form }));
  const setTempo = (i: number, v: number) => setForm({ ...form, tempo: form.tempo.map((t, j) => (j === i ? v : t)) as Tempo });

  const defaultName = () =>
    kind === "superset" ? "スーパーセット" : kind === "tempo" ? `テンポ ${formatTempo(form.tempo)}` : form.work === 0 ? "REST" : `${form.work}/${form.rest}`;

  return (
    <Sheet open={open} onClose={onClose} title={existing ? "タイマーを編集" : "タイマーを追加"} testId="preset-editor">
      <div className="space-y-3 pt-1">
        <input
          className={inputClass}
          placeholder="名前"
          aria-label="タイマー名"
          value={form.name}
          maxLength={16}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-900/5 p-1" role="radiogroup" aria-label="タイマーの種類">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="radio"
              aria-checked={kind === k.id}
              data-testid={`kind-${k.id}`}
              onClick={(e) => {
                haptic(8);
                const choose = () => setForm({ ...form, kind: k.id });
                if (!k.pro) choose();
                else if (!pro) openProSheet(k.id as ProFeature);
                else coachFirst(k.id as ProFeature, e.currentTarget, choose);
              }}
              className={`relative flex h-10 items-center justify-center gap-1 rounded-xl text-xs font-bold ${kind === k.id ? "text-white" : "text-ink"}`}
            >
              {kind === k.id && <motion.span layoutId="kind-pill" transition={spring} className="absolute inset-0 rounded-xl bg-ink" />}
              <span className="relative">{k.label}</span>
              {k.pro && (pro ? <Crown size={11} strokeWidth={3} className={`relative ${kind === k.id ? "text-[#ff9f0a]" : "text-accent"}`} /> : <Lock size={11} className="relative text-mute" />)}
            </button>
          ))}
        </div>

        {kind === "interval" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Stepper label="WORK" unit="秒" step={5} max={3600} value={form.work} onChange={(work) => setForm({ ...form, work })} testId="preset-work" />
              <Stepper label="REST" unit="秒" step={5} max={3600} value={form.rest} onChange={(rest) => setForm({ ...form, rest })} testId="preset-rest" />
            </div>
          </>
        )}
        {kind === "superset" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Stepper label="種目A" unit="秒" step={5} min={5} max={3600} value={form.work} onChange={(work) => setForm({ ...form, work })} testId="ss-a" />
              <Stepper label="種目B" unit="秒" step={5} min={5} max={3600} value={form.work2 ?? 30} onChange={(work2) => setForm({ ...form, work2 })} testId="ss-b" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stepper label="移動" unit="秒" step={5} max={600} value={form.transition ?? 0} onChange={(transition) => setForm({ ...form, transition })} testId="ss-move" />
              <Stepper label="本休憩" unit="秒" step={5} max={3600} value={form.rest} onChange={(rest) => setForm({ ...form, rest })} testId="ss-rest" />
            </div>
          </>
        )}
        {kind === "tempo" && (
          <>
            <div className="grid grid-cols-4 gap-2" data-testid="tempo-fields">
              {(["下ろす", "止める", "挙げる", "締める"] as const).map((label, i) => (
                <label key={label} className="glass flex flex-col items-center rounded-2xl py-2">
                  <span className="text-[10px] font-bold text-mute">{label}</span>
                  <NumberInput label={label} value={form.tempo[i]} max={20} onChange={(v) => setTempo(i, v)} className="text-3xl" />
                  <span className="text-[10px] font-semibold text-mute">秒</span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Stepper label="回数" min={1} max={50} value={form.reps ?? 10} onChange={(reps) => setForm({ ...form, reps })} testId="tempo-reps" />
              <Stepper label="セット間休憩" unit="秒" step={15} max={3600} value={form.rest} onChange={(rest) => setForm({ ...form, rest })} testId="tempo-rest" />
            </div>
            <div className="glass flex items-center justify-between rounded-2xl py-2 pr-2 pl-4">
              <span className="text-xs font-bold">開始位置</span>
              <div className="flex rounded-xl bg-slate-900/5 p-1" role="radiogroup" aria-label="開始位置">
                {(
                  [
                    ["top", "上から（スクワット等）"],
                    ["bottom", "下から（デッド等）"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={form.tempoStart === v}
                    onClick={() => setForm({ ...form, tempoStart: v })}
                    className={`h-8 rounded-lg px-2 text-[11px] font-bold ${form.tempoStart === v ? "bg-ink text-white" : "text-mute"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="text-center text-xs font-bold text-mute" data-testid="editor-tut">
              TUT {tutOf(form.tempo, form.reps ?? 10)}秒 / セット
            </div>
          </>
        )}

        <Stepper label="セット数" min={1} max={99} value={form.rounds} onChange={(rounds) => setForm({ ...form, rounds })} testId="preset-rounds" />
        <div className="text-center font-display text-sm font-semibold text-mute">TOTAL {formatDuration(total)}</div>
        <PrimaryButton
          testId="preset-save"
          disabled={!valid}
          onClick={() => {
            const name = form.name.trim() || defaultName();
            const base = { name, kind, work: form.work, rest: form.rest, rounds: form.rounds };
            const extra =
              kind === "superset"
                ? { work2: form.work2, transition: form.transition }
                : kind === "tempo"
                  ? { work: 0, tempo: form.tempo, reps: form.reps, tempoStart: form.tempoStart }
                  : {};
            selectPreset(savePreset({ ...base, ...extra, id: existing?.id }));
            onClose();
          }}
        >
          {existing ? "保存" : "追加"}
        </PrimaryButton>
        {existing && canDelete && (
          <div className="pb-2">
            <PrimaryButton
              tone="danger"
              testId="preset-delete"
              onClick={() => {
                removePreset(existing.id);
                showToast({ text: `${existing.name}を削除`, undo: () => useStore.getState().restorePreset(existing) });
                onClose();
              }}
            >
              <Trash2 size={16} /> 削除
            </PrimaryButton>
          </div>
        )}
      </div>
    </Sheet>
  );
}

type GoogleId = {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
};

let gisPromise: Promise<GoogleId> | null = null;
function loadGis(): Promise<GoogleId> {
  gisPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve((window as unknown as { google: GoogleId }).google);
    script.onerror = () => {
      gisPromise = null;
      reject(new Error("gis"));
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

export function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { clientId, user, status, syncedAt } = useSession();
  const buttonRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !clientId || user) return;
    setError(null);
    let cancelled = false;
    loadGis()
      .then((google) => {
        if (cancelled || !buttonRef.current) return;
        google.accounts.id.initialize({
          client_id: clientId,
          ux_mode: "popup",
          callback: ({ credential }) => {
            signInWithGoogle(credential).catch(() => setError("ログインに失敗しました"));
          },
        });
        google.accounts.id.renderButton(buttonRef.current, {
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          locale: "ja",
          width: 300,
        });
      })
      .catch(() => setError("Googleに接続できません"));
    return () => {
      cancelled = true;
    };
  }, [open, clientId, user]);

  const statusText = { off: "", syncing: "同期中…", synced: "同期済み", error: "同期エラー" }[status];

  return (
    <Sheet open={open} onClose={onClose} title="設定" testId="account-sheet">
      <div className="space-y-4 pt-2 pb-2">
        <UnitToggle />
        <ProLock label="セット別の休憩時間は Pro で使えます" testId="rest-times-lock" feature="rest">
          <RestTimesSection />
        </ProLock>
        <DataSection />
        {user ? (
          <>
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="glass flex items-center gap-3 rounded-2xl p-3">
              {user.picture && <img src={user.picture} alt="" referrerPolicy="no-referrer" className="size-12 rounded-full" />}
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{user.name ?? user.email}</div>
                <div className="truncate text-sm text-mute">{user.email}</div>
              </div>
            </motion.div>
            <div className="text-center text-sm font-semibold text-mute" data-testid="sync-status">
              {statusText}
              {syncedAt && status === "synced" && ` · ${new Date(syncedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`}
            </div>
            <SheetLinkSection />
            <PrimaryButton tone="ghost" onClick={() => void signOut()} testId="logout">
              <LogOut size={16} /> ログアウト
            </PrimaryButton>
          </>
        ) : clientId ? (
          <div className="flex min-h-14 flex-col items-center gap-3">
            <div ref={buttonRef} data-testid="google-button" />
            {error && <div className="text-sm font-semibold text-danger">{error}</div>}
          </div>
        ) : (
          <div className="py-4 text-center text-sm font-semibold text-mute" data-testid="auth-unavailable">
            ログインは現在利用できません
          </div>
        )}
      </div>
    </Sheet>
  );
}

const GUIDE_URL = "https://github.com/nken1103kei-stack/rep-timer/blob/main/docs/spreadsheet-sync.md";

/**
 * Signed in: records go to the user's own Google Sheet.
 * The easy way is one Google consent, then pick a sheet (or make one); the server writes with the Sheets API.
 * Also: a formula to paste (=IMPORTDATA), and the Apps Script web app for advanced users.
 */
function SheetLinkSection() {
  const config = useSession((s) => s.sheets);
  const [status, setStatus] = useState<SheetLinkStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = async (
    task: () => Promise<SheetLinkStatus & { count?: number }>,
    done?: (s: SheetLinkStatus & { count?: number }) => string | null,
    badInput = "うまくいきませんでした。通信状態を確認して、もう一度お試しください",
  ) => {
    setBusy(true);
    setNote(null);
    try {
      const s = await task();
      setStatus(s);
      setNote(s.lastError ? null : (done?.(s) ?? null));
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setNote(
        code === "400" ? badInput : "うまくいきませんでした。通信状態を確認して、もう一度お試しください",
      );
    } finally {
      setBusy(false);
    }
  };

  const choose = () =>
    run(
      async () => {
        const { accessToken } = await googleSheetsToken();
        const id = await pickSpreadsheet(config.picker!, accessToken);
        return id ? selectGoogleSheet(id) : getSheetLink();
      },
      (s) => (s.count !== undefined && s.title ? `「${s.title}」に${s.count}件を書き込みました` : null),
    );

  useEffect(() => {
    getSheetLink()
      .then((s) => {
        setStatus(s);
        // Back from Google with "pick an existing sheet": open the Picker right away.
        if (takeSheetsReturn() === "pick" && s.pending && config.picker) void choose();
      })
      .catch(() => setStatus({ linked: false, lastOkAt: null, lastError: null }));
  }, []);

  const unlink = () => void run(removeSheetLink, () => "連携を解除しました。シートの行はそのまま残ります");
  const when = (ms: number) => new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const google = status?.kind === "google";
  const script = status?.kind === "script" && status.linked;

  return (
    <div className="glass space-y-2 rounded-2xl p-3" data-testid="sheet-link">
      <div className="flex items-center gap-2 px-1 text-sm font-bold">
        <SheetIcon size={16} /> スプレッドシート連携
        <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="ml-auto text-xs font-bold text-accent">
          使い方
        </a>
      </div>
      <div className="px-1 text-xs font-bold" data-testid="sheet-status">
        {status === null ? (
          <span className="text-mute">確認中…</span>
        ) : status.lastError ? (
          <span className="text-danger">エラー: {status.lastError}</span>
        ) : status.pending ? (
          <span className="text-mute">Googleの許可は済みました。書き込むシートを選んでください</span>
        ) : status.linked ? (
          <span className="text-go">
            {google && status.title ? `「${status.title}」に連携中` : "連携中"}
            {status.lastOkAt ? ` · 最後の送信 ${when(status.lastOkAt)}` : ""}
          </span>
        ) : (
          <span className="text-mute">未連携</span>
        )}
        {note && <div className="mt-1 text-mute">{note}</div>}
      </div>

      {google && status?.linked && (
        <>
          {status.url && (
            <a href={status.url} target="_blank" rel="noreferrer" data-testid="sheet-open" className="block px-1 text-xs font-bold text-accent">
              シートを開く
            </a>
          )}
          <div className="grid grid-cols-2 gap-2">
            <PrimaryButton tone="ghost" disabled={busy} testId="sheet-resend" onClick={() => void run(resendToSheet, (s) => `${s.count ?? 0}件を送りました`)}>
              全件を送り直す
            </PrimaryButton>
            <PrimaryButton tone="danger" disabled={busy} testId="sheet-unlink" onClick={unlink}>
              連携を解除
            </PrimaryButton>
          </div>
        </>
      )}

      {status?.pending && (
        <div className="grid grid-cols-2 gap-2">
          <PrimaryButton disabled={busy || !config.picker} testId="sheet-choose" onClick={() => void choose()}>
            {busy ? "書き込み中…" : "シートを選ぶ"}
          </PrimaryButton>
          <PrimaryButton tone="danger" disabled={busy} testId="sheet-unlink" onClick={unlink}>
            やめる
          </PrimaryButton>
        </div>
      )}

      {status && !status.linked && !status.pending && config.google && (
        <>
          <p className="px-1 text-xs font-semibold text-mute">
            Googleで許可して、書き込むシートを選ぶだけです。記録すると数秒で、そのシートの「筋トレ記録」タブに入ります。REPS が触れるのは、選んだシートと REPS が作ったシートだけです。
          </p>
          {config.picker && (
            <PrimaryButton testId="sheet-google-pick" onClick={() => startGoogleSheets("pick")}>
              Googleで連携して、今あるシートを選ぶ
            </PrimaryButton>
          )}
          <PrimaryButton tone={config.picker ? "ghost" : "accent"} testId="sheet-google-new" onClick={() => startGoogleSheets("new")}>
            Googleで連携して、新しいシートを作る
          </PrimaryButton>
        </>
      )}

      <Fold label="かんたん連携: 連携URLを貼るだけ" testId="sheet-feed-toggle">
        <SheetFeed />
      </Fold>
      <Fold label="上級者向け: Apps Script で連携" testId="sheet-script-toggle" initiallyOpen={script}>
        <ScriptLink status={status} busy={busy} run={run} unlink={unlink} />
      </Fold>
    </div>
  );
}

function Fold({ label, testId, initiallyOpen = false, children }: { label: string; testId: string; initiallyOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => {
    if (initiallyOpen) setOpen(true);
  }, [initiallyOpen]);
  return (
    <div className="rounded-xl bg-white/50">
      <button type="button" aria-expanded={open} data-testid={testId} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs font-bold text-ink/80">
        {label}
        <span className="text-mute">{open ? "閉じる" : "開く"}</span>
      </button>
      {open && <div className="space-y-2 px-3 pb-3">{children}</div>}
    </div>
  );
}

/** Google remembers a failed read per address for a while, so a second address is tried when the first fails. */
export const feedFormula = (url: string) => `=IFERROR(IMPORTDATA("${url}"),IMPORTDATA("${url}?r=2"))`;

/** The link URL: a private CSV address, one row per day. Pasted into a sheet's link cell (=IMPORTDATA), it fills in. Not real time. */
function SheetFeed() {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getSheetFeed()
      .then((r) => setUrl(r.url))
      .catch(() => setUrl(null));
  }, []);
  const act = async (task: () => Promise<{ url: string | null }>) => {
    setBusy(true);
    try {
      setUrl((await task()).url);
    } catch {
      showToast({ text: "うまくいきませんでした。通信状態を確認してください" });
    } finally {
      setBusy(false);
    }
  };
  const formula = url ? feedFormula(url) : "";
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast({ text: done });
    } catch {
      showToast({ text: "コピーできませんでした。長押しで選んでコピーしてください" });
    }
  };

  return (
    <div className="space-y-2" data-testid="sheet-feed">
      <p className="text-xs font-semibold text-mute">
        Googleの許可は要りません。連携URLをシートの「連携URL」欄に貼ると、日ごとのセット数・部位ごとのセット数・有酸素の分数・総挙上量が入ります。Googleが自動で読み直すので、反映は1時間ほど遅れることがあります。
      </p>
      {url === undefined ? (
        <div className="text-xs font-bold text-mute">確認中…</div>
      ) : url ? (
        <>
          <code data-testid="sheet-feed-url" className="block rounded-lg bg-white/80 px-2.5 py-2 text-[11px] font-semibold break-all select-all">
            {url}
          </code>
          <PrimaryButton tone="ink" disabled={busy} testId="sheet-feed-copy" onClick={() => void copy(url, "連携URLをコピーしました")}>
            連携URLをコピー
          </PrimaryButton>
          <p className="text-xs font-semibold text-mute">
            「連携URL」欄のないシートでは、空いたタブの A1 に数式を貼ります。
            <button
              type="button"
              data-testid="sheet-feed-formula"
              data-formula={formula}
              onClick={() => void copy(formula, "数式をコピーしました")}
              className="ml-1 font-bold text-accent"
            >
              数式をコピー
            </button>
          </p>
          <p className="text-xs font-semibold text-mute">このURLを知っている人は記録を読めます。人に見せてしまったら作り直してください。</p>
          <div className="grid grid-cols-2 gap-2">
            <PrimaryButton tone="ghost" disabled={busy} testId="sheet-feed-renew" onClick={() => void act(makeSheetFeed)}>
              URLを作り直す
            </PrimaryButton>
            <PrimaryButton tone="danger" disabled={busy} testId="sheet-feed-stop" onClick={() => void act(stopSheetFeed)}>
              止める
            </PrimaryButton>
          </div>
        </>
      ) : (
        <PrimaryButton tone="ink" disabled={busy} testId="sheet-feed-make" onClick={() => void act(makeSheetFeed)}>
          連携URLを作る
        </PrimaryButton>
      )}
    </div>
  );
}

/** Advanced: the user's own Apps Script web app (docs/spreadsheet-sync.md). */
function ScriptLink({
  status,
  busy,
  run,
  unlink,
}: {
  status: SheetLinkStatus | null;
  busy: boolean;
  run: (
    task: () => Promise<SheetLinkStatus & { count?: number }>,
    done?: (s: SheetLinkStatus & { count?: number }) => string | null,
    badInput?: string,
  ) => Promise<void>;
  unlink: () => void;
}) {
  const script = status?.kind === "script";
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  useEffect(() => {
    if (script && status?.url) setUrl(status.url);
  }, [script, status?.url]);
  const field = "w-full rounded-xl bg-white/80 px-3 py-2.5 text-sm font-semibold outline-none";

  return (
    <>
      <p className="text-xs font-semibold text-mute">シートに貼った Apps Script のウェブアプリへ送ります。手順は「使い方」にあります。</p>
      <input
        type="url"
        inputMode="url"
        placeholder="ウェブアプリのURL（…/exec）"
        aria-label="ウェブアプリのURL"
        data-testid="sheet-url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        className={field}
      />
      <input
        type="password"
        placeholder={script ? "合言葉（変更するときだけ入力）" : "合言葉（スクリプトに書いたもの）"}
        aria-label="合言葉"
        data-testid="sheet-token"
        autoComplete="off"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        className={field}
      />
      <PrimaryButton
        tone="ink"
        disabled={busy || !url || !token}
        testId="sheet-save"
        onClick={() =>
          void run(
            () => saveSheetLink(url.trim(), token),
            () => "保存して、テスト送信に成功しました",
            "URLは Apps Script の「ウェブアプリ」のURL（https://script.google.com/macros/s/…/exec）、合言葉は8文字以上にしてください",
          )
        }
      >
        {busy ? "送信中…" : "保存してテスト送信"}
      </PrimaryButton>
      {script && status?.linked && (
        <div className="grid grid-cols-2 gap-2">
          <PrimaryButton tone="ghost" disabled={busy} testId="sheet-resend" onClick={() => void run(resendToSheet, (s) => `${s.count ?? 0}件を送りました`)}>
            全件を送り直す
          </PrimaryButton>
          <PrimaryButton
            tone="danger"
            disabled={busy}
            testId="sheet-unlink"
            onClick={() => {
              setToken("");
              unlink();
            }}
          >
            連携を解除
          </PrimaryButton>
        </div>
      )}
    </>
  );
}

function RestTimesSection() {
  const restTimes = useStore((s) => s.restTimes) ?? DEFAULT_REST;
  const setRestTimes = useStore((s) => s.setRestTimes);
  return (
    <div className="glass rounded-2xl p-3" data-testid="rest-times">
      <div className="mb-2 flex items-center gap-2 px-1 text-sm font-bold">
        セット別の休憩時間 <ProBadge />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {(["W", "N", "D"] as const).map((t) => (
          <label key={t} className="flex flex-col items-center rounded-xl bg-white/80 py-2">
            <span className="text-[10px] font-bold" style={{ color: SET_TYPE[t].color }}>
              {SET_TYPE[t].label}
            </span>
            <NumberInput
              label={`${SET_TYPE[t].label}の休憩`}
              value={restTimes[t]}
              max={1800}
              onChange={(v) => setRestTimes({ ...restTimes, [t]: v })}
              className="text-2xl"
            />
            <span className="text-[10px] font-semibold text-mute">秒</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** Free: export everything, and import this app's, Strong's, Hevy's or FitNotes' CSV. */
function DataSection() {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const download = () => {
    const s = useStore.getState();
    const blob = new Blob([exportCsv(s.logs, s.exercises)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    const d = new Date();
    a.download = `reps-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    haptic(8);
  };

  const upload = async (file: File) => {
    try {
      const s = useStore.getState();
      const r = importCsv(await file.text(), s, s.unit, uid);
      s.importRecords(r.exercises, r.logs);
      setResult({
        ok: true,
        text: `${r.logs.length}件の記録・${r.exercises.length}件のメニューを読み込みました${r.skipped ? `（${r.skipped}件スキップ）` : ""}`,
      });
    } catch {
      setResult({ ok: false, text: "この CSV は読み込めませんでした" });
    }
  };

  return (
    <div className="glass rounded-2xl p-3" data-testid="data-section">
      <div className="mb-2 flex items-baseline justify-between px-1">
        <span className="text-sm font-bold">データ（CSV）</span>
        <span className="text-[10px] font-semibold text-mute">Strong・Hevy・FitNotes にも対応</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={download}
          data-testid="csv-export"
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-white/80 text-sm font-bold"
        >
          <Download size={16} /> 書き出す
        </motion.button>
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={() => input.current?.click()}
          className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-white/80 text-sm font-bold"
        >
          <Upload size={16} /> 読み込む
        </motion.button>
      </div>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        data-testid="csv-import"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = "";
        }}
      />
      <AnimatePresence>
        {result && (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            data-testid="csv-result"
            className={`mt-2 px-1 text-xs font-semibold ${result.ok ? "text-go" : "text-danger"}`}
          >
            {result.text}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

function UnitToggle() {
  const unit = useStore((s) => s.unit);
  const setUnit = useStore((s) => s.setUnit);
  return (
    <div className="glass flex items-center justify-between rounded-2xl py-2 pr-2 pl-4">
      <span className="text-sm font-bold">重量の単位</span>
      <div className="relative flex rounded-xl bg-slate-900/5 p-1" role="radiogroup" aria-label="重量の単位">
        {(["kg", "lb"] as const).map((u) => (
          <button
            key={u}
            type="button"
            role="radio"
            aria-checked={unit === u}
            data-testid={`unit-${u}`}
            onClick={() => {
              haptic(8);
              setUnit(u);
            }}
            className={`relative h-9 w-16 rounded-lg text-sm font-bold ${unit === u ? "text-white" : "text-mute"}`}
          >
            {unit === u && <motion.span layoutId="unit-pill" transition={spring} className="absolute inset-0 rounded-lg bg-ink" />}
            <span className="relative">{u === "kg" ? "kg" : "lbs"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
