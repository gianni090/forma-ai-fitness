import { z } from "zod";
import { healthIntakeSchema } from "./health-intake";

export const goals = {
  muscle: "Набор мышечной массы",
  strength: "Рост силы",
  fat_loss: "Сушка / снижение жира",
  health: "Общее здоровье",
} as const;
export const goalOptions = Object.keys(goals) as (keyof typeof goals)[];
export const equipmentOptions = ["Без оборудования", "Гантели", "Штанга", "Тренажёры", "Резинка", "Валик", "Скакалка", "Степ-платформа", "Ролик для пресса"] as const;
export type ExerciseEquipment = typeof equipmentOptions[number];
export const sexOptions = ["unspecified", "female", "male"] as const;

export const weekdays = [
  { id: 1, short: "Пн", name: "Понедельник" },
  { id: 2, short: "Вт", name: "Вторник" },
  { id: 3, short: "Ср", name: "Среда" },
  { id: 4, short: "Чт", name: "Четверг" },
  { id: 5, short: "Пт", name: "Пятница" },
  { id: 6, short: "Сб", name: "Суббота" },
  { id: 7, short: "Вс", name: "Воскресенье" },
] as const;

export const gymExercises = {
  legPress: { name: "Жим ногами в платформе", muscleGroup: "Ноги", equipment: "Тренажёры" },
  benchPress: { name: "Жим штанги лёжа", muscleGroup: "Грудь", equipment: "Штанга" },
  pulldown: { name: "Вертикальная тяга верхнего блока", muscleGroup: "Спина", equipment: "Тренажёры" },
  legCurl: { name: "Сгибание ног в тренажёре", muscleGroup: "Задняя поверхность бедра", equipment: "Тренажёры" },
  shoulderPress: { name: "Жим гантелей сидя", muscleGroup: "Плечи", equipment: "Гантели" },
  row: { name: "Горизонтальная тяга блока", muscleGroup: "Спина", equipment: "Тренажёры" },
  calfRaise: { name: "Подъём на носки в тренажёре", muscleGroup: "Икры", equipment: "Тренажёры" },
  curl: { name: "Сгибание рук с гантелями", muscleGroup: "Бицепс", equipment: "Гантели" },
  tricepsPushdown: { name: "Разгибание рук на блоке", muscleGroup: "Трицепс", equipment: "Тренажёры" },
} as const;
export type GymExercise = keyof typeof gymExercises;

export const fitnessProfileSchema = z.object({
  heightCm: z.number().min(50).max(260).nullable(),
  weightKg: z.number().min(15).max(500).nullable(),
  age: z.number().int().min(1).max(120).nullable(),
  gymYears: z.number().min(0).max(100).nullable(),
  sex: z.enum(sexOptions).optional(),
  goal: z.enum(goalOptions),
  days: z.array(z.number().int().min(1).max(7)).min(1, "Выберите хотя бы один день недели.").max(7)
    .refine(days => new Set(days).size === days.length, "Дни недели должны быть уникальными.")
    .transform(days => [...days].sort((a, b) => a - b)),
  benchmarks: z.partialRecord(z.enum(Object.keys(gymExercises) as GymExercise[]), z.object({
    weightKg: z.number().min(0).max(1000),
    reps: z.number().int().min(1).max(100),
  })),
  limitations: z.string().trim().max(500),
  excludedExercises: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
  healthIntake: healthIntakeSchema.nullable().optional(),
}).refine(profile => profile.age === null || profile.gymYears === null || profile.gymYears <= profile.age, {
  path: ["gymYears"], message: "Стаж в зале не может превышать возраст.",
});
export type FitnessProfile = z.infer<typeof fitnessProfileSchema>;

export function experienceLevel(years: number | null): "beginner" | "intermediate" | "advanced" {
  if (years === null || years < 1) return "beginner";
  return years < 3 ? "intermediate" : "advanced";
}

const minutesByGoal = {
  strength: [165, 120, 100, 90, 80, 75, 70],
  muscle: [150, 105, 90, 80, 70, 65, 60],
  fat_loss: [135, 95, 80, 70, 65, 60, 55],
  health: [120, 90, 75, 65, 60, 55, 50],
} satisfies Record<FitnessProfile["goal"], number[]>;

export function sessionMinutes(days: number, goal: FitnessProfile["goal"]) {
  return minutesByGoal[goal][days - 1];
}

export function currentWeekday(date: Date, timezone: string) {
  const name = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: timezone }).format(date);
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name) + 1;
}
