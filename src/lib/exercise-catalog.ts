import { atlasExercises } from "./exercise-atlases";
import { expandedExercises } from "./exercise-expansion";
import { gymExercises } from "./fitness-profile";
import { muscleGroups } from "./muscle-groups";

export const activityCategories = ["Кардио", "Разминка"] as const;
export const exerciseCategories = [...muscleGroups, ...activityCategories] as const;

export const exercisesForGym = {
  ...gymExercises,
  legCurl: { ...gymExercises.legCurl, muscleGroup: "Ноги" },
  calfRaise: { ...gymExercises.calfRaise, muscleGroup: "Ноги" },
  legExtension: { name: "Разгибание ног в тренажёре", muscleGroup: "Ноги", equipment: "Тренажёры" },
  inclinePress: { name: "Жим гантелей на наклонной скамье", muscleGroup: "Грудь", equipment: "Гантели" },
  pecDeck: { name: "Сведение рук в тренажёре", muscleGroup: "Грудь", equipment: "Тренажёры" },
  oneArmRow: { name: "Тяга гантели одной рукой", muscleGroup: "Спина", equipment: "Гантели" },
  hammerCurl: { name: "Молотковые сгибания рук", muscleGroup: "Бицепс", equipment: "Гантели" },
  tricepsExtension: { name: "Разгибание рук с гантелью из-за головы", muscleGroup: "Трицепс", equipment: "Гантели" },
  lateralRaise: { name: "Подъём гантелей в стороны", muscleGroup: "Плечи", equipment: "Гантели" },
  reverseFly: { name: "Обратные разведения в тренажёре", muscleGroup: "Плечи", equipment: "Тренажёры" },
  plank: { name: "Планка", muscleGroup: "Кор", equipment: "Без оборудования" },
  deadBug: { name: "Мёртвый жук", muscleGroup: "Кор", equipment: "Без оборудования" },
  birdDog: { name: "Птица-собака", muscleGroup: "Кор", equipment: "Без оборудования" },
  crunch: { name: "Скручивания лёжа", muscleGroup: "Кор", equipment: "Без оборудования" },
} as const;

const starterMovements = [
  { name: "Приседания с собственным весом", muscleGroup: "Ноги", equipment: "Без оборудования" },
  { name: "Отжимания от стены", muscleGroup: "Грудь", equipment: "Без оборудования" },
] as const;

export const exerciseCatalog = [
  ...Object.entries(exercisesForGym).map(([key, exercise]) => ({
    ...exercise, metric: key === "plank" ? "seconds" as const : "reps" as const,
  })),
  ...starterMovements.map(exercise => ({ ...exercise, metric: "reps" as const })),
  ...atlasExercises.map(({ name, muscleGroup, equipment }) => ({
    name, muscleGroup, equipment, metric: name === "Боковая планка на предплечье" ? "seconds" as const : "reps" as const,
  })),
  ...expandedExercises.map(({ name, muscleGroup, equipment, metric }) => ({ name, muscleGroup, equipment, metric })),
];

export function targetLimit(metric: string, category: string) {
  if (metric !== "seconds") return 100;
  if (category === "Кардио") return 3600;
  if (category === "Разминка") return 1800;
  return 600;
}
