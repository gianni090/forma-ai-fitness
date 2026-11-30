import { weekdays, type FitnessProfile } from "@/lib/fitness-profile";
import { WarmupDetails } from "./WarmupDetails";
import type { Workout } from "@/lib/types";
import styles from "@/app/page.module.css";

export function WeeklyCalendar({ workouts, today, goal, disabled, onStart }: {
  workouts: Workout[];
  today: number;
  goal: FitnessProfile["goal"];
  disabled: boolean;
  onStart: (id: string) => void;
}) {
  return <ol className={styles.weeklyCalendar} aria-label="Расписание с понедельника по воскресенье">
    {weekdays.map(day => {
      const workout = workouts.find(item => item.weekday === day.id);
      return <li key={day.id} className={styles.calendarDay} aria-current={day.id === today ? "date" : undefined}>
        <strong>{day.name}{day.id === today && <span className={styles.badge}>Сегодня</span>}</strong>
        {workout ? <>
          <span>{workout.title}</span>
          <small>{workout.durationMinutes ? `Около ${workout.durationMinutes} мин · ` : ""}{workout.exercises.length} упр.</small>
          <WarmupDetails exercises={workout.exercises} goal={goal} warmup={workout.warmup} />
          <button className={styles.textButton} disabled={disabled || !workout.exercises.length} onClick={() => onStart(workout.id)} aria-label={`Начать тренировку · ${day.name}`}>Начать →</button>
        </> : <small>Отдых</small>}
      </li>;
    })}
  </ol>;
}
