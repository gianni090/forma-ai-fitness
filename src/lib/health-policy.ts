import { z } from "zod";
import { exerciseCatalog } from "./exercise-catalog";
import { acuteDental, barbellDanceReply, dentalUrgency, generalQuestion, isGeneralTrainingQuestion, permitsTrainingRestriction, restrictionNote, restrictionSchema, trainingRestrictions, type TrainingRestriction } from "./training-restrictions";

const doseSchema = z.object({
  name: z.string(), kg: z.number().min(0).max(1000), sets: z.number().int().min(1).max(8),
  reps: z.number().int().min(1).max(100),
  next: z.object({ date: z.iso.date(), kg: z.number().min(0).max(1000) }).nullable(),
});
const policySchema = z.object({
  mode: z.enum(["normal", "noJumps", "selected", "review", "clinical", "prescribed", "targeted"]),
  names: z.array(z.string()), lightNames: z.array(z.string()).default([]), note: z.string(), dose: doseSchema.nullable(),
  limits: z.array(restrictionSchema).optional(),
});
export type HealthPolicy = z.infer<typeof policySchema>;
export const normal: HealthPolicy = { mode: "normal", names: [], lightNames: [], note: "", dose: null, limits: [] };
export const review: HealthPolicy = { ...normal, mode: "review", note: "Тренировка на паузе до уточнения ограничений." };
const clinical: HealthPolicy = { ...normal, mode: "clinical", note: "Тренировка на паузе. Уточните у лечащего специалиста допустимые движения и нагрузку." };
const turnSchema = z.object({ id: z.string(), text: z.string(), reply: z.string(), source: z.enum(["chat", "profile"]), failed: z.boolean() });
const stateSchema = z.object({
  policy: policySchema, consent: z.boolean(), turns: z.array(turnSchema),
  policySource: z.enum(["chat", "profile"]).optional(),
  pending: z.object({ id: z.string(), at: z.number(), before: policySchema }).nullable(),
});
export type HealthState = z.infer<typeof stateSchema>;
export type HealthTurn = z.infer<typeof turnSchema>;
const serious = /перелом|сломал[аи]?|сломан|гипс|после операци|послеопераци|разрыв|(?:нельзя|не могу) наступать|запрещена опора|без опоры на ногу|колено деформ|fractur|broken bone|recent surgery/i;
const urgent = /боль в груди|болит в груди|давит в груди|не могу дышать|теряю сознание|chest pain|can.t breathe/i;
const pain = /болит|болят|боль усили|усилилась боль|появилась боль|от[её]к|припух|стало хуже|новая травма/i;
const clean = (s: string) => s.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
const known = new Map(exerciseCatalog.map(item => [clean(item.name), item]));
function awaitingReview(before: HealthPolicy): HealthPolicy {
  const names = before.mode === "noJumps"
    ? exerciseCatalog.filter(item => permits(before, item)).map(item => item.name)
    : before.names;
  return { ...review, names, lightNames: before.lightNames, limits: before.limits };
}
function withRestrictions(before: HealthPolicy, additions: TrainingRestriction[]): HealthPolicy {
  const limits = [...(before.limits ?? [])];
  for (const limit of additions) {
    const index = limits.findIndex(existing => existing.kind === limit.kind);
    if (index === -1) limits.push(limit);
    else if (limit.reviewOn) limits[index] = limit;
  }
  const mode = before.mode === "normal" ? "targeted" : before.mode;
  const narrowNote = before.mode === "noJumps" || before.mode === "selected" ? before.note : "";
  const note = restrictionNote(limits);
  return { ...before, mode, limits, note: narrowNote && !narrowNote.includes(note) ? narrowNote + " " + note : note };
}
const dentalPause: HealthPolicy = { ...clinical, note: dentalUrgency };
const releaseAll = /^врач снял все ограничения на тренировки[.!]?$/i;
export const isClearProfile = (text: string) => /^(?:|нет|ограничений нет|без ограничений)[.!]?$/i.test(text.trim());

export function afterProfileClear(state: HealthState): HealthPolicy {
  if (state.policySource === "chat") return state.policy;
  const lastRelease = state.turns.findLastIndex(turn => releaseAll.test(turn.text.trim()));
  // Recover provenance for old records. Ordinary chat questions can inherit a
  // profile pause in their replies without having created a separate restriction.
  const chatReport = state.turns.slice(lastRelease + 1).some(turn => {
    if (turn.source !== "chat") return false;
    const local = localPolicy(turn.text, normal, "chat");
    return ["clinical", "prescribed", "targeted", "noJumps"].includes(local.mode) || pain.test(turn.text);
  });
  return chatReport ? state.policy : normal;
}

