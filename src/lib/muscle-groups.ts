export const muscleGroups = ["Ноги", "Грудь", "Бицепс", "Трицепс", "Кор", "Спина", "Плечи"] as const;
export type MuscleGroup = typeof muscleGroups[number];

const aliases: Record<MuscleGroup, RegExp> = {
  Ноги: /ног|бед|бёдр|ягод|икр|квадриц|голен|leg|quad|hamstring|glute|calf|calves/,
  Грудь: /груд|chest|pectoral/,
  Бицепс: /бицепс|bicep/,
  Трицепс: /трицепс|tricep/,
  Кор: /\bcore\b|\babs\b|(?:^|[\s+/])кор(?:$|[\s,+/])|пресс|живот|abdominal|oblique/,
  Спина: /спин|широчайш|трапец|\bback\b|\blats?\b|rhomboid/,
  Плечи: /плеч|дельт|shoulder|deltoid/,
};

export function primaryMuscle(group: string): MuscleGroup | undefined {
  const value = group.trim().toLocaleLowerCase("ru");
  let first: MuscleGroup | undefined;
  let position = Infinity;
  for (const muscle of muscleGroups) {
    const index = value.search(aliases[muscle]);
    if (index >= 0 && index < position) {
      first = muscle;
      position = index;
    }
  }
  return first;
}
