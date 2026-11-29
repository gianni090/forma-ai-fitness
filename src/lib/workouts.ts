import { Prisma } from "@prisma/client";
import { prisma, retryConnectionRead } from "./prisma";
import { savedProgramDto, type SavedProgramRow } from "./program-persistence";
import { ApiError } from "./errors";
import { type GeneratedProgram, type Questionnaire, type TrainingContext, inputHash, aiConfig } from "./ai";
import { feedbackSchema, setLogSchema } from "./validation";

export const workoutInclude = { exercises: { include: { exercise: true }, orderBy: { order: "asc" as const } } } satisfies Prisma.PlanWorkoutInclude;
export const programInclude = { planWorkouts: { include: workoutInclude, orderBy: { dayOfWeek: "asc" as const } }, versions: { orderBy: { version: "desc" as const }, take: 1 } } satisfies Prisma.ProgramInclude;
export const sessionInclude = { planWorkout: { select: { title: true } }, exercises: { include: { exercise: true, sets: { orderBy: { completedAt: "asc" as const } } }, orderBy: { order: "asc" as const } }, feedback: { take: 1 } } satisfies Prisma.WorkoutSessionInclude;
type FullSession = Prisma.WorkoutSessionGetPayload<{ include: typeof sessionInclude }>;
type FullWorkout = Prisma.PlanWorkoutGetPayload<{ include: typeof workoutInclude }>;
export const workoutExerciseRows = Prisma.sql`
  COALESCE((SELECT jsonb_agg(to_jsonb(pe) || jsonb_build_object('exercise', to_jsonb(e)) ORDER BY pe."order")
    FROM "PlanExercise" AS pe JOIN "Exercise" AS e ON e."id" = pe."exerciseId"
    WHERE pe."planWorkoutId" = w."id"), '[]'::jsonb)
`;
export function workoutDto(workout: FullWorkout) {
  return { id: workout.id, title: workout.title, day: workout.dayOfWeek, focus: workout.focus, exercises: workout.exercises.map(item => ({ ...item.exercise, muscleGroup: item.muscleGroup || item.exercise.muscleGroup, planExerciseId: item.id, sets: item.targetSets, reps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes })) };
}
export function sessionDto(session: FullSession) {
  return {
    id: session.id, planId: session.planWorkoutId, title: session.title || session.planWorkout?.title || "Тренировка",
    startedAt: session.startedAt.toISOString(), finishedAt: session.finishedAt?.toISOString(), cancelledAt: session.cancelledAt?.toISOString(),
    exercises: session.exercises.map(item => ({ ...item.exercise, muscleGroup: item.muscleGroup || item.exercise.muscleGroup, sets: item.targetSets, reps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes })),
    sets: session.exercises.flatMap(item => item.sets.map(set => ({ id: set.id, exerciseId: item.exerciseId, name: item.exercise.name, reps: set.reps, weight: Number(set.weight), durationSeconds: set.durationSeconds, completedAt: set.completedAt.toISOString() }))),
    feedback: session.feedback[0] || null,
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
  if (!session.planWorkoutId) return;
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
    const active = await tx.workoutSession.findFirst({ where: { userId, finishedAt: null, cancelledAt: null }, orderBy: { startedAt: "desc" }, include: sessionInclude });
    if (active) {
      if (planId && planId !== active.planWorkoutId) throw new ApiError(409, "Сначала завершите или отмените текущую тренировку.");
      await snapshot(tx, active);
      return { session: sessionDto(await ownSession(tx, userId, active.id)), resumed: true };
    }
    const workout = await tx.planWorkout.findFirst({ where: { ...(planId ? { id: planId } : {}), program: { userId, archivedAt: null } }, include: workoutInclude, orderBy: { dayOfWeek: "asc" } });
    if (!workout || !workout.exercises.length) throw new ApiError(400, "Выберите день программы с упражнениями.");
    const created = await tx.workoutSession.create({ data: { userId, title: workout.title, planWorkoutId: workout.id, exercises: { create: workout.exercises.map(item => ({ exerciseId: item.exerciseId, order: item.order, targetSets: item.targetSets, targetReps: item.targetReps, restSeconds: item.restSeconds, metric: item.metric, notes: item.notes, muscleGroup: item.muscleGroup })) } }, include: sessionInclude });
    return { session: sessionDto(created), resumed: false };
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
    const item = await tx.sessionExercise.findUnique({ where: { sessionId_exerciseId: { sessionId, exerciseId: values.exerciseId } } });
    if (!item) throw new ApiError(400, "Упражнение отсутствует в тренировке.");
    if ((item.metric === "seconds") !== Boolean(values.durationSeconds)) throw new ApiError(400, "Для этого упражнения используйте правильную единицу измерения.");
    const data = { reps: values.reps, weight: values.weight, durationSeconds: values.durationSeconds ?? null };
    if (setId) {
      const result = await tx.setLog.updateMany({ where: { id: setId, sessionExerciseId: item.id }, data });
      if (!result.count) throw new ApiError(404, "Подход не найден.");
    } else {
      await tx.setLog.upsert({ where: { sessionExerciseId_clientKey: { sessionExerciseId: item.id, clientKey: values.requestId } }, update: {}, create: { sessionExerciseId: item.id, clientKey: values.requestId, ...data } });
    }
    return sessionDto(await ownSession(tx, userId, sessionId));
  });
}
export async function deleteSet(userId: string, sessionId: string, setId: string) {
  return locked(userId, async tx => {
    const session = await ownSession(tx, userId, sessionId);
    if (session.finishedAt || session.cancelledAt) throw new ApiError(409, "Тренировка уже закрыта.");
    const result = await tx.setLog.deleteMany({ where: { id: setId, sessionExercise: { sessionId } } });
    if (!result.count) throw new ApiError(404, "Подход не найден.");
    return sessionDto(await ownSession(tx, userId, sessionId));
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
  const [context] = await retryConnectionRead(() => prisma.$queryRaw<TrainingContext[]>`
    WITH recent AS (
      SELECT id, "finishedAt" FROM "WorkoutSession"
      WHERE "userId" = ${userId} AND "finishedAt" IS NOT NULL
      ORDER BY "finishedAt" DESC LIMIT 10
    )
    SELECT COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', r."finishedAt" AT TIME ZONE 'UTC', 'sets', totals.sets, 'volume', totals.volume
      ) ORDER BY r."finishedAt" DESC)
      FROM recent r
      CROSS JOIN LATERAL (
        SELECT count(*) AS sets, COALESCE(sum(l.reps * l.weight), 0) AS volume
        FROM "SessionExercise" e JOIN "SetLog" l ON l."sessionExerciseId" = e.id
        WHERE e."sessionId" = r.id
      ) totals
    ), '[]'::jsonb) AS workouts, COALESCE((
      SELECT jsonb_agg(jsonb_build_object('rating', f.rating, 'effort', f.effort, 'notes', f.notes) ORDER BY f."createdAt" DESC)
      FROM (SELECT rating, effort, notes, "createdAt" FROM "Feedback" WHERE "userId" = ${userId}
            ORDER BY "createdAt" DESC LIMIT 10) f
    ), '[]'::jsonb) AS feedback
  `);
  return {
    ...context,
    workouts: context.workouts.map(workout => ({ ...workout, date: new Date(workout.date).toISOString() })),
  };
}

export async function reserveGeneration(userId: string, input: Questionnaire, requestId: string) {
  const { provider, model } = aiConfig();
  const daily = Math.min(100, Math.max(1, Math.trunc(Number(process.env.AI_DAILY_LIMIT)) || 10));
  const requestKey = `${userId}:${requestId}`;
  const [run] = await prisma.$queryRaw<Array<{
    status: string; id: string; programId: string | null; output: Prisma.JsonValue;
  }>>`
    SELECT decision AS status, run_id AS id, program_id AS "programId", output
    FROM public.forma_reserve_generation(${userId}, ${requestKey}, ${inputHash(input)}, ${provider}, ${model}, ${daily}::integer)
  `;
  switch (run.status) {
    case "completed":
    case "running":
      return run;
    case "quota":
      throw new ApiError(429, "Лимит генераций исчерпан. Повторите позже.", "quota_exceeded");
    case "busy":
      throw new ApiError(409, "Эта программа ещё создаётся. Подождите.", "ai_running");
    case "expired":
      throw new ApiError(409, "Предыдущая попытка прервалась. Повторите генерацию.", "ai_expired");
    default:
      throw new ApiError(409, "Предыдущая попытка завершилась ошибкой. Начните новую генерацию.");
  }
}

export async function completeGeneration(userId: string, runId: string, result: { program: GeneratedProgram; provider: string; latencyMs: number }) {
  const [saved] = await prisma.$queryRaw<SavedProgramRow[]>`
    SELECT id, (created_at AT TIME ZONE 'UTC')::text AS "createdAt", workouts
    FROM public.forma_complete_generation(${userId}, ${runId}, ${JSON.stringify(result.program)}::jsonb, ${result.provider}, ${result.latencyMs}::integer)
  `;
  if (!saved) throw new ApiError(409, "Эта попытка генерации уже завершена.");
  return savedProgramDto(saved, result.program);
}
