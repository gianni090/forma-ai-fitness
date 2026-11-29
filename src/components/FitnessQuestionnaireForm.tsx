"use client";

import { useState, type FormEvent } from "react";
import { equipmentOptions, fitnessQuestionnaireSchema, type FitnessQuestionnaire } from "@/lib/questionnaire";
import styles from "@/app/page.module.css";

const goals: Record<FitnessQuestionnaire["goal"], string> = {
  muscle: "Набор мышц",
  strength: "Сила",
  fat_loss: "Снижение веса",
  health: "Общее здоровье",
};
const levels: Record<FitnessQuestionnaire["level"], string> = {
  beginner: "Начинающий",
  intermediate: "Средний",
  advanced: "Продвинутый",
};
const activities: Record<FitnessQuestionnaire["activity"], string> = {
  low: "Мало двигаюсь",
  occasional: "Много хожу или тренируюсь время от времени",
  regular: "Регулярно тренируюсь",
};

type Props = {
  initial: Partial<FitnessQuestionnaire> | null;
  onSave: (profile: FitnessQuestionnaire) => Promise<void>;
  onCancel?: () => void;
  onSignOut?: () => Promise<void>;
  signingOut?: boolean;
};

export function FitnessQuestionnaireForm({ initial, onSave, onCancel, onSignOut, signingOut }: Props) {
  const [draft, setDraft] = useState<Partial<FitnessQuestionnaire>>(initial ?? {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const equipment = draft.equipment ?? [];

  function update<K extends keyof FitnessQuestionnaire>(key: K, value: Partial<FitnessQuestionnaire>[K]) {
    setDraft(current => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || signingOut) return;
    const parsed = fitnessQuestionnaireSchema.safeParse(draft);
    if (!parsed.success) {
      const { equipment, limitations } = parsed.error.flatten().fieldErrors;
      setError(equipment?.[0] ?? limitations?.[0] ?? "Проверьте ответы анкеты.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await onSave(parsed.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить анкету.");
    } finally {
      setSaving(false);
    }
  }

  return <form className={styles.stack} onSubmit={submit}>
    <div className={styles.formGrid}>
      <label>Возраст
        <input type="number" inputMode="numeric" min={1} max={120} required value={draft.ageYears ?? ""}
          onChange={event => update("ageYears", event.target.value === "" ? undefined : event.target.valueAsNumber)} />
      </label>
      <label>Текущая физическая активность
        <select required value={draft.activity ?? ""} onChange={event => update("activity", event.target.value as FitnessQuestionnaire["activity"])}>
          <option value="" disabled>Выберите уровень активности</option>
          {Object.entries(activities).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      <label>Цель
        <select required value={draft.goal ?? ""} onChange={event => update("goal", event.target.value as FitnessQuestionnaire["goal"])}>
          <option value="" disabled>Выберите цель</option>
          {Object.entries(goals).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      <label>Опыт тренировок
        <select required value={draft.level ?? ""} onChange={event => update("level", event.target.value as FitnessQuestionnaire["level"])}>
          <option value="" disabled>Выберите уровень</option>
          {Object.entries(levels).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </label>
      <label>Тренировок в неделю
        <input type="number" min={1} max={7} required value={draft.daysPerWeek ?? ""}
          onChange={event => update("daysPerWeek", event.target.value === "" ? undefined : event.target.valueAsNumber)} />
      </label>
      <label>Минут на тренировку
        <input type="number" min={15} max={180} required value={draft.durationMinutes ?? ""}
          onChange={event => update("durationMinutes", event.target.value === "" ? undefined : event.target.valueAsNumber)} />
      </label>
    </div>
    <fieldset className={styles.equipment}>
      <legend>Доступное оборудование</legend>
      <div className={styles.actions}>{equipmentOptions.map(item => (
        <button type="button" key={item} aria-pressed={equipment.includes(item)}
          className={`${styles.chip} ${equipment.includes(item) ? styles.chipActive : ""}`}
          onClick={() => update("equipment", equipment.includes(item) ? equipment.filter(entry => entry !== item) : [...equipment, item])}>{item}</button>
      ))}</div>
    </fieldset>
    <label>Есть ли ограничения для тренировок?
      <select required value={draft.limitationStatus ?? ""} onChange={event => update("limitationStatus", event.target.value as FitnessQuestionnaire["limitationStatus"])}>
        <option value="" disabled>Выберите ответ</option>
        <option value="none">Нет известных ограничений</option>
        <option value="specified">Есть ограничения</option>
        <option value="undisclosed">Предпочитаю не указывать</option>
      </select>
    </label>
    {draft.limitationStatus === "specified" && <label>Какие движения или нагрузки исключить?
      <textarea required maxLength={500} value={draft.limitations ?? ""}
        onChange={event => update("limitations", event.target.value)}
        placeholder="Например, прыжки или упражнения с опорой на кисти. Достаточно указать ограничения для тренировок." />
    </label>}
    {error && <p className={styles.notice} role="alert">{error}</p>}
    <button className={styles.startButton} disabled={saving || signingOut}>{saving ? "Сохраняем…" : "Сохранить анкету"}</button>
    {onCancel && <button type="button" className={styles.textButton} disabled={saving} onClick={onCancel}>Отмена</button>}
    {onSignOut && <button type="button" className={styles.textButton} disabled={saving || signingOut} onClick={() => void onSignOut()}>Выйти из аккаунта</button>}
  </form>;
}
