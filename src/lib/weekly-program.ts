import type { GeneratedProgram } from "./ai";
import { experienceLevel, goals, type FitnessProfile, type GymExercise } from "./fitness-profile";
import { plannedRestSeconds } from "./workout-rest";
import { exerciseCatalog, exercisesForGym } from "./exercise-catalog";
type ExerciseKey = keyof typeof exercisesForGym;
type SplitDay = { title: string; mainGroups: string[]; accessoryGroup?: string; exercises: ExerciseKey[] };

const chest: ExerciseKey[] = ["benchPress", "inclinePress", "pecDeck"];
const back: ExerciseKey[] = ["pulldown", "row", "oneArmRow"];
const legs: ExerciseKey[] = ["legPress", "legCurl", "legExtension"];
const biceps: ExerciseKey[] = ["curl", "hammerCurl"];
const triceps: ExerciseKey[] = ["tricepsPushdown", "tricepsExtension"];

const chestDay: SplitDay = { title: "Грудь + бицепс", mainGroups: ["Грудь"], accessoryGroup: "Бицепс", exercises: [...chest, ...biceps] };
const backDay: SplitDay = { title: "Спина + трицепс", mainGroups: ["Спина"], accessoryGroup: "Трицепс", exercises: [...back, ...triceps] };
const legDay: SplitDay = { title: "Ноги + кор", mainGroups: ["Ноги"], accessoryGroup: "Кор", exercises: [...legs, "plank", "deadBug"] };
const shoulderDay: SplitDay = { title: "Плечи + кор", mainGroups: ["Плечи"], accessoryGroup: "Кор", exercises: ["shoulderPress", "lateralRaise", "reverseFly", "birdDog"] };
const coreDay: SplitDay = { title: "Кор", mainGroups: ["Кор"], exercises: ["plank", "deadBug", "birdDog", "crunch"] };
const armDay: SplitDay = { title: "Бицепс + трицепс", mainGroups: ["Бицепс", "Трицепс"], exercises: [...biceps, ...triceps] };
const lightLegDay: SplitDay = { title: "Ноги · облегчённый день", mainGroups: ["Ноги"], exercises: ["legCurl", "legExtension", "calfRaise", "deadBug"] };
const splits: SplitDay[][] = [
  [{ title: "Всё тело", mainGroups: ["Ноги", "Грудь", "Спина"], exercises: [...legs, ...chest, ...back, "plank"] }],
  [{ title: "Ноги + грудь", mainGroups: ["Ноги", "Грудь"], exercises: [...legs, ...chest, "plank"] }, backDay],
  [chestDay, backDay, legDay],
  [chestDay, backDay, legDay, shoulderDay],
  [chestDay, backDay, legDay, shoulderDay, coreDay],
  [chestDay, backDay, legDay, shoulderDay, armDay, coreDay],
  [chestDay, backDay, legDay, shoulderDay, armDay, lightLegDay, coreDay],
];

export function weeklySplit(days: number) {
  return splits[days - 1];
}

const targets = {
  strength: "5–8",
  muscle: "8–12",
  fat_loss: "10–15",
  health: "8–12",
};

const variations: Record<"female" | "male", Partial<Record<ExerciseKey, string>>> = {
  female: {
    pecDeck: "Разведение гантелей лёжа",
    oneArmRow: "Тяга гантелей с опорой грудью",
    hammerCurl: "Сгибание рук с гантелями на наклонной скамье",
  },
  male: {
    pecDeck: "Сведение рук в кроссовере",
    oneArmRow: "Тяга Т-грифа с опорой грудью",
    hammerCurl: "Концентрированное сгибание с гантелью",
  },
};

export function programVariations(sex: FitnessProfile["sex"]) {
  return sex && sex !== "unspecified" ? variations[sex] : undefined;
}

export function buildWeeklyProgram(profile: FitnessProfile): GeneratedProgram {
  const count = profile.days.length;
  const sets = experienceLevel(profile.gymYears) === "beginner" || count >= 5 ? 2 : 3;
  const variants = programVariations(profile.sex);
  const days = weeklySplit(count).map(({ title, exercises: exerciseKeys }, index) => {
    const exercises = exerciseKeys.map(key => {
      const benchmark = profile.benchmarks[key as GymExercise];
      const variantName = !benchmark ? variants?.[key] : undefined;
      const variant = variantName && exerciseCatalog.find(exercise => exercise.name === variantName);
      const exercise = variant || exercisesForGym[key];
      const restSeconds = plannedRestSeconds(exercise, profile.goal);
      if (key === "plank") return {
        ...exercise, sets, reps: "15–30", restSeconds, metric: "seconds" as const,
        notes: "Закончите подход, если становится трудно сохранять положение.",
      };
      const target = targets[profile.goal];
      const high = Number(target.split("–")[1]);
      return {
        ...exercise, sets, restSeconds, metric: "reps" as const,
        reps: benchmark && benchmark.reps < high ? String(benchmark.reps) : target,
        notes: benchmark
          ? `Рабочий подход из профиля: ${benchmark.weightKg} кг × ${benchmark.reps}. Сохраняйте запас повторов и при необходимости уменьшите нагрузку.`
          : exercise.equipment === "Без оборудования" ? "Выполняйте в комфортном темпе." : "Начните с комфортного веса и сохраняйте запас повторов.",
      };
    });
    return { day: index + 1, title, focus: title, exercises };
  });
  return {
    title: `Недельный план · ${goals[profile.goal]}`,
    summary: "План для зала по выбранным дням, цели и рабочим подходам. Плановое время включает разминку, отдых между подходами и заминку.",
    safetyNote: profile.limitations
      ? "Текст ограничений сохранён для AI-тренера. Перед тренировкой проверьте, какие упражнения вам подходят."
      : "Оставляйте время на разминку. При боли остановитесь и обратитесь к специалисту.",
    days,
  };
}
