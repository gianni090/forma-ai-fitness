"use client";

import { useEffect, useRef } from "react";
import { exerciseGuide, type ExerciseGuideItem } from "@/lib/exercise-guides";
import styles from "@/app/page.module.css";

// The rows of the atlas are cropped to match the spacing of the artwork.
const rows = [0, 275, 529, 796, 1019, 1254];

export function ExerciseArtwork({ exercise, large = false }: { exercise: ExerciseGuideItem; large?: boolean }) {
  const guide = exerciseGuide(exercise.name);
  const tile = guide?.tile ?? (exercise.equipment === "Без оборудования" ? 24 : 23);
  const sheet = guide?.sheet;
  const expanded = sheet && sheet !== "original";
  const row = Math.floor(tile / 5);
  const height = rows[row + 1] - rows[row];
  return <span aria-hidden="true" className={`${styles.exerciseArtwork} ${large ? styles.exerciseArtworkLarge : ""}`} style={{
    backgroundImage: expanded ? `url("/exercises-${sheet}.webp")` : undefined,
    backgroundPosition: expanded ? `${(tile % 4) * 100 / 3}% ${Math.floor(tile / 4) * 100 / 3}%`
      : `${(tile % 5) * 25}% ${rows[row] / (1254 - height) * 100}%`,
    backgroundSize: expanded ? "400% 400%" : `500% ${1254 / height * 100}%`,
  }} />;
}

export function TechniqueButton({ exercise, onOpen }: { exercise: ExerciseGuideItem; onOpen: (exercise: ExerciseGuideItem) => void }) {
  return <button type="button" className={styles.guideButton} onClick={() => onOpen(exercise)} aria-label={`Техника: ${exercise.name}`}>
    Техника <span aria-hidden="true">↗</span>
  </button>;
}

export function ExerciseGuideDialog({ exercise, onClose }: { exercise: ExerciseGuideItem; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  const guide = exerciseGuide(exercise.name);
  const notes = exercise.notes?.trim();
  const steps = exercise.technique ?? guide?.steps;
  return <dialog ref={dialog} className={styles.guideDialog} aria-labelledby="technique-title" onClose={onClose}>
    <header className={styles.guideHeader}>
      <div>
        <p className={styles.eyebrow}>Техника упражнения</p>
        <h2 id="technique-title">{exercise.name}</h2>
        <p className={styles.subtitle}>{[exercise.muscleGroup, exercise.equipment].filter(Boolean).join(" · ")}</p>
      </div>
      <form method="dialog"><button className={styles.closeButton} aria-label="Закрыть технику">×</button></form>
    </header>
    <ExerciseArtwork exercise={exercise} large />
    {steps ? <ol className={styles.guideSteps}>{steps.map(step => <li key={step}>{step}</li>)}</ol>
      : !notes && <p className={styles.guideNotes}>Общая подсказка: начните с лёгкой нагрузки и проверьте исходное положение. Двигайтесь плавно в комфортной амплитуде.</p>}
    {notes && <div className={styles.guideNotes}><strong>{guide ? "Заметка к плану" : "Подсказка из плана"}</strong><p>{notes}</p></div>}
  </dialog>;
}
