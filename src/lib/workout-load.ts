import type { FitnessProfile } from "./fitness-profile";
import { gymExercises, type GymExercise } from "./fitness-profile";

type Movement = { name: string; equipment: string };
export type WeightReference = { weight: number; reps: number };
export type WeightReferences = Record<string, WeightReference>;

export function movementKey({ name, equipment }: Movement) {
  return `${equipment}:${name.toLocaleLowerCase("ru").trim().replace(/ё/g, "е").replace(/\s+/g, " ")}`;
}

export function weightReferences(
  sets: (Movement & WeightReference & { completedAt: Date; cancelled: boolean })[],
  profile?: FitnessProfile,
) {
  const references = new Map<string, WeightReference>();
  const latest = new Map<string, number>();
  for (const set of sets) {
    if (set.cancelled || set.weight <= 0 || set.reps <= 0) continue;
    const key = movementKey(set);
    const timestamp = set.completedAt.getTime();
    if ((latest.get(key) ?? -Infinity) >= timestamp) continue;
    latest.set(key, timestamp);
    references.set(key, { weight: set.weight, reps: set.reps });
  }
  for (const [id, value] of Object.entries(profile?.benchmarks ?? {})) {
    if (value) references.set(movementKey(gymExercises[id as GymExercise]), { weight: value.weightKg, reps: value.reps });
  }
  return Object.fromEntries(references);
}

export function recommendedWeight(target: Movement & { metric: string; reps: string }, references: WeightReferences) {
  if (target.metric === "seconds" || target.equipment === "Без оборудования") return undefined;
  const reference = references[movementKey(target)];
  if (!reference || !(reference.weight > 0 && reference.reps > 0)) return undefined;
  const planned = Number(target.reps.match(/^\d+/)?.[0]);
  // Keep the known load when the planned reps fit the recorded working set.
  if (!planned || planned <= reference.reps) return reference.weight;
  const adjusted = reference.weight * (30 + Math.min(reference.reps, 20)) / (30 + planned);
  const roundedDown = Math.floor(adjusted * 2) / 2;
  return roundedDown > 0 ? roundedDown : undefined;
}
