import { Prisma, type User } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./errors";
import { type GeneratedProgram, type Questionnaire, type TrainingContext, inputHash, aiConfig } from "./ai";
import { feedbackSchema, setLogSchema } from "./validation";
import { adaptWorkout, doseWeight, permits, workoutHealthPolicy } from "./health-policy";
import { exerciseCatalog } from "./exercise-catalog";
import { primaryMuscle } from "./muscle-groups";
import { planWarmup } from "./workout-warmup";
import { currentWeekday, goalOptions } from "./fitness-profile";
import { z } from "zod";
import { flatWalk } from "./training-restrictions";

export const workoutInclude = { exercises: { include: { exercise: true }, orderBy: { order: "asc" as const } } } satisfies Prisma.PlanWorkoutInclude;
export const programInclude = { planWorkouts: { include: workoutInclude, orderBy: { dayOfWeek: "asc" as const } }, versions: { orderBy: { version: "desc" as const }, take: 1 } } satisfies Prisma.ProgramInclude;
export const sessionInclude = { planWorkout: { select: { title: true, skipCardio: true } }, exercises: { include: { exercise: true, sets: { orderBy: { completedAt: "asc" as const } } }, orderBy: { order: "asc" as const } }, feedback: { take: 1 } } satisfies Prisma.WorkoutSessionInclude;
type FullSession = Prisma.WorkoutSessionGetPayload<{ include: typeof sessionInclude }>;
type FullWorkout = Prisma.PlanWorkoutGetPayload<{ include: typeof workoutInclude }>;
export function workoutDto(workout: FullWorkout) {
  return { id: workout.id, title: workout.title, day: workout.dayOfWeek, weekday: workout.weekday, durationMinutes: workout.durationMinutes, focus: workout.focus, exercises: workout.exercises.map(item => ({ ...item.exercise, muscleGroup: item.muscleGroup || item.exercise.muscleGroup, planExerciseId: item.id, sets: item.targetSets, reps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes })) };
}
type HealthUser = Pick<User, "healthCoach" | "fitnessProfile" | "questionnaire" | "timezone">;
const storedGoal = z.object({ goal: z.enum(goalOptions) });
function workoutPolicy(user: HealthUser) {
  return workoutHealthPolicy(user.healthCoach, user.fitnessProfile ?? user.questionnaire);
}
function trainingGoal(user: HealthUser) {
  return storedGoal.safeParse(user.fitnessProfile).data?.goal
    ?? storedGoal.safeParse(user.questionnaire).data?.goal ?? "health";
}
export function plannedWorkout(user: HealthUser, workout: FullWorkout, policy = workoutPolicy(user)) {
  const dto = workoutDto(workout);
  if (workout.skipCardio) dto.exercises = dto.exercises.filter(item => item.muscleGroup !== "Кардио");
  const aerobic = policy.mode === "approvedAerobic" ? policy.aerobic : undefined;
  if (policy.mode === "walking" || aerobic) {
    const name = aerobic?.exercise ?? flatWalk;
    const movement = exerciseCatalog.find(item => item.name === name && item.metric === "seconds");
    const allowedDay = !aerobic || (dto.weekday !== null && aerobic.weekdays.includes(dto.weekday));
    dto.exercises = movement && allowedDay ? [{
      ...movement, id: "approved-movement", planExerciseId: "approved-movement",
      sets: 1, reps: String(aerobic ? aerobic.minutes * 60 : policy.walkingSeconds), restSeconds: 60, notes: policy.note,
    }] : [];
  }
  const dose = policy.dose;
  if (policy.mode === "prescribed" && dose && !dto.exercises.some(item => permits(policy, item))) {
    const movement = exerciseCatalog.find(item => item.name === dose.name);
    if (movement && dto.exercises.some(item => primaryMuscle(item.muscleGroup) === primaryMuscle(movement.muscleGroup))) {
      dto.exercises.push({ ...movement, id: "approved-movement", planExerciseId: "approved-movement", sets: dose.sets, reps: String(dose.reps), restSeconds: 120, notes: policy.note });
    }
  }
  const adjusted = adaptWorkout(dto, policy, user.timezone);
  return { ...adjusted, warmup: planWarmup(adjusted.exercises, trainingGoal(user), policy, workout.skipCardio) };
}
export function sessionDto(session: FullSession) {
  return {
    id: session.id, planId: session.planWorkoutId, title: session.title || session.planWorkout?.title || "Тренировка",
    startedAt: session.startedAt.toISOString(), finishedAt: session.finishedAt?.toISOString(), cancelledAt: session.cancelledAt?.toISOString(),
    exercises: session.exercises.map(item => ({ ...item.exercise, muscleGroup: item.muscleGroup || item.exercise.muscleGroup, sets: item.targetSets, reps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes })),
    sets: session.exercises.flatMap(item => item.sets.map(set => ({ id: set.id, exerciseId: item.exerciseId, name: item.exercise.name, reps: set.reps, weight: Number(set.weight), durationSeconds: set.durationSeconds, completedAt: set.completedAt.toISOString(), requestId: set.clientKey }))),
    feedback: session.feedback[0] || null,
  };
}
export function currentSession(user: HealthUser, session: FullSession) {
  const dto = sessionDto(session);
  if (session.finishedAt || session.cancelledAt) return { ...dto, warmup: [] };
  const policy = workoutPolicy(user);
  if (policy.mode === "approvedAerobic" && !policy.aerobic?.weekdays.includes(currentWeekday(new Date(), user.timezone)))
    return { ...dto, exercises: [], warmup: [] };
  const adjusted = adaptWorkout(dto, policy, user.timezone);
  return { ...adjusted, warmup: planWarmup(adjusted.exercises, trainingGoal(user), policy, session.planWorkout?.skipCardio) };
}
export function programDto(user: HealthUser, program: Prisma.ProgramGetPayload<{ include: typeof programInclude }>) {
  const policy = workoutPolicy(user);
  const restricted = policy.mode !== "normal" || Boolean(policy.excludedNames?.length);
  return { id: program.id, name: program.name, archivedAt: program.archivedAt, createdAt: program.createdAt,
    data: restricted ? null : program.versions[0]?.data, workouts: program.planWorkouts.map(day => plannedWorkout(user, day, policy)),
  };
}
export async function locked<T>(userId: string, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
    return action(tx);
  }, { maxWait: 15_000, timeout: 20_000 });
}
async function ownSession(tx: Prisma.TransactionClient, userId: string, id: string) {
  const session = await tx.workoutSession.findFirst({ where: { id, userId }, include: sessionInclude });
  if (!session) throw new ApiError(404, "Тренировка не найдена.");
  return session;
}
async function snapshot(tx: Prisma.TransactionClient, session: FullSession) {
  if (!session.planWorkoutId || (session.exercises.length && session.exercises.every(item => item.targetSets > 0))) return;
  const plan = await tx.planExercise.findMany({ where: { planWorkoutId: session.planWorkoutId } });
  for (const item of plan) {
    const existing = session.exercises.find(e => e.exerciseId === item.exerciseId);
    if (existing && existing.targetSets > 0) continue;
    const data = { order: item.order, targetSets: item.targetSets, targetReps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes, muscleGroup: item.muscleGroup };
    await tx.sessionExercise.upsert({ where: { sessionId_exerciseId: { sessionId: session.id, exerciseId: item.exerciseId } }, update: data, create: { sessionId: session.id, exerciseId: item.exerciseId, ...data } });
  }
}
export async function startSession(userId: string, planId?: string) {
  return locked(userId, async tx => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const active = await tx.workoutSession.findFirst({ where: { userId, finishedAt: null, cancelledAt: null }, orderBy: { startedAt: "desc" }, include: sessionInclude });
    if (active) {
      if (planId && planId !== active.planWorkoutId) throw new ApiError(409, "Сначала завершите или отмените текущую тренировку.");
      await snapshot(tx, active);
      return { session: currentSession(user, await ownSession(tx, userId, active.id)), resumed: true };
    }
    const workout = await tx.planWorkout.findFirst({ where: { ...(planId ? { id: planId } : {}), program: { userId, archivedAt: null } }, include: workoutInclude, orderBy: { dayOfWeek: "asc" } });
    if (!workout || !workout.exercises.length) throw new ApiError(400, "Выберите день программы с упражнениями.");
    const policy = workoutPolicy(user);
    if (policy.mode === "approvedAerobic" && policy.aerobic) {
      const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: user.timezone, dateStyle: "short" });
      const now = new Date();
      if (!policy.aerobic.weekdays.includes(currentWeekday(now, user.timezone)))
        throw new ApiError(409, "На сегодня в указанном допуске нет тренировки.", "health_pause");
      const recent = await tx.setLog.findMany({ where: {
        completedAt: { gte: new Date(now.getTime() - 26 * 3600000) },
        sessionExercise: { exercise: { name: policy.aerobic.exercise }, session: { userId } },
      }, select: { completedAt: true } });
      if (recent.some(entry => localDate.format(entry.completedAt) === localDate.format(now)))
        throw new ApiError(409, "На сегодня занятие по допуску уже записано.", "health_pause");
    }
    const plan = plannedWorkout(user, workout, policy);
    if (!plan.exercises.length) throw new ApiError(409, "Эта тренировка на паузе из-за ограничений по здоровью.", "health_pause");
    const exercises = [];
    for (const [index, item] of plan.exercises.entries()) {
      const { name, equipment, muscleGroup } = item;
      const exerciseId = item.id === "approved-movement"
        ? (await tx.exercise.upsert({ where: { name_equipment: { name, equipment } }, create: { name, equipment, muscleGroup }, update: {} })).id
        : item.id;
      exercises.push({ exerciseId, order: index + 1, targetSets: item.sets, targetReps: item.reps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes, muscleGroup });
    }
    const created = await tx.workoutSession.create({ data: { userId, title: plan.title, planWorkoutId: workout.id, exercises: { create: exercises } }, include: sessionInclude });
    return { session: currentSession(user, created), resumed: false };
  });
}
export async function writeSet(userId: string, sessionId: string, input: unknown, setId?: string) {
  const parsed = setLogSchema.safeParse(input);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Проверьте подход.");
  const values = parsed.data;
  return locked(userId, async tx => {
    const session = await ownSession(tx, userId, sessionId);
    if (session.finishedAt || session.cancelledAt) throw new ApiError(409, "Тренировка уже закрыта.");
    await snapshot(tx, session);
    const item = await tx.sessionExercise.findUnique({ where: { sessionId_exerciseId: { sessionId, exerciseId: values.exerciseId } }, include: { exercise: true, sets: true } });
    if (!item) throw new ApiError(400, "Упражнение отсутствует в тренировке.");
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const policy = workoutPolicy(user);
    if (policy.mode === "approvedAerobic" && !policy.aerobic?.weekdays.includes(currentWeekday(new Date(), user.timezone)))
      throw new ApiError(409, "На сегодня в указанном допуске нет тренировки.", "health_pause");
    if (!permits(policy, { ...item.exercise, muscleGroup: item.muscleGroup || item.exercise.muscleGroup, metric: item.metric }))
      throw new ApiError(409, "Упражнение приостановлено по здоровью.", "health_pause");
    const existing = item.sets.some(set => set.id === setId || set.clientKey === values.requestId);
    const sessionCap = policy.aerobic ? policy.aerobic.minutes * 60 : policy.walkingSeconds;
    if ((policy.mode === "walking" || policy.mode === "approvedAerobic") && (!values.durationSeconds || values.durationSeconds > (sessionCap ?? 0) || (!existing && item.sets.length)))
      throw new ApiError(400, "Длительность или количество записей превышают указанный допуск на аэробную нагрузку.");
    if (policy.mode === "prescribed" && policy.dose) {
      if (values.weight > doseWeight(policy, user.timezone)! || values.reps > policy.dose.reps || (!existing && item.sets.length >= policy.dose.sets))
        throw new ApiError(400, "Вес, повторы или число подходов превышают указанное назначение.");
    }
    if (policy.lightNames.includes(item.exercise.name) && !setId && item.sets.some(set => set.clientKey !== values.requestId))
      throw new ApiError(400, "В облегчённом варианте запланирован один подход.");
    if ((item.metric === "seconds") !== Boolean(values.durationSeconds)) throw new ApiError(400, "Для этого упражнения используйте правильную единицу измерения.");
    const data = { reps: values.reps, weight: values.weight, durationSeconds: values.durationSeconds ?? null };
    if (setId) {
      const result = await tx.setLog.updateMany({ where: { id: setId, sessionExerciseId: item.id }, data });
      if (!result.count) throw new ApiError(404, "Подход не найден.");
    } else {
      await tx.setLog.upsert({ where: { sessionExerciseId_clientKey: { sessionExerciseId: item.id, clientKey: values.requestId } }, update: {}, create: { sessionExerciseId: item.id, clientKey: values.requestId, ...data } });
    }
    return currentSession(user, await ownSession(tx, userId, sessionId));
  });
}
export async function deleteSet(userId: string, sessionId: string, setId: string) {
  return locked(userId, async tx => {
    const session = await ownSession(tx, userId, sessionId);
    if (session.finishedAt || session.cancelledAt) throw new ApiError(409, "Тренировка уже закрыта.");
    const result = await tx.setLog.deleteMany({ where: { id: setId, sessionExercise: { sessionId } } });
    if (!result.count) throw new ApiError(404, "Подход не найден.");
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    return currentSession(user, await ownSession(tx, userId, sessionId));
  });
}
export async function closeSession(userId: string, id: string, cancel = false) {
  return locked(userId, async tx => {
    const session = await ownSession(tx, userId, id);
    if (session.finishedAt || session.cancelledAt) return sessionDto(session);
    if (!cancel && session.exercises.every(item => !item.sets.length)) throw new ApiError(400, "Запишите хотя бы один подход.");
    const updated = await tx.workoutSession.update({ where: { id }, data: cancel ? { cancelledAt: new Date() } : { finishedAt: new Date() }, include: sessionInclude });
    return sessionDto(updated);
  });
}
export async function saveFeedback(userId: string, input: unknown) {
  const parsed = feedbackSchema.safeParse(input);
  if (!parsed.success) throw new ApiError(400, "Проверьте оценку и сложность тренировки.");
  return locked(userId, async tx => {
    const session = await ownSession(tx, userId, parsed.data.sessionId);
    if (!session.finishedAt) throw new ApiError(400, "Оценить можно завершённую тренировку.");
    const old = await tx.feedback.findFirst({ where: { sessionId: session.id, userId } });
    const data = { ...parsed.data, userId };
    return old ? tx.feedback.update({ where: { id: old.id }, data }) : tx.feedback.create({ data });
  });
}
export async function trainingContext(userId: string): Promise<TrainingContext> {
  const [sessions, feedback] = await Promise.all([
    prisma.workoutSession.findMany({ where: { userId, finishedAt: { not: null } }, take: 10, orderBy: { finishedAt: "desc" }, include: sessionInclude }),
    prisma.feedback.findMany({ where: { userId }, take: 10, orderBy: { createdAt: "desc" }, select: { rating: true, effort: true, notes: true } }),
  ]);
  return { workouts: sessions.map(session => ({ date: session.finishedAt!.toISOString(), sets: session.exercises.reduce((sum, item) => sum + item.sets.length, 0), volume: session.exercises.reduce((sum, item) => sum + item.sets.reduce((n, set) => n + set.reps * Number(set.weight), 0), 0) })), feedback };
}
export async function consume(tx: Prisma.TransactionClient, key: string, max: number, resetAt: Date) {
  const current = await tx.rateLimit.findUnique({ where: { key } });
  const live = current && current.resetAt > new Date();
  if (live && current.count >= max) throw new ApiError(429, "Лимит генераций исчерпан. Повторите позже.", "quota_exceeded");
  await tx.rateLimit.upsert({ where: { key }, update: live ? { count: { increment: 1 } } : { count: 1, resetAt }, create: { key, count: 1, resetAt } });
}
export async function reserveGeneration(userId: string, input: Questionnaire, requestId: string) {
  const config = aiConfig();
  return locked(userId, async tx => {
    const previous = await tx.aiRun.findUnique({ where: { requestKey: `${userId}:${requestId}` } });
    if (previous?.status === "completed") return previous;
    if (previous?.status === "running") throw new ApiError(409, previous.createdAt.getTime() < Date.now() - 130_000 ? "Предыдущая попытка прервалась. Повторите генерацию." : "Эта программа ещё создаётся. Подождите.", previous.createdAt.getTime() < Date.now() - 130_000 ? "ai_expired" : "ai_running");
    if (previous) throw new ApiError(409, "Предыдущая попытка завершилась ошибкой. Начните новую генерацию.");
    const running = await tx.aiRun.findFirst({ where: { userId, status: "running", createdAt: { gt: new Date(Date.now() - 130_000) } } });
    if (running) throw new ApiError(409, "Дождитесь завершения текущей генерации.", "ai_running");
    const daily = Math.min(100, Math.max(1, Number(process.env.AI_DAILY_LIMIT) || 10));
    const midnight = new Date(); midnight.setUTCHours(24, 0, 0, 0);
    await consume(tx, `${userId}:ai:minute`, 5, new Date(Date.now() + 60_000));
    await consume(tx, `${userId}:ai:day`, daily, midnight);
    return tx.aiRun.create({ data: { userId, ...config, requestKey: `${userId}:${requestId}`, inputHash: inputHash(input), status: "running", latencyMs: 0 } });
  });
}
export type WeeklySchedule = { weekdays: number[]; durationMinutes: number };
type PlannedExercise = GeneratedProgram["days"][number]["exercises"][number];
export async function insertPlanExercises(tx: Prisma.TransactionClient, workoutId: string, exercises: PlannedExercise[], offset = 0) {
  for (const [index, item] of exercises.entries()) {
    const exercise = await tx.exercise.upsert({ where: { name_equipment: { name: item.name, equipment: item.equipment } }, update: {}, create: { name: item.name, muscleGroup: item.muscleGroup, equipment: item.equipment } });
    await tx.planExercise.create({ data: { planWorkoutId: workoutId, exerciseId: exercise.id, order: offset + index + 1, targetSets: item.sets, targetReps: item.reps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes, muscleGroup: item.muscleGroup } });
  }
}
export async function persistProgram(tx: Prisma.TransactionClient, userId: string, program: GeneratedProgram, source: string, schedule?: WeeklySchedule) {
  const created = await tx.program.create({ data: { userId, name: program.title } });
  for (const day of program.days) {
    const workout = await tx.planWorkout.create({ data: {
      programId: created.id, title: day.title, focus: day.focus, dayOfWeek: day.day,
      weekday: schedule?.weekdays[day.day - 1], durationMinutes: schedule?.durationMinutes,
    } });
    await insertPlanExercises(tx, workout.id, day.exercises);
  }
  await tx.programVersion.create({ data: { programId: created.id, version: 1, source, data: program as unknown as Prisma.InputJsonValue } });
  await tx.user.update({ where: { id: userId }, data: { activeProgramId: created.id } });
  return created;
}
export async function completeGeneration(user: User, runId: string, input: Questionnaire, result: { program: GeneratedProgram; provider: string; latencyMs: number }, schedule?: WeeklySchedule) {
  return locked(user.id, async tx => {
    const program = await persistProgram(tx, user.id, result.program, result.provider, schedule);
    await tx.aiRun.update({ where: { id: runId }, data: { status: "completed", output: result.program as unknown as Prisma.InputJsonValue, latencyMs: result.latencyMs, programId: program.id } });
    await tx.user.update({ where: { id: user.id }, data: { questionnaire: input as unknown as Prisma.InputJsonValue } });
    return program.id;
  });
}
