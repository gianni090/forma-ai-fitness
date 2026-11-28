import { requireUser } from "@/lib/auth";
import { json, errorResponse } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { programInclude, sessionInclude, sessionDto, workoutDto } from "@/lib/workouts";
import { computeStats } from "@/lib/stats";
export async function GET() {
  let step = "profile";
  try {
    const user = await requireUser();
    // Let each group of reads release its connections before starting the next.
    step = "programs";
    const programs = await prisma.program.findMany({ where: { userId: user.id }, include: programInclude, orderBy: { createdAt: "desc" }, take: 100 });
    step = "recent-workouts";
    const recent = await prisma.workoutSession.findMany({ where: { userId: user.id, finishedAt: { gte: new Date(Date.now() - 35 * 86400_000) } }, include: sessionInclude });
    step = "active-workout";
    const active = await prisma.workoutSession.findFirst({ where: { userId: user.id, finishedAt: null, cancelledAt: null }, include: sessionInclude, orderBy: { startedAt: "desc" } });
    step = "workout-count";
    const total = await prisma.workoutSession.count({ where: { userId: user.id, finishedAt: { not: null } } });
    step = "response";
    return json({ user: { name: user.name, weeklyGoal: user.weeklyGoal, timezone: user.timezone, questionnaire: user.questionnaire, activeProgramId: user.activeProgramId }, programs: programs.map(program => ({ id: program.id, name: program.name, archivedAt: program.archivedAt, createdAt: program.createdAt, data: program.versions[0]?.data, workouts: program.planWorkouts.map(workoutDto) })), active: active ? sessionDto(active) : null, stats: { ...computeStats(recent.map(sessionDto), new Date(), user.timezone), total }, aiConfigured: (process.env.AI_PROVIDER === "ollama" && process.env.NODE_ENV !== "production") || Boolean(process.env.OPENROUTER_API_KEY), demo: process.env.AUTH_DEMO_MODE === "true" && process.env.NODE_ENV !== "production" });
  } catch (error) { return errorResponse(error, `GET /api/me (${step})`); }
}
