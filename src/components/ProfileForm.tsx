"use client";

import { useState, type FormEvent } from "react";
import { ExerciseArtwork, TechniqueButton } from "./ExerciseGuide";
import type { ExerciseGuideItem } from "@/lib/exercise-guides";
import { goals, gymExercises, sessionMinutes, weekdays, type FitnessProfile, type GymExercise } from "@/lib/fitness-profile";
import { exerciseCatalog } from "@/lib/exercise-catalog";
import { hasIntake } from "@/lib/health-intake";
import { collectHealthIntake, HealthIntakeForm } from "./HealthIntakeForm";
import type { DashboardData } from "@/lib/types";
import styles from "@/app/page.module.css";

export type ProfileUpdate = { name: string; timezone: string; weeklyGoal: number; fitnessProfile: FitnessProfile; healthConsent: boolean; createPlan: boolean };
const benchmarks = Object.entries(gymExercises) as [GymExercise, (typeof gymExercises)[GymExercise]][];
const exerciseNames = [...new Set(exerciseCatalog.map(item => item.name))].sort((a, b) => a.localeCompare(b, "ru"));

export function ProfileForm({ user, busy, onSave, onTechnique, healthConsent }: {
  user: DashboardData["user"];
  healthConsent: boolean;
  busy: string;
  onSave: (profile: ProfileUpdate) => void;
  onTechnique: (exercise: ExerciseGuideItem) => void;
}) {
  const profile = user.fitnessProfile;
  const [days, setDays] = useState(profile?.days ?? [1, 3, 5, 2, 4, 6, 7].slice(0, user.weeklyGoal));
  const [goal, setGoal] = useState(profile?.goal ?? user.questionnaire?.goal ?? "muscle");
  const [excludedExercises, setExcludedExercises] = useState(profile?.excludedExercises ?? []);
  const [error, setError] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const numeric = (name: string) => text(name) === "" ? null : Number(text(name));
    const workingSets: FitnessProfile["benchmarks"] = {};
    for (const [id, exercise] of benchmarks) {
      const weightKg = numeric(`${id}-weight`);
      const reps = numeric(`${id}-reps`);
      if (weightKg === null && reps === null) continue;
      if (weightKg === null || reps === null) {
        setError(`Укажите и вес, и повторы для упражнения «${exercise.name}».`);
        return;
      }
      workingSets[id] = { weightKg, reps };
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intake = collectHealthIntake(fields);
    if (intake.aerobic && !intake.aerobic.weekdays.some(day => days.includes(day))) {
      setError("В основном расписании должен быть хотя бы один день из допуска врача.");
      return;
    }
    onSave({
      name: text("name"), timezone: text("timezone"), weeklyGoal: days.length,
      fitnessProfile: {
        heightCm: numeric("heightCm"), weightKg: numeric("weightKg"), age: numeric("age"), gymYears: numeric("gymYears"),
        sex: text("sex") as FitnessProfile["sex"], goal, days, benchmarks: workingSets, limitations: text("limitations"),
        excludedExercises,
        healthIntake: hasIntake(intake) ? intake : null,
      },
      healthConsent: fields.has("healthConsent"),
      createPlan: submitter?.value === "plan",
    });
  }

  return <form className={styles.stack} onSubmit={submit}>
    <div className={styles.formGrid}>
      <label>Имя<input name="name" required maxLength={60} defaultValue={user.name} /></label>
      <label>Часовой пояс<input name="timezone" required maxLength={100} defaultValue={user.timezone} list="timezones" /></label>
      <datalist id="timezones"><option>Europe/Moscow</option><option>Europe/Berlin</option><option>Asia/Yekaterinburg</option><option>Asia/Novosibirsk</option><option>UTC</option></datalist>
      <label>Рост, см<input name="heightCm" type="number" min={50} max={260} step="0.1" defaultValue={profile?.heightCm ?? ""} /></label>
      <label>Вес, кг<input name="weightKg" type="number" min={15} max={500} step="0.1" defaultValue={profile?.weightKg ?? ""} /></label>
      <label>Возраст, лет<input name="age" type="number" min={1} max={120} defaultValue={profile?.age ?? ""} /></label>
      <label>Пол<select name="sex" aria-label="Пол" defaultValue={profile?.sex ?? "unspecified"}>
        <option value="unspecified">Не указывать</option><option value="female">Женский</option><option value="male">Мужской</option>
      </select></label>
      <label>Стаж в зале, лет<input name="gymYears" type="number" min={0} max={100} step="0.1" defaultValue={profile?.gymYears ?? ""} /></label>
      <label>Цель<select name="goal" aria-label="Цель" value={goal} onChange={event => setGoal(event.target.value as FitnessProfile["goal"])}>{Object.entries(goals).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    <fieldset className={styles.equipment}>
      <legend>Дни тренировок</legend>
      <div className={styles.actions}>{weekdays.map(day => <button type="button" key={day.id} aria-label={day.name} aria-pressed={days.includes(day.id)} disabled={Boolean(busy)} className={`${styles.chip} ${days.includes(day.id) ? styles.chipActive : ""}`} onClick={() => setDays(current => current.includes(day.id) ? current.filter(id => id !== day.id) : [...current, day.id])}>{day.short}</button>)}</div>
      <p className={styles.subtitle} aria-live="polite">{days.length ? `Занятий в неделю: ${days.length} · около ${sessionMinutes(days.length, goal)} мин на занятие` : "Выберите хотя бы один день."}</p>
    </fieldset>
    <fieldset className={styles.equipment}>
      <legend>Текущие рабочие подходы</legend>
      <p className={styles.subtitle}>Укажите вес и число повторов для знакомых упражнений. Для гантелей указывайте вес одной гантели.</p>
      <div className={styles.benchmarkList}>{benchmarks.map(([id, exercise]) => <div className={styles.benchmarkRow} key={id}>
        <div className={styles.benchmarkExercise}><ExerciseArtwork exercise={exercise} /><div><strong>{exercise.name}</strong><small>{exercise.muscleGroup}</small><TechniqueButton exercise={exercise} onOpen={onTechnique} /></div></div>
        <label>Вес, кг<input aria-label={`${exercise.name} — вес, кг`} name={`${id}-weight`} type="number" min={0} max={1000} step="0.1" defaultValue={profile?.benchmarks[id]?.weightKg ?? ""} /></label>
        <label>Повторы<input aria-label={`${exercise.name} — повторы`} name={`${id}-reps`} type="number" min={1} max={100} defaultValue={profile?.benchmarks[id]?.reps ?? ""} /></label>
      </div>)}</div>
    </fieldset>
    <fieldset className={styles.equipment}>
      <legend>Здоровье и ограничения</legend>
      <label>Физические ограничения<textarea name="limitations" maxLength={500} defaultValue={profile?.limitations ?? user.questionnaire?.limitations ?? ""} placeholder="Например, приседания со штангой запрещены, жим ногами разрешён." /></label>
      <p className={styles.subtitle}>Укажите, какие движения исключить и какую нагрузку разрешил врач. Например, «Кардиолог разрешил спокойную ходьбу на дорожке до 10 минут».</p>
      <label>Исключить упражнение<select value="" disabled={Boolean(busy) || excludedExercises.length >= 30} onChange={event => {
        const name = event.target.value;
        if (name) setExcludedExercises(current => [...current, name]);
      }}>
        <option value="">Выберите упражнение из каталога</option>
        {exerciseNames.filter(name => !excludedExercises.includes(name)).map(name => <option key={name}>{name}</option>)}
      </select></label>
      {excludedExercises.length > 0 && <div className={styles.actions}>{excludedExercises.map(name => <button key={name} type="button" className={styles.chip} aria-label={`Снять запрет: ${name}`} onClick={() => setExcludedExercises(current => current.filter(item => item !== name))} disabled={Boolean(busy)}>{name} ×</button>)}</div>}
    </fieldset>
    <HealthIntakeForm intake={profile?.healthIntake} />
    <label className={styles.consent}><input type="checkbox" name="healthConsent" defaultChecked={healthConsent} />Разрешаю отправлять ограничения, тренировочный профиль и сообщения в Groq для автоматической коррекции плана.</label>
    <p className={styles.subtitle}>Пол можно указать для подбора вариантов вспомогательных упражнений. Вес и объём подбираются по цели, стажу и рабочим подходам.</p>
    {error && <p className={styles.notice} role="alert">{error}</p>}
    <div className={styles.actions}>
      <button className={styles.secondaryButton} disabled={Boolean(busy) || !days.length}>Сохранить профиль</button>
      <button className={styles.startButton} value="plan" disabled={Boolean(busy) || !days.length}>Сохранить и составить план</button>
    </div>
  </form>;
}
