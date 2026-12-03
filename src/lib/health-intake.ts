import { z } from "zod";

export const medicalContexts = {
  injury: "Текущая травма",
  postoperative: "Восстановление после операции",
  cardiac: "Сердце, сосуды или давление",
} as const;
export const urgentSymptoms = {
  chestPain: "Боль или давление в груди сейчас",
  breathlessness: "Выраженная одышка в покое сейчас",
  fainting: "Недавний обморок или предобморочное состояние сейчас",
} as const;
export const activityLevels = { sedentary: "Мало движения", moderate: "Умеренно активный", active: "Регулярно тренируюсь" } as const;
export const approvedAerobicMovements = [
  "Ходьба на беговой дорожке",
  "Кардио на горизонтальном велотренажёре",
  "Кардио на вертикальном велотренажёре",
] as const;

const detail = z.string().trim().max(350);
export const aerobicApprovalSchema = z.object({
  exercise: z.enum(approvedAerobicMovements),
  minutes: z.number().int().min(1).max(60),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7).transform(days => [...new Set(days)].sort((a, b) => a - b)),
  intensity: z.enum(["light", "moderate"]),
  pulseCap: z.number().int().positive().max(240).nullable(),
});
export type AerobicApproval = z.infer<typeof aerobicApprovalSchema>;
export const healthIntakeSchema = z.object({
  contexts: z.array(z.enum(Object.keys(medicalContexts) as (keyof typeof medicalContexts)[])).max(3),
  redFlags: z.array(z.enum(Object.keys(urgentSymptoms) as (keyof typeof urgentSymptoms)[])).max(3),
  diagnoses: detail,
  affectedAreas: detail,
  operations: detail,
  devices: detail,
  symptoms: detail,
  movementLimits: detail,
  purpose: detail,
  previousActivity: z.enum(["", "sedentary", "moderate", "active"]),
  tolerance: detail,
  medication: detail,
  readings: detail,
  clearance: z.enum(["unknown", "restricted", "noExercise"]),
  aerobic: aerobicApprovalSchema.nullable(),
});
export type HealthIntake = z.infer<typeof healthIntakeSchema>;
export function hasIntake(intake?: HealthIntake | null) {
  return !!intake && (intake.clearance !== "unknown" || Boolean(intake.aerobic) || intake.contexts.length > 0 || intake.redFlags.length > 0
    || Boolean(intake.diagnoses || intake.affectedAreas || intake.operations || intake.devices || intake.symptoms || intake.movementLimits
      || intake.purpose || intake.previousActivity || intake.tolerance || intake.medication || intake.readings));
}

export function describeIntake(intake: HealthIntake) {
  const medical = [intake.contexts.map(context => medicalContexts[context]).join(", "), intake.diagnoses, intake.affectedAreas, intake.operations, intake.devices].filter(Boolean);
  const training = [
    intake.previousActivity && activityLevels[intake.previousActivity],
    intake.tolerance,
    intake.symptoms,
    intake.movementLimits,
    intake.purpose && `Цель: ${intake.purpose}`,
    intake.aerobic && `${intake.aerobic.exercise}, до ${intake.aerobic.minutes} мин в назначенные дни`,
    intake.clearance === "noExercise" && "Врач временно запретил тренировки",
  ].filter(Boolean);
  return { medical: medical.join(" · "), training: training.join(" · ") };
}

export function intakeQuestions(intake: HealthIntake | null | undefined, reason: "cardiac" | "recovery") {
  const questions = [];
  if (!intake || intake.clearance === "unknown") {
    questions.push(reason === "cardiac"
      ? "Что кардиолог разрешил делать и какие пределы нагрузки, длительности или пульса он указал?"
      : "Какие движения, амплитуду и нагрузку разрешил лечащий специалист?");
  } else if (reason === "cardiac" && intake.clearance === "restricted" && !intake.aerobic) {
    questions.push("Какое движение разрешено и какие дни, интенсивность и предел времени указаны в допуске?");
  }
  if (reason === "cardiac") {
    if (!intake?.tolerance) questions.push("Как сейчас переносите обычную ходьбу или подъём по лестнице?");
    if (!intake?.medication) questions.push("Есть ли лекарства, которые влияют на пульс или давление?");
  } else {
    if (!intake?.operations) questions.push("Если была операция, когда она прошла и на каком этапе восстановление?");
    if (!intake?.movementLimits) questions.push("Какая область затронута и какие движения вызывают боль или ограничение?");
  }
  return questions;
}
