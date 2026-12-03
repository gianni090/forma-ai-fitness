import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { assertSameOrigin, ApiError, errorResponse, json, readBody } from "@/lib/errors";
import { prepareHealth, finishHealth, healthInfo } from "@/lib/health-coach";
import { readHealth } from "@/lib/health-policy";
import { locked } from "@/lib/workouts";
import { prisma } from "@/lib/prisma";
import { localScheduleEdit } from "@/lib/schedule-command";

export const maxDuration = 60;
const messageSchema = z.object({
  id: z.uuid(), text: z.string().trim().min(1).max(900), consent: z.boolean(), prescription: z.boolean().optional(),
}).refine(input => input.prescription || input.consent || localScheduleEdit(input.text) !== undefined);
export async function GET() {
  try {
    const user = await requireUser();
    return json({ ...healthInfo(user), turns: readHealth(user.healthCoach, user.fitnessProfile ?? user.questionnaire).turns });
  } catch (error) { return errorResponse(error); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const owner = await requireUser();
    const parsed = messageSchema.safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError(400, "Введите сообщение до 900 символов и подтвердите отправку в Groq.");
    const { id, text } = parsed.data;
    const result = await locked(owner.id, async tx => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: owner.id } });
      return prepareHealth(tx, user, text, "chat", id, parsed.data.consent, user.fitnessProfile, parsed.data.prescription);
    });
    await finishHealth(result);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    return json({ ...healthInfo(user), turns: readHealth(user.healthCoach, user.fitnessProfile ?? user.questionnaire).turns });
  } catch (error) { return errorResponse(error); }
}
