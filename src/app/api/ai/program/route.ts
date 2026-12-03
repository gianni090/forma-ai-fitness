import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { generateProgram, questionnaireSchema } from "@/lib/ai";
import { reserveGeneration, trainingContext, completeGeneration, programInclude, plannedWorkout } from "@/lib/workouts";
import { workoutHealthPolicy } from "@/lib/health-policy";
import { prisma } from "@/lib/prisma";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";
import { experienceLevel, fitnessProfileSchema, sessionMinutes } from "@/lib/fitness-profile";
export const maxDuration = 180;
const schema = questionnaireSchema.extend({ requestId: z.string().uuid() });
async function generationResponse(userId: string, programId: string | null, output: unknown, resumed = false) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const policy = workoutHealthPolicy(user.healthCoach, user.fitnessProfile ?? user.questionnaire);
  let program = output;
  if ((policy.mode !== "normal" || policy.excludedNames?.length) && programId) {
    const saved = await prisma.program.findFirstOrThrow({ where: { id: programId, userId }, include: programInclude });
    program = { title: saved.name, summary: policy.note, safetyNote: policy.note, days: saved.planWorkouts.map(day => plannedWorkout(user, day)) };
  }
  return json({ program, programId, resumed }, resumed ? 200 : 201);
}
export async function POST(request: Request) {
  let runId: string | undefined;
  const started = Date.now();
  try {
    assertSameOrigin(request); const user = await requireUser();
    const parsed = schema.safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError(400, "Проверьте анкету и доступное оборудование.");
    const { requestId, ...questionnaire } = parsed.data;
    const { data: profile } = fitnessProfileSchema.safeParse(user.fitnessProfile);
    const goal = profile?.goal ?? questionnaire.goal;
    const daysPerWeek = profile?.days.length ?? questionnaire.daysPerWeek;
    const input = {
      ...questionnaire, goal, daysPerWeek, durationMinutes: sessionMinutes(daysPerWeek, goal),
      level: profile ? experienceLevel(profile.gymYears) : questionnaire.level,
      limitations: profile?.limitations ?? questionnaire.limitations,
    };
    const schedule = profile && { weekdays: profile.days, durationMinutes: input.durationMinutes };
    const run = await reserveGeneration(user.id, input, requestId); runId = run.id;
    if (run.status === "completed") return await generationResponse(user.id, run.programId, run.output, true);
    const result = await generateProgram(input, { ...await trainingContext(user.id), profile });
    const programId = await completeGeneration(user, run.id, input, result, schedule);
    return await generationResponse(user.id, programId, result.program);
  } catch (error) {
    if (runId) await prisma.aiRun.updateMany({ where: { id: runId, status: "running" }, data: { status: "failed", latencyMs: Date.now() - started, error: error instanceof ApiError ? error.code : "internal_error" } }).catch(() => undefined);
    return errorResponse(error);
  }
}

