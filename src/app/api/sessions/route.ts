import { z } from "zod";
import { requireIdentity, requireUser } from "@/lib/auth";
import { readSessionHistory } from "@/lib/session-history";
import { startSession } from "@/lib/workouts";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";
export async function GET(request: Request) {
  let step = "auth";
  try {
    const user = await requireIdentity();
    step = "history";
    const cursor = new URL(request.url).searchParams.get("cursor");
    return json(await readSessionHistory(user.id, cursor || null));
  } catch (error) { return errorResponse(error, `GET /api/sessions (${step})`); }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request); const user = await requireUser(); const parsed = z.object({ planId: z.string().min(1).max(100).optional() }).safeParse(await readBody(request));
    if (!parsed.success) throw new ApiError(400, "Выберите тренировку.");
    const result = await startSession(user.id, parsed.data.planId);
    return json(result, result.resumed ? 200 : 201);
  } catch (error) { return errorResponse(error); }
}

