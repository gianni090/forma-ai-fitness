import { requireUser } from "@/lib/auth";
import { randomUUID } from "node:crypto";
import { prepareHealth, finishHealth } from "@/lib/health-coach";
import { readHealth } from "@/lib/health-policy";
import { readBody, assertSameOrigin, json, errorResponse, ApiError } from "@/lib/errors";
import { profileUpdateSchema } from "@/lib/validation";
import { fitnessProfileSchema, sessionMinutes } from "@/lib/fitness-profile";
import { buildWeeklyProgram } from "@/lib/weekly-program";
import { locked, persistProgram } from "@/lib/workouts";
import { exerciseCatalog } from "@/lib/exercise-catalog";
const catalogNames = new Set(exerciseCatalog.map(item => item.name));
export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const parsed = profileUpdateSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new ApiError(400, issue?.path.includes("days") || issue?.path.includes("gymYears") || issue?.path.includes("healthIntake")
        ? issue.message : "Проверьте имя, часовой пояс и значения в профиле.");
    }
    const { createPlan, fitnessProfile: incomingFitness, healthConsent, ...profile } = parsed.data;
    if (incomingFitness?.excludedExercises?.some(name => !catalogNames.has(name)))
      throw new ApiError(400, "Для исключений выберите упражнения из каталога.");
    const saved = await locked(user.id, async tx => {
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      const state = readHealth(current.healthCoach, current.fitnessProfile ?? current.questionnaire);
      const consent = healthConsent ?? state.consent;
      const previousFitness = fitnessProfileSchema.safeParse(current.fitnessProfile).data;
      const choices = incomingFitness?.excludedExercises ?? previousFitness?.excludedExercises;
      const intake = incomingFitness?.healthIntake === undefined ? previousFitness?.healthIntake : incomingFitness.healthIntake;
      const fitnessProfile = incomingFitness && { ...incomingFitness, ...(choices && { excludedExercises: [...new Set(choices)] }),
        ...(intake !== undefined && { healthIntake: intake }),
      };
      const aerobic = fitnessProfile?.healthIntake?.aerobic;
      if (aerobic && (fitnessProfile.healthIntake?.clearance !== "restricted" || !aerobic.weekdays.some(day => fitnessProfile.days.includes(day))))
        throw new ApiError(400, "Укажите допуск врача и выберите хотя бы один разрешённый день в расписании.");
      const previousText = previousFitness?.limitations || "";
      const text = fitnessProfile?.limitations ?? previousText;
      const changed = text !== previousText || (text && consent && (!state.consent || !current.healthCoach));
      const coach = changed ? await prepareHealth(tx, current, text, "profile", randomUUID(), consent, fitnessProfile ?? current.fitnessProfile) : {};
      const intakeChanged = JSON.stringify(intake ?? null) !== JSON.stringify(previousFitness?.healthIntake ?? null);
      if (!changed && (consent !== state.consent || intakeChanged && state.pending)) {
        const latest = state.turns.at(-1);
        if (state.pending && latest && !latest.reply) latest.reply = "Профиль обновлён. Последующие ответы будут учитывать новую анкету.";
        await tx.user.update({ where: { id: user.id }, data: { healthCoach: { ...state, consent, pending: null } } });
      }
      const values = fitnessProfile ? { ...profile, fitnessProfile, weeklyGoal: fitnessProfile.days.length } : profile;
      await tx.user.update({ where: { id: user.id }, data: values });
      if (!fitnessProfile || !createPlan) return { user: values, coach };
      const program = await persistProgram(tx, user.id, buildWeeklyProgram(fitnessProfile), "weekly", {
        weekdays: fitnessProfile.days,
        durationMinutes: sessionMinutes(fitnessProfile.days.length, fitnessProfile.goal),
      });
      return { user: values, programId: program.id, coach };
    });
    await finishHealth(saved.coach);
    return json({ user: saved.user, programId: saved.programId });
  } catch (error) { return errorResponse(error); }
}
