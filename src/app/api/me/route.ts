import { requireUser } from "@/lib/auth";
import { readDashboard } from "@/lib/dashboard";
import { json, errorResponse } from "@/lib/errors";
import { computeStats } from "@/lib/stats";
import { fitnessQuestionnaireSchema, questionnaireSchema } from "@/lib/questionnaire";

export async function GET(request?: Request) {
  let step = "profile";
  try {
    const user = await requireUser();
    const now = new Date();
    const since = new Date(now.getTime() - 35 * 86400_000);
    step = "dashboard";
    const summaryOnly = request !== undefined && new URL(request.url).searchParams.get("view") === "summary";
    const { programs, active, recent, total } = await readDashboard(user.id, since, summaryOnly);

    const savedQuestionnaire = fitnessQuestionnaireSchema.safeParse(user.questionnaire);
    return json({
      user: {
        name: user.name,
        weeklyGoal: user.weeklyGoal,
        timezone: user.timezone,
        activeProgramId: user.activeProgramId,
        onboardingRequired: !savedQuestionnaire.success,
        questionnaire: savedQuestionnaire.success ? savedQuestionnaire.data : questionnaireSchema.safeParse(user.questionnaire).data ?? null,
      },
      programs,
      active,
      stats: { ...computeStats(recent, now, user.timezone), total },
      aiConfigured: (process.env.AI_PROVIDER === "ollama" && process.env.NODE_ENV !== "production") || Boolean(process.env.OPENROUTER_API_KEY),
      demo: process.env.AUTH_DEMO_MODE === "true" && process.env.NODE_ENV !== "production",
    });
  } catch (error) {
    return errorResponse(error, `GET /api/me (${step})`);
  }
}
