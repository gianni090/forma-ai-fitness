import { z } from "zod";
import { exerciseCatalog } from "./exercise-catalog";
import { aerobicApprovalSchema, healthIntakeSchema, intakeQuestions, type HealthIntake } from "./health-intake";
import { acuteDental, barbellDanceReply, cardiacConcern, dentalUrgency, flatWalk, generalQuestion, isGeneralTrainingQuestion, permitsTrainingRestriction, reportedWalkingLimit, restrictionNote, restrictionSchema, routineHealthNote, trainingRestrictions, type TrainingRestriction } from "./training-restrictions";

const doseSchema = z.object({
  name: z.string(), kg: z.number().min(0).max(1000), sets: z.number().int().min(1).max(8),
  reps: z.number().int().min(1).max(100),
  next: z.object({ date: z.iso.date(), kg: z.number().min(0).max(1000) }).nullable(),
});
const policySchema = z.object({
  mode: z.enum(["normal", "noJumps", "selected", "review", "clinical", "prescribed", "targeted", "walking", "approvedAerobic"]),
  names: z.array(z.string()), lightNames: z.array(z.string()).default([]), note: z.string(), dose: doseSchema.nullable(),
  limits: z.array(restrictionSchema).optional(),
  excludedNames: z.array(z.string()).optional(),
  walkingSeconds: z.number().int().min(60).max(3600).optional(),
  aerobic: aerobicApprovalSchema.optional(),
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
const urgent = /боль в груди|болит в груди|давит в груди|болит сердце|сердце болит|не могу дышать|одышка в покое|теряю сознание|потерял[аи]? сознание|chest pain|can.t breathe/i;
const pain = /болит|болят|боль усили|усилилась боль|появилась боль|от[её]к|припух|стало хуже|новая травма/i;
const systemic = /лихорадка|озноб|высокая температура|температура\s*(?:тела\s*)?[:—-]?\s*(?:3[89]|4[01])|сильная слабость|сильный кашель/iu;
const restOrdered = /(?:врач|кардиолог)\s+запретил\p{L}*\s+(?:все\s+)?(?:тренировк|физическ|ходьб)|(?:ходьба|физическая нагрузка)\s+запрещена|полный\s+покой/iu;
const clarification = "Уточните, какие движения или параметры нагрузки нужно изменить. Действующие ограничения сохранены.";
const clean = (s: string) => s.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
const known = new Map(exerciseCatalog.map(item => [clean(item.name), item]));
function awaitingReview(before: HealthPolicy): HealthPolicy {
  const names = before.mode === "noJumps"
    ? exerciseCatalog.filter(item => permits(before, item)).map(item => item.name)
    : before.names;
  return { ...before, ...review, names, lightNames: before.lightNames, limits: before.limits, excludedNames: before.excludedNames };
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
const cardiacReview: HealthPolicy = { ...clinical, note: "Для нагрузки при проблемах с сердцем нужны индивидуальные указания. Укажите разрешённое движение и предел длительности или веса. При дополнительных условиях уточните, как их соблюсти в выбранные дни." };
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
    return ["clinical", "prescribed", "targeted", "noJumps", "walking"].includes(local.mode) || pain.test(turn.text);
  });
  return chatReport ? state.policy : normal;
}

