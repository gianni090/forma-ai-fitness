import { goals, weekdays, type FitnessProfile } from "@/lib/fitness-profile";
import { describeIntake, hasIntake } from "@/lib/health-intake";
import type { Workout } from "@/lib/types";
import styles from "@/app/page.module.css";

export function HealthPlanSummary({ profile, name, workouts }: { profile?: FitnessProfile | null; name: string; workouts?: Workout[] }) {
  const intake = profile?.healthIntake;
  if (!profile || !intake || !hasIntake(intake)) return null;
  const description = describeIntake(intake);
  const available = weekdays.filter(day => workouts?.some(workout => workout.weekday === day.id && workout.exercises.length));
  const scheduled = Boolean(available.length || workouts?.some(workout => workout.exercises.length));
  return <section className={styles.panel}>
    <div className={styles.panelHeader}>
      <div>
        <h2>{scheduled ? `Персональная программа для вас, ${name}` : "Профиль здоровья и ограничений"}</h2>
        <p>{[profile.age && `Возраст ${profile.age}`, goals[profile.goal], available.map(day => day.short).join(", ")].filter(Boolean).join(" · ")}</p>
      </div>
      <a className={styles.textButton} href="#profile">Уточнить профиль</a>
    </div>
    <div className={styles.stack}>
      {description.medical && <p><strong>Сведения о здоровье</strong> · {description.medical}</p>}
      {description.training && <p><strong>Самочувствие и нагрузка</strong> · {description.training}</p>}
      {scheduled && <p className={styles.subtitle}>Записывайте выполненную нагрузку и самочувствие в журнале. Оставляйте время на сон и восстановление. Если появились новые симптомы или нагрузка переносится хуже, прервите занятие и уточните допустимую нагрузку со специалистом.</p>}
    </div>
  </section>;
}