// Accept an unambiguous, user-reported prescription. Never take doses or future
// progression from model output. A new cap requires its own explicit date and weight.
function prescribed(text: string): HealthPolicy | undefined {
  const match = clean(text).match(/^(?:лечащий )?(?:врач|травматолог|физиотерапевт) разрешил(?:а)?(?: только)?[ :]+([^:;,\n]+?)\s*[;,]\s*(?:до )?(\d+(?:[.,]\d+)?)\s*кг\s*[;,]\s*(\d+)\s*(?:[xх×]|подход(?:а|ов)? по)\s*(\d+)(?: повтор(?:а|ов)?)?(?:\s*;\s*с\s+(\d{4}-\d{2}-\d{2})\s+до\s+(\d+(?:[.,]\d+)?)\s*кг)?[.!]?$/);
  if (!match) return;
  const exercise = known.get(clean(match[1]));
  if (!exercise || exercise.metric !== "reps") return;
  const dose = doseSchema.safeParse({
    name: exercise.name, kg: Number(match[2].replace(",", ".")), sets: Number(match[3]), reps: Number(match[4]),
    next: match[5] ? { date: match[5], kg: Number(match[6].replace(",", ".")) } : null,
  });
  if (!dose.success || (exercise.equipment === "Без оборудования" && (dose.data.kg || dose.data.next?.kg))) return;
  return { ...normal, mode: "prescribed", dose: dose.data, note: "В плане оставлено только движение из указанного вами назначения врача. Вес и объём ограничены назначением." };
}
export function localPolicy(text: string, before: HealthPolicy, source: "chat" | "profile", timezone = "UTC", now = new Date()): HealthPolicy {
  if (source === "chat" && !["clinical", "prescribed"].includes(before.mode) && generalQuestion.test(text)
    && !/[.?!]\s*\S|(?:^|\s)(?:я|мне|меня|мой|моя|моей)(?:\s|$)/iu.test(text))
    return awaitingReview(before);
  if (urgent.test(text)) return { ...clinical, note: "Прекратите нагрузку. При текущей боли в груди, выраженной одышке или потере сознания обратитесь за экстренной помощью." };
  if (acuteDental(text)) return dentalPause;
  if (serious.test(text) || (before.mode === "prescribed" && pain.test(text))) return clinical;
  if (source === "chat" && isGeneralTrainingQuestion(text)) return before;
  const dose = prescribed(text);
  if (dose) return dose;
  if (releaseAll.test(text.trim())) return normal;
  if (before.mode === "clinical" && before.note !== dentalUrgency) return before;
  if (before.mode === "clinical" && /стоматолог снял ограничения|стоматолог разрешил тренироваться/i.test(text)) return normal;
  if (before.mode === "clinical") return before;
  if (before.mode === "prescribed") return clinical;
  const limits = trainingRestrictions(text, timezone, now);
  if (limits.length) return withRestrictions(before, limits);
  if (/^(без прыжков|исключить прыжки|(?:мне )?нельзя прыгать)[.!]?$/i.test(text.trim()))
    return { ...normal, limits: before.limits, mode: "noJumps", note: [restrictionNote(before.limits ?? []), "Из плана исключены прыжковые упражнения."].filter(Boolean).join(" ") };
  if (source === "profile" && isClearProfile(text)) return normal;
  return awaitingReview(before);
}
export function readHealth(raw: unknown, profile: unknown): HealthState {
  const saved = stateSchema.safeParse(raw);
  const text = z.object({ limitations: z.string() }).safeParse(profile).data?.limitations;
  if (saved.success) {
    const state = saved.data;
    const lastProfileTurn = state.turns.findLast(turn => turn.source === "profile");
    if (!state.policySource && text !== undefined && isClearProfile(text) && lastProfileTurn && isClearProfile(lastProfileTurn.text)) {
      const policy = afterProfileClear(state);
      if (policy !== state.policy) return { ...state, policy, policySource: "profile", pending: null };
    }
    if (state.policy.limits === undefined && ["clinical", "review"].includes(state.policy.mode)) {
      // Old versions sometimes turned a single localized report into a global pause.
      // Only repair it when the saved report explains the pause and there is no other health report.
      const reports = [text ?? "", ...state.turns.map(turn => turn.text)].filter(Boolean);
      const limits = reports.flatMap(report => trainingRestrictions(report).map(({ kind }) => ({ kind })));
      const compatible = reports.every(report => !urgent.test(report) && !serious.test(report) && !acuteDental(report)
        && (trainingRestrictions(report).length || barbellDanceReply(report) || generalQuestion.test(report) || isGeneralTrainingQuestion(report)));
      if (limits.length && compatible) state.policy = withRestrictions(normal, limits);
    }
    return state;
  }
  return { policy: raw == null ? localPolicy(text ?? "", normal, "profile") : review, turns: [], consent: false, pending: null };
}
export const decisionSchema = z.object({
  reply: z.string().min(1).max(1800), action: z.enum(["keep", "select", "pause", "clinical"]),
  names: z.array(z.string().max(100)).max(80), lightNames: z.array(z.string().max(100)).max(80), reason: z.string().max(350),
});
export type HealthDecision = z.infer<typeof decisionSchema>;
export function decide(before: HealthPolicy, fallback: HealthPolicy, result: HealthDecision, text: string, source: HealthTurn["source"] = "chat"): HealthPolicy {
  if (fallback.mode === "prescribed") return fallback;
  if (source === "chat" && fallback === before && isGeneralTrainingQuestion(text)) return before;
  if (fallback.mode === "clinical" && before.mode !== "prescribed") return fallback;
  if (fallback.limits !== before.limits && fallback.limits?.length && fallback.mode !== "review") return fallback;
  if (before.mode === "prescribed" && fallback.mode === "clinical" && !urgent.test(text) && !serious.test(text) && !acuteDental(text) && !pain.test(text) && result.action === "keep") return before;
  if (source === "chat" && result.action === "keep") return fallback.mode === "noJumps" || pain.test(text) ? fallback : before;
  if (urgent.test(text) || result.action === "clinical") return fallback.mode === "clinical" ? fallback : clinical;
  if (result.action === "pause") return fallback.mode === "clinical" || before.mode === "prescribed" ? clinical : awaitingReview(before);
  if (fallback.mode === "clinical" || fallback.mode === "normal") return fallback;
  if (result.action === "keep") return fallback.mode === "noJumps" || fallback.mode === "review" ? fallback : before;
  const names = [...new Set(result.names)].filter(name => {
    const item = known.get(clean(name));
    const previouslyAllowed = before.mode === "review" ? !before.names.length || before.names.includes(name) : item && permits(before, item);
    return item?.name === name && previouslyAllowed
      && !fallback.limits?.some(limit => !permitsTrainingRestriction(limit, item))
      && (fallback.mode !== "noJumps" || permits(fallback, item));
  });
  const lightNames = names.filter(name => result.lightNames.includes(name) || before.lightNames.includes(name));
  return names.length ? { ...normal, limits: fallback.limits, mode: "selected", names, lightNames, note: result.reason || "Упражнения скорректированы с учётом ваших ограничений." } : awaitingReview(fallback);
}
type Movement = { name: string; equipment: string };
export function permits(policy: HealthPolicy, exercise: Movement) {
  if (policy.mode === "normal" || policy.mode === "targeted" && policy.limits?.every(limit => limit.kind === "dental")) return true;
  const catalog = known.get(clean(exercise.name));
  if (!catalog || catalog.equipment !== exercise.equipment) return false;
  if (policy.mode === "clinical" || policy.mode === "review") return false;
  if (policy.mode !== "prescribed" && policy.limits?.some(limit => !permitsTrainingRestriction(limit, catalog))) return false;
  if (policy.mode === "targeted") return true;
  if (policy.mode === "noJumps") return !/прыж|скакал|берпи|выпрыг/i.test(catalog.name);
  if (policy.mode === "prescribed") return policy.dose?.name === catalog.name;
  return policy.mode === "selected" && policy.names.includes(catalog.name);
}
export function doseWeight(policy: HealthPolicy, timezone: string, now = new Date()) {
  const dose = policy.dose;
  if (!dose) return undefined;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return dose.next && today >= dose.next.date ? dose.next.kg : dose.kg;
}
export function adaptWorkout<T extends { exercises: (Movement & { sets: number; reps: string; notes: string })[] }>(
  workout: T, policy: HealthPolicy, timezone: string,
) {
  if (policy.mode === "normal") return workout;
  const exercises = workout.exercises.filter(item => permits(policy, item)).map(item => {
    if (policy.mode === "prescribed" && policy.dose) return { ...item, sets: policy.dose.sets, reps: String(policy.dose.reps), weightCap: doseWeight(policy, timezone), notes: policy.note };
    if (policy.lightNames.includes(item.name)) return { ...item, sets: 1, reps: item.reps.split(/[–-]/)[0].trim(), light: true, notes: "Облегчённый вариант. Остановитесь при дискомфорте." };
    return item;
  });
  const changed = exercises.length !== workout.exercises.length || policy.mode === "prescribed" || exercises.some(item => "light" in item);
  return { ...workout, exercises, ...(changed && "day" in workout ? {
    title: exercises.length ? "Адаптированная тренировка" : policy.mode === "clinical" || policy.mode === "review" ? "Пауза по здоровью" : "Отдых по плану", focus: policy.note, durationMinutes: null,
  } : {}) };
}
