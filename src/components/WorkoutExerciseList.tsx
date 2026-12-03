"use client";

import type { ExerciseGuideItem } from "@/lib/exercise-guides";
import { activityCategories } from "@/lib/exercise-catalog";
import type { Exercise, SetEntry } from "@/lib/types";
import { formatDuration } from "@/lib/workout-rest";
import { recommendedWeight, type WeightReferences } from "@/lib/workout-load";
import { ExerciseArtwork, TechniqueButton } from "./ExerciseGuide";
import styles from "@/app/page.module.css";

type ActiveWorkout = {
  selectedId?: string;
  sets: SetEntry[];
  disabled: boolean;
  onSelect: (id: string) => void;
};

const kilograms = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const emptyReferences: WeightReferences = {};

function exerciseTarget(item: Exercise) {
  if (item.metric !== "seconds") return `${item.reps} повт.`;
  const seconds = item.reps.split(/\s*[-–]\s*/).map(Number);
  return seconds.every(Number.isFinite) ? seconds.map(formatDuration).join(" – ") : `${item.reps} сек`;
}

export function WorkoutExerciseList({ exercises, active, onTechnique, references = emptyReferences }: {
  exercises: Exercise[];
  active?: ActiveWorkout;
  onTechnique: (exercise: ExerciseGuideItem) => void;
  references?: WeightReferences;
}) {
  return <ul className={styles.exerciseList} aria-label="Упражнения">
    {exercises.map(item => {
      const selected = active?.selectedId === item.id;
      const isActivity = activityCategories.some(category => category === item.muscleGroup);
      const load = isActivity ? undefined : recommendedWeight(item, references);
      const details = <>
        <ExerciseArtwork exercise={item} />
        <span className={styles.exerciseInfo}>
          <strong>{item.name}</strong>
          <small>{item.timeCap !== undefined ? `До ${formatDuration(item.timeCap)}` : `${item.sets} × ${exerciseTarget(item)} · отдых ${formatDuration(item.restSeconds)}`}</small>
          {item.timeCap !== undefined && <small className={styles.weightHint}>{item.notes}</small>}
          {!isActivity && <small className={styles.weightHint}>{item.light ? "Облегчённый подход · без ориентира по прежнему весу" : item.weightCap !== undefined ? `По назначению · до ${kilograms.format(item.weightCap)} кг` : item.equipment === "Без оборудования" ? "Собственный вес"
            : item.metric === "seconds" ? "Выберите комфортный вес"
              : load !== undefined ? `Ориентир веса · ${kilograms.format(load)} кг${item.equipment === "Гантели" ? " на гантель" : ""}`
              : "Ориентир веса появится после записи подхода"}</small>}
          {active && <small>Подходы {active.sets.filter(set => set.exerciseId === item.id).length} / {item.sets}</small>}
        </span>
      </>;
      return <li className={`${styles.exerciseRow} ${selected ? styles.exerciseSelected : ""}`} key={item.id}>
        {active ? <button type="button" className={styles.exercise} disabled={active.disabled} aria-pressed={selected} onClick={() => active.onSelect(item.id)}>{details}</button>
          : <div className={styles.exercise}>{details}</div>}
        <TechniqueButton exercise={item} onOpen={onTechnique} />
      </li>;
    })}
  </ul>;
}
