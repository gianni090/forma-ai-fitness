import { requireUser } from "@/lib/auth";
import { json, errorResponse } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { programInclude, sessionInclude, sessionDto, workoutDto } from "@/lib/workouts";
import { computeStats, type StatSession } from "@/lib/stats";

type RecentWorkout = {
  finishedAt: Date;
  cancelledAt: Date | null;
  sets: StatSession["sets"];
};

export async function GET() {
  let step = "profile";
  try {
    const user = await requireUser();
    // Let each group of reads release its connections before starting the next.
    step = "programs";
    const programs = await prisma.program.findMany({ where: { userId: user.id }, include: programInclude, orderBy: { createdAt: "desc" }, take: 100 });
    step = "recent-workouts";
    const now = new Date();
    const since = new Date(now.getTime() - 35 * 86400_000);
    const recent = await prisma.$queryRaw<RecentWorkout[]>`
      SELECT session."finishedAt", session."cancelledAt",
             COALESCE((
               SELECT jsonb_agg(
                 jsonb_build_object(
                   'reps', log."reps",
                   'weight', log."weight"::double precision,
                   'durationSeconds', log."durationSeconds"
                 )
                 ORDER BY exercise."order", log."completedAt"
               )
               FROM "SessionExercise" AS exercise
               JOIN "SetLog" AS log ON log."sessionExerciseId" = exercise."id"
               WHERE exercise."sessionId" = session."id"
             ), '[]'::jsonb) AS sets
      FROM "WorkoutSession" AS session
      WHERE session."userId" = ${user.id} AND session."finishedAt" >= ${since}
    `;
    step = "active-workout";
    const active = await prisma.workoutSession.findFirst({ where: { userId: user.id, finishedAt: null, cancelledAt: null }, include: sessionInclude, orderBy: { startedAt: "desc" } });
    step = "workout-count";
    const total = await prisma.workoutSession.count({ where: { userId: user.id, finishedAt: { not: null } } });
    step = "response";
    const statsSessions = recent.map(({ finishedAt, cancelledAt, sets }) => ({
      finishedAt: finishedAt.toISOString(),
      cancelledAt: cancelledAt?.toISOString(),
      sets,
    }));
    return json({ user: { name: user.name, weeklyGoal: user.weeklyGoal, timezone: user.timezone, questionnaire: user.questionnaire, activeProgramId: user.activeProgramId }, programs: programs.map(program => ({ id: program.id, name: program.name, archivedAt: program.archivedAt, createdAt: program.createdAt, data: program.versions[0]?.data, workouts: program.planWorkouts.map(workoutDto) })), active: active ? sessionDto(active) : null, stats: { ...computeStats(statsSessions, now, user.timezone), total }, aiConfigured: (process.env.AI_PROVIDER === "ollama" && process.env.NODE_ENV !== "production") || Boolean(process.env.OPENROUTER_API_KEY), demo: process.env.AUTH_DEMO_MODE === "true" && process.env.NODE_ENV !== "production" });
  } catch (error) { return errorResponse(error, `GET /api/me (${step})`); }
}
