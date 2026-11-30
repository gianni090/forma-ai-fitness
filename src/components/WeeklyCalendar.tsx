import { weekdays } from "@/lib/fitness-profile";
import type { Workout } from "@/lib/types";
import styles from "@/app/page.module.css";

export function WeeklyCalendar({ workouts, today, disabled, onStart }: {
  workouts: Workout[];
  today: number;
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
          <small>Около {workout.durationMinutes} мин · {workout.exercises.length} упр.</small>
          <button className={styles.textButton} disabled={disabled} onClick={() => onStart(workout.id)} aria-label={`Начать тренировку · ${day.name}`}>Начать →</button>
        </> : <small>Отдых</small>}
      </li>;
    })}
  </ol>;
}
