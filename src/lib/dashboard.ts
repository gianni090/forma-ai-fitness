import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { type StatSession } from "./stats";
import { sessionDto, workoutDto } from "./workouts";

type Session = Parameters<typeof sessionDto>[0];
type SessionExercise = Session["exercises"][number];
type SessionSet = SessionExercise["sets"][number];
type Feedback = Session["feedback"][number];

type ActiveWorkout = Pick<Session, "id" | "userId" | "planWorkoutId" | "title" | "planWorkout"> & {
  startedAt: string;
  exercises: Array<Omit<SessionExercise, "sets"> & {
    sets: Array<Omit<SessionSet, "completedAt" | "weight"> & { completedAt: string; weight: string }>;
  }>;
  feedback: Array<Omit<Feedback, "createdAt"> & { createdAt: string }>;
};

type DashboardRow = {
  programs: Array<{
    id: string;
    name: string;
    archivedAt: string | null;
    createdAt: string;
    version: { data: Prisma.JsonValue } | null;
    planWorkouts: Array<Parameters<typeof workoutDto>[0]>;
  }>;
  active: ActiveWorkout | null;
  recent: Array<{ finishedAt: string; cancelledAt: string | null; sets: StatSession["sets"] }>;
  total: bigint;
};

function queryDashboard(userId: string, since: Date) {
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
          'version', (SELECT jsonb_build_object('data', v."data") FROM "ProgramVersion" AS v
                      WHERE v."programId" = p."id" ORDER BY v."version" DESC LIMIT 1),
          'planWorkouts', COALESCE((
            SELECT jsonb_agg(to_jsonb(w) || jsonb_build_object('exercises', COALESCE((
              SELECT jsonb_agg(to_jsonb(pe) || jsonb_build_object('exercise', to_jsonb(e)) ORDER BY pe."order")
              FROM "PlanExercise" AS pe JOIN "Exercise" AS e ON e."id" = pe."exerciseId"
              WHERE pe."planWorkoutId" = w."id"
            ), '[]'::jsonb)) ORDER BY w."dayOfWeek")
            FROM "PlanWorkout" AS w WHERE w."programId" = p."id"
          ), '[]'::jsonb)
        ) ORDER BY p."createdAt" DESC)
        FROM programs AS p
      ), '[]'::jsonb) AS programs,
      (
        SELECT to_jsonb(s) || jsonb_build_object(
          'startedAt', s."startedAt" AT TIME ZONE 'UTC',
          'planWorkout', (SELECT jsonb_build_object('title', w."title") FROM "PlanWorkout" AS w
                          WHERE w."id" = s."planWorkoutId"),
          'exercises', COALESCE((
            SELECT jsonb_agg(to_jsonb(se) || jsonb_build_object(
              'exercise', to_jsonb(e),
              'sets', COALESCE((
                SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object(
                  'completedAt', l."completedAt" AT TIME ZONE 'UTC', 'weight', l."weight"::text
                ) ORDER BY l."completedAt")
                FROM "SetLog" AS l WHERE l."sessionExerciseId" = se."id"
              ), '[]'::jsonb)
            ) ORDER BY se."order")
            FROM "SessionExercise" AS se JOIN "Exercise" AS e ON e."id" = se."exerciseId"
            WHERE se."sessionId" = s."id"
          ), '[]'::jsonb),
          'feedback', COALESCE((
            SELECT jsonb_build_array(to_jsonb(f) || jsonb_build_object('createdAt', f."createdAt" AT TIME ZONE 'UTC'))
            FROM "Feedback" AS f WHERE f."sessionId" = s."id" LIMIT 1
          ), '[]'::jsonb)
        )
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

export async function readDashboard(userId: string, since: Date) {
  let rows: DashboardRow[];
  try {
    rows = await queryDashboard(userId, since);
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P1017") throw error;
    rows = await queryDashboard(userId, since);
  }

  const { programs, active, recent, total } = rows[0];
  return {
    programs: programs.map(({ archivedAt, createdAt, planWorkouts, version, ...program }) => ({
      ...program,
      archivedAt: archivedAt ? new Date(archivedAt).toISOString() : null,
      createdAt: new Date(createdAt).toISOString(),
      data: version?.data,
      workouts: planWorkouts.map(workoutDto),
    })),
    active: active ? sessionDto({
      ...active,
      startedAt: new Date(active.startedAt),
      finishedAt: null,
      cancelledAt: null,
      exercises: active.exercises.map(({ sets, ...exercise }) => ({
        ...exercise,
        sets: sets.map(set => ({ ...set, completedAt: new Date(set.completedAt), weight: new Prisma.Decimal(set.weight) })),
      })),
      feedback: active.feedback.map(entry => ({ ...entry, createdAt: new Date(entry.createdAt) })),
    }) : null,
    recent: recent.map(({ cancelledAt, ...session }) => ({ ...session, cancelledAt: cancelledAt ?? undefined })),
    total: Number(total),
  };
}
