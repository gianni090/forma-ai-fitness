import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { generateProgram } from "@/lib/ai";
import { fitnessQuestionnaireSchema } from "@/lib/questionnaire";
import { reserveGeneration, trainingContext, completeGeneration } from "@/lib/workouts";
import { prisma } from "@/lib/prisma";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";
export const maxDuration = 180;
const schema = z.object({ requestId: z.string().uuid() });
export async function POST(request: Request) {
  let runId: string | undefined;
  let step = "profile";
  const started = Date.now();
  try {
    assertSameOrigin(request); const user = await requireUser();
    const parsed = schema.safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError(400, "Не удалось начать генерацию. Попробуйте снова.");
    const questionnaire = fitnessQuestionnaireSchema.safeParse(user.questionnaire);
    if (!questionnaire.success) throw new ApiError(409, "Сначала заполните анкету тренировок.", "questionnaire_required");
    const { requestId } = parsed.data;
    const input = questionnaire.data;
    step = "reserve";
    const run = await reserveGeneration(user.id, input, requestId); runId = run.id;
    if (run.status === "completed") return json({ program: run.output, programId: run.programId, resumed: true });
    step = "history";
    const history = await trainingContext(user.id);
    step = "provider";
    const result = await generateProgram(input, history);
    step = "save";
    const savedProgram = await completeGeneration(user.id, run.id, result);
    return json({ program: result.program, programId: savedProgram.id, savedProgram }, 201);
  } catch (error) {
    if (runId) await prisma.aiRun.updateMany({ where: { id: runId, status: "running" }, data: { status: "failed", latencyMs: Date.now() - started, error: error instanceof ApiError ? error.code : "internal_error" } }).catch(() => undefined);
    return errorResponse(error, `POST /api/ai/program (${step})`);
  }
}

