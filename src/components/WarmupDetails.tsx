import { workoutWarmup, type WarmupStep } from "@/lib/workout-warmup";
import type { FitnessProfile } from "@/lib/fitness-profile";
import type { Exercise } from "@/lib/types";
import styles from "@/app/page.module.css";

export function WarmupDetails({ exercises, goal, warmup, expanded = false }: {
  exercises: Exercise[];
  goal: FitnessProfile["goal"];
  warmup?: WarmupStep[];
  expanded?: boolean;
}) {
  const steps = warmup ?? (exercises.length ? workoutWarmup(exercises, goal) : []);
  if (!steps.length) return null;
  return <details className={styles.warmup} open={expanded || undefined}>
    <summary><strong>Разминка</strong><span>≈ {steps.reduce((minutes, step) => minutes + step.minutes, 0)} мин</span></summary>
    <ol>{steps.map(step => <li key={step.title}>
      <strong>{step.title}</strong><span>{step.minutes} мин</span>
      <p>{step.instructions}</p>
    </li>)}</ol>
  </details>;
}
