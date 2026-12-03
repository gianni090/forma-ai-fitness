import type { FitnessProfile } from "./fitness-profile";
import type { HealthPolicy } from "./health-policy";
import { primaryMuscle } from "./muscle-groups";

export type WarmupStep = { title: string; minutes: number; instructions: string };
const cardio = {
  fat_loss: { title: "Дорожка или эллипс", minutes: 20, instructions: "Начните спокойно, затем немного прибавьте темп. Если тренируетесь дома, подойдёт ходьба. Оставьте силы на рабочие подходы." },
  muscle: { title: "Лёгкая ходьба", minutes: 10, instructions: "Ходьба на дорожке или по залу в разговорном темпе." },
  strength: { title: "Лёгкая ходьба или эллипс", minutes: 6, instructions: "Плавно разогрейтесь, сохраняя силы на тяжёлые подходы." },
  health: { title: "Лёгкая ходьба", minutes: 8, instructions: "Начните в спокойном темпе и постепенно прибавьте." },
};

export function workoutWarmup(exercises: { name: string; muscleGroup: string }[], goal: FitnessProfile["goal"]): WarmupStep[] {
  const groups = new Set(exercises.map(exercise => primaryMuscle(exercise.muscleGroup)));
  const legs = groups.has("Ноги");
  const push = groups.has("Грудь") || groups.has("Плечи") || groups.has("Трицепс");
  const pull = groups.has("Спина") || groups.has("Бицепс");
  const bands = [
    legs ? "Боковые шаги с мини-лентой или лёгкие приседания." : "",
    push ? "Плавное разведение резинки перед грудью и пробное жимовое движение." : "",
    pull ? "Лёгкая тяга резинки к рёбрам, держите корпус неподвижным." : "",
    groups.has("Кор") && !legs ? "Лёгкий жим резинки перед собой с сопротивлением повороту корпуса." : "",
  ].filter(Boolean);
  const rolling = [
    legs ? "Передняя поверхность бедра и икры." : "",
    push || pull || !legs ? "Верхняя часть спины короткими плавными проходами." : "",
  ].filter(Boolean);
  const first = exercises[0];
  return [
    cardio[goal],
    { title: "Валик", minutes: 2, instructions: `${rolling.join(" ")} Используйте мягкое давление и обходите болезненные участки.` },
    { title: "Лёгкая резинка", minutes: 3, instructions: bands.join(" ") || "Сделайте несколько плавных повторов первого движения с лёгкой резинкой или без сопротивления." },
    ...(first ? [{ title: "Пробные подходы", minutes: 3, instructions: `«${first.name}»: один-два спокойных подхода с лёгкой нагрузкой перед рабочими.` }] : []),
  ];
}

export function planWarmup(exercises: { name: string; muscleGroup: string; light?: boolean }[], goal: FitnessProfile["goal"], policy: HealthPolicy, skipCardio = false): WarmupStep[] {
  const first = exercises[0];
  if (!first) return [];
  if (policy.mode === "prescribed" || policy.mode === "walking" || policy.mode === "approvedAerobic") return [{
    title: "Настройка оборудования",
    minutes: 2,
    instructions: `«${first.name}»: подготовьте оборудование и следуйте указанному назначению, включая рекомендации по разминке.`,
  }];
  const standard = policy.mode === "normal" || policy.mode === "noJumps" || policy.mode === "targeted";
  if (standard && !policy.excludedNames?.length && !policy.lightNames.length && !policy.limits?.some(limit => limit.kind !== "dental" && limit.kind !== "barbellSquats")) {
    const steps = workoutWarmup(exercises, goal);
    return skipCardio ? steps.slice(1) : steps;
  }
  return [{
    title: "Подготовка к первому движению",
    minutes: 3,
    instructions: first.light
      ? `«${first.name}»: настройте оборудование и проверьте исходное положение перед запланированным облегчённым подходом.`
      : `«${first.name}»: настройте оборудование и начните с плавного пробного движения с минимальным сопротивлением. Прекратите движение при боли или усилении симптомов.`,
  }];
}
