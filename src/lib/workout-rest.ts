import type { FitnessProfile } from "./fitness-profile";

type Movement = { name: string; muscleGroup: string };
export const defaultWorkSets = 4;
export const exerciseTransitionSeconds = 10;
const goalAdjustment = { strength: -5, muscle: 10, fat_loss: -15, health: 0 };

export function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes} мин${remainder ? ` ${remainder} сек` : ""}` : `${seconds} сек`;
}

function restRange({ name, muscleGroup }: Movement) {
  const movement = name.toLocaleLowerCase("ru");
  const group = muscleGroup.toLocaleLowerCase("ru");
  if (/ног|бед|ягод|икр|квадриц|голен/.test(group) || /жим ног|присед|выпад|становая/.test(movement)) {
    const compound = /жим ног|присед|выпад|тяга|пресс/.test(movement);
    return compound ? { min: 120, base: 155, max: 210 } : { min: 120, base: 135, max: 180 };
  }
  if (/плеч|дельт/.test(group)) return { min: 60, base: /жим/.test(movement) ? 80 : 70, max: 90 };
  if (/груд|спин/.test(group)) return /жим|тяг|подтяг|отжим/.test(movement)
    ? { min: 90, base: 120, max: 180 } : { min: 60, base: 85, max: 120 };
  return { min: 60, base: 70, max: 105 };
}

export function plannedRestSeconds(exercise: Movement, goal: FitnessProfile["goal"]) {
  const { min, base, max } = restRange(exercise);
  return Math.min(max, Math.max(min, base + goalAdjustment[goal]));
}

type WorkSet = { weight: number; reps: number };

export function restAfterSet(
  exercise: Movement & { restSeconds: number; sets?: number },
  completed: WorkSet,
  previous: WorkSet[],
  workoutSets: number,
  reference?: WorkSet,
  afterAnotherExercise = false,
) {
  const { min, max } = restRange(exercise);
  const base = exercise.restSeconds;
  // Keep the rest entered manually when it is outside the automatic range.
  if (base < min || base > max) return base;

  const knownWeight = reference?.weight || previous.reduce((maxWeight, set) => Math.max(maxWeight, set.weight), 0);
  const heavier = completed.weight > 0 && (
    (knownWeight > 0 && completed.weight >= knownWeight * 1.05) ||
    (completed.reps <= 6 && (knownWeight === 0 || completed.weight >= knownWeight * 0.9))
  );
  const extraForExercise = Math.min(previous.length, 4) * 5;
  const extraForPlan = Math.min(2, Math.max(0, (exercise.sets ?? 3) - 3)) * 5;
  const extraForSession = workoutSets - previous.length >= 8 ? 5 : 0;
  const extra = (heavier ? 30 : 0) + extraForExercise + extraForPlan + extraForSession + (afterAnotherExercise ? exerciseTransitionSeconds : 0);
  return Math.min(max, base + extra);
}
