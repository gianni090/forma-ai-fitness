import { requireUser } from "@/lib/auth";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";
import { profileUpdateSchema } from "@/lib/validation";
import { sessionMinutes } from "@/lib/fitness-profile";
import { buildWeeklyProgram } from "@/lib/weekly-program";
import { locked, persistProgram } from "@/lib/workouts";
export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const parsed = profileUpdateSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new ApiError(400, issue?.path.includes("days") || issue?.path.includes("gymYears")
        ? issue.message : "Проверьте имя, часовой пояс и значения в профиле.");
    }
    const { createPlan, fitnessProfile, ...profile } = parsed.data;
    const saved = await locked(user.id, async tx => {
      const values = fitnessProfile ? { ...profile, fitnessProfile, weeklyGoal: fitnessProfile.days.length } : profile;
      await tx.user.update({ where: { id: user.id }, data: values });
      if (!fitnessProfile || !createPlan) return { user: values };
      const program = await persistProgram(tx, user.id, buildWeeklyProgram(fitnessProfile), "weekly", {
        weekdays: fitnessProfile.days,
        durationMinutes: sessionMinutes(fitnessProfile.days.length, fitnessProfile.goal),
      });
      return { user: values, programId: program.id };
    });
    return json(saved);
  } catch (error) { return errorResponse(error); }
}
