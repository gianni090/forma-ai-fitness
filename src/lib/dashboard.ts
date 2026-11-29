import { Prisma } from "@prisma/client";
import { prisma, retryConnectionRead } from "./prisma";
import { type StatSession } from "./stats";
import { workoutDto, workoutExerciseRows } from "./workouts";
import { sessionJson, storedSessionDto, type StoredSession } from "./session-history";

type DashboardRow = {
  programs: Array<{
    id: string;
    name: string;
    archivedAt: string | null;
    createdAt: string;
    version: { data: Prisma.JsonValue } | null;
    planWorkouts: Array<Parameters<typeof workoutDto>[0] & { exerciseCount?: number }>;
  }>;
  active: StoredSession | null;
  recent: Array<{ finishedAt: string; cancelledAt: string | null; sets: StatSession["sets"] }>;
  total: bigint;
};

function queryDashboard(userId: string, since: Date, summaryOnly: boolean) {
  const versionData = summaryOnly
    ? Prisma.sql`jsonb_build_object('summary', v."data"->>'summary', 'safetyNote', v."data"->>'safetyNote')`
    : Prisma.sql`v."data"`;
  const workoutFields = summaryOnly
    ? Prisma.sql`jsonb_build_object('exercises', '[]'::jsonb, 'exerciseCount', (
        SELECT count(*) FROM "PlanExercise" AS pe WHERE pe."planWorkoutId" = w."id"
      ))`
    : Prisma.sql`jsonb_build_object('exercises', ${workoutExerciseRows})`;
  return prisma.$queryRaw<DashboardRow[]>`
    WITH programs AS (
      SELECT p.* FROM "Program" AS p
      WHERE p."userId" = ${userId}
      ORDER BY p."createdAt" DESC
      LIMIT 100
    ), active AS (
      SELECT s.* FROM "WorkoutSession" AS s
      WHERE s."userId" = ${userId} AND s."finishedAt" IS NULL AND s."cancelledAt" IS NULL
      ORDER BY s."startedAt" DESC
      LIMIT 1
    ), finished AS (
      SELECT s."id", s."finishedAt", s."cancelledAt" FROM "WorkoutSession" AS s
      WHERE s."userId" = ${userId} AND s."finishedAt" IS NOT NULL
    )
    SELECT
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p."id", 'name', p."name",
          'archivedAt', p."archivedAt" AT TIME ZONE 'UTC',
          'createdAt', p."createdAt" AT TIME ZONE 'UTC',
          'version', (SELECT jsonb_build_object('data', ${versionData}) FROM "ProgramVersion" AS v
                      WHERE v."programId" = p."id" ORDER BY v."version" DESC LIMIT 1),
          'planWorkouts', COALESCE((
            SELECT jsonb_agg(to_jsonb(w) || ${workoutFields} ORDER BY w."dayOfWeek")
            FROM "PlanWorkout" AS w WHERE w."programId" = p."id"
          ), '[]'::jsonb)
        ) ORDER BY p."createdAt" DESC)
        FROM programs AS p
      ), '[]'::jsonb) AS programs,
      (
        SELECT ${sessionJson}
        FROM active AS s
      ) AS active,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'finishedAt', s."finishedAt" AT TIME ZONE 'UTC',
          'cancelledAt', s."cancelledAt" AT TIME ZONE 'UTC',
          'sets', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'reps', l."reps", 'weight', l."weight"::double precision, 'durationSeconds', l."durationSeconds"
            ) ORDER BY se."order", l."completedAt")
            FROM "SessionExercise" AS se JOIN "SetLog" AS l ON l."sessionExerciseId" = se."id"
            WHERE se."sessionId" = s."id"
          ), '[]'::jsonb)
        ))
        FROM finished AS s WHERE s."finishedAt" >= ${since}
      ), '[]'::jsonb) AS recent,
      (SELECT count(*) FROM finished) AS total
  `;
}

export async function readDashboard(userId: string, since: Date, summaryOnly = false) {
  const [{ programs, active, recent, total }] = await retryConnectionRead(() => queryDashboard(userId, since, summaryOnly));
  return {
    programs: programs.map(({ archivedAt, createdAt, planWorkouts, version, ...program }) => ({
      ...program,
      archivedAt: archivedAt ? new Date(archivedAt).toISOString() : null,
      createdAt: new Date(createdAt).toISOString(),
      data: version?.data,
      workouts: planWorkouts.map(workout => {
        const result = workoutDto(workout);
        return summaryOnly ? { ...result, exerciseCount: workout.exerciseCount } : result;
      }),
    })),
    active: active ? storedSessionDto(active) : null,
    recent: recent.map(({ cancelledAt, ...session }) => ({ ...session, cancelledAt: cancelledAt ?? undefined })),
    total: Number(total),
  };
}