// Accept an unambiguous, user-reported prescription. Never take doses or future
// progression from model output. A new cap requires its own explicit date and weight.
function prescribed(text: string): HealthPolicy | undefined {
  const match = clean(text).match(/^(?:лечащий )?(?:врач|кардиолог|травматолог|физиотерапевт) разрешил(?:а)?(?: только)?[ :]+([^:;,\n]+?)\s*[;,]\s*(?:до )?(\d+(?:[.,]\d+)?)\s*кг\s*[;,]\s*(\d+)\s*(?:[xх×]|подход(?:а|ов)? по)\s*(\d+)(?: повтор(?:а|ов)?)?(?:\s*;\s*с\s+(\d{4}-\d{2}-\d{2})\s+до\s+(\d+(?:[.,]\d+)?)\s*кг)?[.!]?$/);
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
  if (systemic.test(text)) return { ...clinical, note: "Пропустите нагрузку при температуре или выраженном недомогании. План можно пересмотреть, когда самочувствие улучшится." };
  if (restOrdered.test(text)) return clinical;
  if (routineHealthNote(text)) return before;
  if (before.mode === "walking" && pain.test(text)) return cardiacReview;
  if (serious.test(text) || (before.mode === "prescribed" && pain.test(text))) return clinical;
  const walkingSeconds = reportedWalkingLimit(text);
  if (walkingSeconds && (before.mode !== "clinical" || before.note === cardiacReview.note) && !before.limits?.some(limit => limit.kind === "knee" || limit.kind === "cardio")) {
    return { ...normal, mode: "walking", walkingSeconds,
      note: `В расписании оставлена разрешённая врачом спокойная ходьба по ровной дорожке до ${walkingSeconds / 60} мин за занятие.` };
  }
  if (before.mode === "walking" && /(?:врач|кардиолог)\s+(?:разрешил|сказал|ограничил)\p{L}*/iu.test(text) && /ходьб|ходить/iu.test(text))
    return cardiacReview;
  if (source === "chat" && isGeneralTrainingQuestion(text) && (!cardiacConcern(text) || !/у меня|мне|мой|моя/iu.test(text))) return before;
  const dose = prescribed(text);
  if (dose) return dose;
  if (releaseAll.test(text.trim())) return normal;
  if (before.mode === "clinical" && before.note !== dentalUrgency) return before;
  if (before.mode === "clinical" && /стоматолог снял ограничения|стоматолог разрешил тренироваться/i.test(text)) return normal;
  if (before.mode === "clinical") return before;
  if (cardiacConcern(text)) return before.mode === "walking" || before.mode === "prescribed" ? before : cardiacReview;
  if (before.mode === "walking") return before;
  if (before.mode === "prescribed") return clinical;
  const limits = trainingRestrictions(text, timezone, now);
  if (limits.length) return withRestrictions(before, limits);
  if (/^(без прыжков|исключить прыжки|(?:мне )?нельзя прыгать)[.!]?$/i.test(text.trim()))
    return { ...normal, limits: before.limits, mode: "noJumps", note: [restrictionNote(before.limits ?? []), "Из плана исключены прыжковые упражнения."].filter(Boolean).join(" ") };
  if (source === "profile" && isClearProfile(text)) return normal;
  return before.note ? before : { ...before, note: clarification };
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
    if (["clinical", "review"].includes(state.policy.mode)) {
      // Reinterpret plain notes the old coach mistakenly treated as a full pause.
      // Keep any independent medical or exercise report from chat in force.
      const lastChat = state.turns.findLast(turn => turn.source === "chat");
      const currentReport = state.policySource === "chat" ? lastChat?.text
        : text && !isClearProfile(text) ? text : state.policySource !== "profile" ? lastChat?.text : undefined;
      const knownCurrent = currentReport && localPolicy(currentReport, normal, state.policySource ?? "profile");
      const priorChat = state.turns.slice(state.turns.findLastIndex(turn => releaseAll.test(turn.text.trim())) + 1);
      const independentChatReport = priorChat.some(turn => turn.source === "chat" && !routineHealthNote(turn.text)
        && (urgent.test(turn.text) || systemic.test(turn.text) || serious.test(turn.text) || restOrdered.test(turn.text) || acuteDental(turn.text) || pain.test(turn.text)
          || (turn.text !== currentReport && (cardiacConcern(turn.text) || trainingRestrictions(turn.text).some(limit => limit.kind !== "dental")))));
      const profileAllowsRepair = !text || isClearProfile(text) || text === currentReport || routineHealthNote(text);
      if (knownCurrent && profileAllowsRepair && !independentChatReport && (knownCurrent.mode === "walking" || knownCurrent.limits?.some(limit => ["barbellSquats", "squats", "cardio", "vigorousCardio"].includes(limit.kind)) || routineHealthNote(currentReport)))
        return { ...state, policy: knownCurrent, pending: null };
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
const manualHealthSchema = z.object({ excludedExercises: z.array(z.string()).optional(), healthIntake: healthIntakeSchema.nullable().optional() });

function applyIntake(policy: HealthPolicy, intake: HealthIntake, exclusions: string[]): HealthPolicy {
  const presentSymptoms = intake.symptoms + " " + intake.readings;
  if (intake.redFlags.length || urgent.test(presentSymptoms))
    return { ...clinical, note: "Прекратите нагрузку. При таких текущих симптомах обратитесь за экстренной медицинской помощью." };
  if (intake.clearance === "noExercise" || restOrdered.test(intake.movementLimits)) return { ...clinical, note: "Тренировки на паузе согласно указанному запрету врача." };
  if (systemic.test(presentSymptoms)) return localPolicy(presentSymptoms, policy, "profile");
  if (policy.mode === "clinical" && policy.note !== cardiacReview.note) return policy;

  const explicitLimits = trainingRestrictions(intake.movementLimits);
  const inferredLimits = trainingRestrictions([intake.affectedAreas, intake.symptoms].filter(Boolean).join(". "));
  const narrowLowerBodyLimit = explicitLimits.some(limit => limit.kind === "squats" || limit.kind === "barbellSquats");
  const reportedLimits = [...explicitLimits, ...inferredLimits.filter(limit => limit.kind !== "knee" || !narrowLowerBodyLimit)];
  const cardiac = intake.contexts.includes("cardiac") || cardiacConcern([intake.diagnoses, intake.devices].join(" "));
  const postoperative = intake.contexts.includes("postoperative") || /на восстановлен|восстанавливаюсь|недавняя операци/iu.test(intake.operations);
  const significantInjury = intake.contexts.includes("injury") && serious.test([intake.diagnoses, intake.symptoms, intake.movementLimits].join(" "));
  if (cardiac || postoperative || significantInjury || intake.aerobic) {
    if (intake.clearance === "restricted" && intake.aerobic) {
      const movement = exerciseCatalog.find(item => item.name === intake.aerobic?.exercise);
      const recheck = withRestrictions(policy, reportedLimits);
      const allowed = movement && !exclusions.includes(movement.name) && !policy.excludedNames?.includes(movement.name)
        && !/(?:нельзя|не могу) наступать|запрещена опора|без опоры на ногу/iu.test(intake.movementLimits)
        && (policy.mode !== "selected" || policy.names.includes(movement.name))
        && (recheck.limits ?? []).every(limit => permitsTrainingRestriction(limit, movement));
      if (allowed) {
        const aerobic = intake.aerobic;
        const effort = aerobic.intensity === "light" ? "лёгкая интенсивность" : "умеренная интенсивность";
        const pulse = aerobic.pulseCap ? `, до ${aerobic.pulseCap} уд/мин по назначению` : "";
        return { ...normal, mode: "approvedAerobic", aerobic,
          note: `${aerobic.exercise}, до ${aerobic.minutes} мин, ${effort}${pulse}. Только в дни, указанные в допуске.` };
      }
      return { ...clinical, note: "Разрешённое движение конфликтует с исключениями. Уточните у специалиста подходящую замену." };
    }
    if (policy.mode === "prescribed" || policy.mode === "walking") return policy;
    return cardiac ? cardiacReview : { ...clinical, note: "Уточните у лечащего специалиста или врача ЛФК, какие движения и нагрузка сейчас разрешены, а также ограничения по опоре и амплитуде." };
  }

  if (reportedLimits.length && policy.mode !== "prescribed") return withRestrictions(policy, reportedLimits);
  if ((intake.contexts.includes("injury") || pain.test(presentSymptoms)) && policy.mode === "normal" && !exclusions.length)
    return { ...review, note: "Уточните область травмы и болезненные движения. Укажите, какие упражнения исключить и что разрешил специалист." };
  if (intake.previousActivity === "sedentary" && policy.mode === "normal") {
    return { ...policy, mode: "targeted",
      lightNames: exerciseCatalog.filter(item => item.metric === "reps").map(item => item.name),
      note: "Начальный объём снижен с учётом вашего уровня активности." };
  }
  return policy;
}
export function workoutClarifications(policy: HealthPolicy, intake?: HealthIntake | null) {
  if (policy.mode === "clinical" && policy.note === cardiacReview.note) return intakeQuestions(intake, "cardiac");
  if (policy.mode === "clinical" && (policy.note === clinical.note || policy.note.includes("лечащего специалиста или врача ЛФК"))
    || policy.mode === "review" && policy.note.includes("область травмы"))
    return intakeQuestions(intake, "recovery");
  return [];
}

export function workoutHealthPolicy(raw: unknown, profile: unknown): HealthPolicy {
  const reported = readHealth(raw, profile).policy;
  const settings = manualHealthSchema.safeParse(profile).data;
  const exclusions = settings?.excludedExercises ?? [];
  const policy = settings?.healthIntake ? applyIntake(reported, settings.healthIntake, exclusions) : reported;
  if (!exclusions.length) return policy;
  const excludedNames = [...new Set([...(policy.excludedNames ?? []), ...exclusions])];
  const manualNote = `Исключения из профиля: ${exclusions.join(", ")}.`;
  return { ...policy, excludedNames, note: [policy.note, manualNote].filter(Boolean).join(" ") };
}
export const decisionSchema = z.object({
  reply: z.string().min(1).max(1800), action: z.enum(["keep", "select", "exclude", "pause", "clinical"]),
  names: z.array(z.string().max(100)).max(80), lightNames: z.array(z.string().max(100)).max(80), reason: z.string().max(350),
});
export type HealthDecision = z.infer<typeof decisionSchema>;
export function decide(before: HealthPolicy, fallback: HealthPolicy, result: HealthDecision, text: string, source: HealthTurn["source"] = "chat"): HealthPolicy {
  if (fallback.mode === "prescribed" || fallback.mode === "walking" || routineHealthNote(text)) return fallback;
  if (source === "chat" && fallback === before && isGeneralTrainingQuestion(text)) return before;
  if (fallback.mode === "clinical" && before.mode !== "prescribed") return fallback;
  if (fallback.limits !== before.limits && fallback.limits?.length && fallback.mode !== "review") return fallback;
  if (before.mode === "prescribed" && fallback.mode === "clinical" && !urgent.test(text) && !serious.test(text) && !acuteDental(text) && !pain.test(text) && result.action === "keep") return before;
  if (source === "chat" && result.action === "keep") return fallback.mode === "noJumps" || pain.test(text) ? fallback : before;
  if (urgent.test(text) || result.action === "clinical") return fallback.mode === "clinical" ? fallback : clinical;
  if (result.action === "pause") return fallback.mode === "clinical" || before.mode === "prescribed" ? clinical : pain.test(text) ? awaitingReview(before) : fallback;
  if (fallback.mode === "clinical" || releaseAll.test(text.trim())) return fallback;
  if (result.action === "keep") return fallback.mode === "noJumps" || fallback.mode === "review" ? fallback : before;
  if (result.action === "exclude") {
    const names = result.names.filter(name => known.get(clean(name))?.name === name);
    const lightNames = result.lightNames.filter(name => known.get(clean(name))?.name === name);
    if (!names.length && !lightNames.length) return fallback;
    return { ...before, mode: before.mode === "normal" || before.mode === "review" ? "targeted" : before.mode, limits: fallback.limits,
      excludedNames: [...new Set([...(before.excludedNames ?? []), ...names])],
      lightNames: [...new Set([...before.lightNames, ...lightNames])],
      note: result.reason || "Движения и нагрузка скорректированы по указанному ограничению." };
  }
  const names = [...new Set(result.names)].filter(name => {
    const item = known.get(clean(name));
    const previouslyAllowed = before.mode === "review" ? !before.names.length || before.names.includes(name) : item && permits(before, item);
    return item?.name === name && previouslyAllowed
      && !fallback.limits?.some(limit => !permitsTrainingRestriction(limit, item))
      && (fallback.mode !== "noJumps" || permits(fallback, item));
  });
  const lightNames = names.filter(name => result.lightNames.includes(name) || before.lightNames.includes(name));
  return names.length ? { ...normal, limits: fallback.limits, excludedNames: fallback.excludedNames, mode: "selected", names, lightNames, note: result.reason || "Упражнения скорректированы с учётом ваших ограничений." } : awaitingReview(fallback);
}
type Movement = { name: string; equipment: string; muscleGroup?: string; metric?: string };
export function permits(policy: HealthPolicy, exercise: Movement) {
  if (policy.excludedNames?.some(name => clean(name) === clean(exercise.name))) return false;
  if (policy.mode === "normal" || policy.mode === "targeted" && !policy.limits?.some(limit => limit.kind !== "dental")) return true;
  const catalog = known.get(clean(exercise.name));
  if (policy.mode === "clinical" || policy.mode === "review") return false;
  if (policy.mode === "walking") return exercise.name === flatWalk && exercise.equipment === "Тренажёры" && exercise.metric === "seconds";
  if (policy.mode === "approvedAerobic") return exercise.name === policy.aerobic?.exercise && exercise.equipment === "Тренажёры" && exercise.metric === "seconds";
  if (!catalog || catalog.equipment !== exercise.equipment) {
    if (policy.mode !== "targeted" || policy.limits?.some(limit => limit.kind === "knee" || limit.kind === "shoulderPull")) return false;
  }
  const movement = catalog ?? { name: exercise.name, muscleGroup: exercise.muscleGroup ?? "" };
  if (policy.mode !== "prescribed" && policy.limits?.some(limit => !permitsTrainingRestriction(limit, movement))) return false;
  if (policy.mode === "targeted") return true;
  if (policy.mode === "noJumps") return !/прыж|скакал|берпи|выпрыг/i.test(movement.name);
  if (policy.mode === "prescribed") return policy.dose?.name === movement.name;
  return policy.mode === "selected" && policy.names.includes(movement.name);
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
  if (policy.mode === "normal" && !policy.excludedNames?.length) return workout;
  const exercises = workout.exercises.filter(item => permits(policy, item)).map(item => {
    if (policy.mode === "approvedAerobic" && policy.aerobic) {
      const timeCap = policy.aerobic.minutes * 60;
      return { ...item, sets: 1, reps: String(timeCap), timeCap, notes: policy.note, technique: [
        "Настройте тренажёр и начните с параметров, указанных специалистом.",
        "Удерживайте разрешённую интенсивность и завершите занятие в пределах назначенного времени.",
        "Прекратите нагрузку, если измерение вышло за указанный врачом предел или появились новые симптомы.",
      ] };
    }
    if (policy.mode === "walking" && policy.walkingSeconds) return { ...item, sets: 1, reps: String(policy.walkingSeconds), timeCap: policy.walkingSeconds, notes: "Спокойный темп, ровная дорожка. Указана предельная длительность из допуска врача." };
    if (policy.mode === "prescribed" && policy.dose) return { ...item, sets: policy.dose.sets, reps: String(policy.dose.reps), weightCap: doseWeight(policy, timezone), notes: policy.note };
    if (policy.lightNames.includes(item.name)) return { ...item, sets: 1, reps: item.reps.split(/[–-]/)[0].trim(), light: true, notes: "Облегчённый вариант. Остановитесь при дискомфорте." };
    return item;
  });
  if (policy.mode === "walking" && exercises.length && "day" in workout) return { ...workout, exercises, title: "Спокойная ходьба", focus: policy.note, durationMinutes: (policy.walkingSeconds ?? 60) / 60 };
  if (policy.mode === "approvedAerobic" && "day" in workout) return { ...workout, exercises,
    title: exercises.length ? "Аэробная нагрузка по допуску" : "Отдых по допуску", focus: policy.note,
    durationMinutes: exercises.length ? policy.aerobic?.minutes ?? null : null,
  };
  const changed = exercises.length !== workout.exercises.length || policy.mode === "prescribed" || exercises.some(item => "light" in item);
  return { ...workout, exercises, ...(changed && "day" in workout ? {
    title: exercises.length ? "Адаптированная тренировка" : policy.mode === "clinical" || policy.mode === "review" ? "Пауза по здоровью" : "Отдых по плану", focus: policy.note, durationMinutes: null,
  } : {}) };
}
