import { requireUser } from "@/lib/auth";
import { ApiError, assertSameOrigin, errorResponse, json, readBody } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { fitnessQuestionnaireSchema } from "@/lib/questionnaire";

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const parsed = fitnessQuestionnaireSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.flatten().fieldErrors.limitations?.[0] ?? "Проверьте ответы анкеты.");
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { questionnaire: parsed.data },
      select: { id: true },
    });
    return json({ questionnaire: parsed.data });
  } catch (error) {
    return errorResponse(error, "PUT /api/profile/questionnaire");
  }
}
