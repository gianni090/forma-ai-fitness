import { z } from "zod";

export const equipmentOptions = ["Без оборудования", "Гантели", "Штанга", "Тренажёры"] as const;

export const questionnaireSchema = z.object({
  goal: z.enum(["strength", "muscle", "fat_loss", "health"]),
  level: z.enum(["beginner", "intermediate", "advanced"]),
  daysPerWeek: z.number().int().min(1).max(7),
  durationMinutes: z.number().int().min(15).max(180),
  equipment: z.array(z.enum(equipmentOptions)).min(1, "Выберите оборудование или вариант «Без оборудования».").max(4),
  limitations: z.string().trim().max(500).default(""),
});

export const fitnessQuestionnaireSchema = questionnaireSchema.extend({
  ageYears: z.number().int().min(1).max(120),
  activity: z.enum(["low", "occasional", "regular"]),
  limitationStatus: z.enum(["none", "specified", "undisclosed"]),
}).refine(profile => profile.limitationStatus !== "specified" || profile.limitations.length > 0, {
  path: ["limitations"],
  message: "Укажите, какие движения или нагрузки следует исключить.",
}).transform(profile => ({
  ...profile,
  limitations: profile.limitationStatus === "specified" ? profile.limitations : "",
}));

export type Questionnaire = z.infer<typeof questionnaireSchema>;
export type FitnessQuestionnaire = z.infer<typeof fitnessQuestionnaireSchema>;
