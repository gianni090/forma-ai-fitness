"use client";

import { useState } from "react";
import { activityCategories, exerciseCatalog, exerciseCategories } from "@/lib/exercise-catalog";
import { type ExerciseEquipment } from "@/lib/fitness-profile";
import { muscleGroups } from "@/lib/muscle-groups";
import type { ExerciseGuideItem } from "@/lib/exercise-guides";
import { ExerciseArtwork, TechniqueButton } from "./ExerciseGuide";
import styles from "@/app/page.module.css";

const normalize = (value: string) => value.toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
const sections = [
  { id: "all", label: "Все" }, { id: "strength", label: "Силовые" },
  { id: "cardio", label: "Кардио" }, { id: "warmup", label: "Разминка" },
] as const;
type Section = typeof sections[number]["id"];
type Category = typeof exerciseCategories[number];
const modes = ["Растяжка", "Подвижность", "Валик", "Резинка", "Кардиотренажёры"] as const;
type WarmupMode = typeof modes[number];

function warmupMode(exercise: typeof exerciseCatalog[number]): WarmupMode {
  if (exercise.equipment === "Валик") return "Валик";
  if (exercise.name.startsWith("Растяжка")) return "Растяжка";
  if (exercise.equipment === "Резинка") return "Резинка";
  if (exercise.name.startsWith("Размин")) return "Кардиотренажёры";
  return "Подвижность";
}

export function ExerciseLibrary({ onTechnique }: { onTechnique: (item: ExerciseGuideItem) => void }) {
  const [query, setQuery] = useState("");
  const [section, setSection] = useState<Section>("all");
  const [group, setGroup] = useState<Category | "">("");
  const [equipment, setEquipment] = useState<ExerciseEquipment | "">("");
  const [mode, setMode] = useState<WarmupMode | "">("");
  const sectionExercises = exerciseCatalog.filter(exercise => {
    if (section === "cardio") return exercise.muscleGroup === "Кардио";
    if (section === "warmup") return exercise.muscleGroup === "Разминка";
    return section === "all" || !activityCategories.some(category => category === exercise.muscleGroup);
  });
  const availableEquipment = [...new Set(sectionExercises.map(exercise => exercise.equipment))];
  const matching = sectionExercises.filter(exercise =>
    (!group || exercise.muscleGroup === group) && (!equipment || equipment === exercise.equipment) &&
    (!mode || mode === warmupMode(exercise)) && normalize(exercise.name).includes(normalize(query)),
  );
  return <section className={styles.panel}>
    <div className={styles.panelHeader}><div><h2>Каталог упражнений</h2><p>Упражнения можно добавить в тренировку через редактор плана.</p></div></div>
    <div className={styles.actions} role="group" aria-label="Раздел каталога">
      {sections.map(item => <button type="button" key={item.id} aria-pressed={section === item.id}
        className={`${styles.chip} ${section === item.id ? styles.chipActive : ""}`}
        onClick={() => { setSection(item.id); setGroup(""); setEquipment(""); setMode(""); }}>{item.label}</button>)}
    </div>
    <div className={`${styles.formGrid} ${styles.libraryFilters}`}>
      <label>Поиск по названию<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Например, эллипс" /></label>
      {(section === "all" || section === "strength") && <label>Категория<select aria-label="Категория" value={group} onChange={event => setGroup(event.target.value as Category | "")}>
        <option value="">Все группы</option>{(section === "all" ? exerciseCategories : muscleGroups).map(item => <option key={item} value={item}>{item}</option>)}
      </select></label>}
      {section === "warmup" && <label>Вид разминки<select aria-label="Вид разминки" value={mode} onChange={event => setMode(event.target.value as WarmupMode | "")}>
        <option value="">Все виды</option>{modes.map(item => <option key={item} value={item}>{item}</option>)}
      </select></label>}
      <label>Оборудование<select aria-label="Оборудование" value={equipment} onChange={event => setEquipment(event.target.value as ExerciseEquipment | "")}>
        <option value="">Всё оборудование</option>{availableEquipment.map(item => <option key={item} value={item}>{item}</option>)}
      </select></label>
    </div>
    {!matching.length && <p className={styles.emptyState}>По этому запросу упражнений нет.</p>}
    <ul className={styles.libraryGrid}>{matching.map(exercise => <li key={exercise.name} className={styles.libraryExercise}>
      <ExerciseArtwork exercise={exercise} />
      <div><strong>{exercise.name}</strong><small>{exercise.muscleGroup} · {exercise.equipment}</small></div>
      <TechniqueButton exercise={exercise} onOpen={onTechnique} />
    </li>)}</ul>
  </section>;
}
