import { requireUser } from "@/lib/auth";
import { json, errorResponse } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { programInclude, sessionInclude, sessionDto, workoutDto } from "@/lib/workouts";
import { computeStats, weeklyMuscleSets } from "@/lib/stats";
import { fitnessProfileSchema } from "@/lib/fitness-profile";
import { weightReferences } from "@/lib/workout-load";
export async function GET() {
  try {
    const user = await requireUser();
    const now = new Date();
    const since = new Date(now.getTime() - 35 * 86400_000);
    const [programs, recent, active, total, logs] = await Promise.all([
      prisma.program.findMany({ where: { userId: user.id }, include: programInclude, orderBy: { createdAt: "desc" }, take: 100 }),
      prisma.workoutSession.findMany({ where: { userId: user.id, finishedAt: { gte: since } }, include: sessionInclude }),
      prisma.workoutSession.findFirst({ where: { userId: user.id, finishedAt: null, cancelledAt: null }, include: sessionInclude, orderBy: { startedAt: "desc" } }),
      prisma.workoutSession.count({ where: { userId: user.id, finishedAt: { not: null } } }),
      prisma.setLog.findMany({
        where: { completedAt: { gte: since, lte: now }, sessionExercise: { session: { userId: user.id } } },
        select: {
          completedAt: true, reps: true, weight: true, durationSeconds: true,
          sessionExercise: { select: {
            muscleGroup: true, exercise: { select: { name: true, muscleGroup: true, equipment: true } },
            session: { select: { cancelledAt: true } },
          } },
        },
      }),
    ]);
    const fitnessProfile = fitnessProfileSchema.safeParse(user.fitnessProfile);
    const recordedSets = logs.map(({ sessionExercise, ...set }) => ({
      ...set, ...sessionExercise.exercise, weight: Number(set.weight),
      muscleGroup: sessionExercise.muscleGroup || sessionExercise.exercise.muscleGroup,
      cancelled: Boolean(sessionExercise.session.cancelledAt),
    }));
    return json({
      user: { name: user.name, weeklyGoal: user.weeklyGoal, timezone: user.timezone, questionnaire: user.questionnaire, fitnessProfile: fitnessProfile.data ?? null, activeProgramId: user.activeProgramId },
      programs: programs.map(program => ({ id: program.id, name: program.name, archivedAt: program.archivedAt, createdAt: program.createdAt, data: program.versions[0]?.data, workouts: program.planWorkouts.map(workoutDto) })),
      active: active ? sessionDto(active) : null,
      stats: { ...computeStats(recent.map(sessionDto), now, user.timezone), total, muscleSets: weeklyMuscleSets(recordedSets, now, user.timezone) },
      weightReferences: weightReferences(recordedSets, fitnessProfile.data),
      aiConfigured: (process.env.AI_PROVIDER === "ollama" && process.env.NODE_ENV !== "production") || Boolean(process.env.OPENROUTER_API_KEY),
      demo: process.env.AUTH_DEMO_MODE === "true" && process.env.NODE_ENV !== "production",
    });
  } catch (error) { return errorResponse(error); }
}
