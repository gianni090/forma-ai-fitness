"use client";

import type { Questionnaire } from "@/lib/ai";
import { equipmentOptions, goals, sessionMinutes, weekdays, type FitnessProfile } from "@/lib/fitness-profile";
import styles from "@/app/page.module.css";

export function AiProgramForm({ questionnaire, profile, configured, busy, onChange, onGenerate, onProfile }: {
  questionnaire: Questionnaire;
  profile?: FitnessProfile | null;
  configured: boolean;
  busy: string;
  onChange: (values: Partial<Questionnaire>) => void;
  onGenerate: () => void;
  onProfile: () => void;
}) {
  return <section className={styles.panel}>
    <div className={styles.panelHeader}><div><h2>Соберите план под себя</h2><p>AI учитывает профиль, историю тренировок и ваши оценки.</p></div><span className={styles.badge}>{configured ? "AI настроен" : "AI не подключён"}</span></div>
    <form className={styles.stack} onSubmit={event => { event.preventDefault(); onGenerate(); }}>
      {profile ? <div className={styles.actions}>
        <p>{goals[profile.goal]} · {weekdays.filter(day => profile.days.includes(day.id)).map(day => day.short).join(", ")} · около {sessionMinutes(profile.days.length, profile.goal)} мин</p>
        <button type="button" className={styles.textButton} onClick={onProfile}>Изменить профиль</button>
      </div> : <>
        <div className={styles.formGrid}>
          <label>Цель<select value={questionnaire.goal} onChange={event => onChange({ goal: event.target.value as Questionnaire["goal"] })}>{Object.entries(goals).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Опыт<select value={questionnaire.level} onChange={event => onChange({ level: event.target.value as Questionnaire["level"] })}><option value="beginner">Начинающий</option><option value="intermediate">Средний</option><option value="advanced">Продвинутый</option></select></label>
          <label>Тренировок в неделю<input required type="number" min={1} max={7} value={questionnaire.daysPerWeek} onChange={event => onChange({ daysPerWeek: Number(event.target.value) })} /></label>
        </div>
        {Number.isInteger(questionnaire.daysPerWeek) && questionnaire.daysPerWeek >= 1 && questionnaire.daysPerWeek <= 7 &&
          <p className={styles.subtitle} aria-live="polite">Около {sessionMinutes(questionnaire.daysPerWeek, questionnaire.goal)} мин на занятие.</p>}
        <label>Ограничения и пожелания<textarea maxLength={500} value={questionnaire.limitations} onChange={event => onChange({ limitations: event.target.value })} /></label>
        <p className={styles.subtitle}>Чтобы выбрать конкретные дни недели, <button type="button" className={styles.textButton} onClick={onProfile}>заполните профиль</button>.</p>
      </>}
      <fieldset className={styles.equipment}>
        <legend>Доступное оборудование</legend>
        <div className={styles.actions}>{equipmentOptions.map(item => {
          const selected = questionnaire.equipment.includes(item);
          return <button type="button" key={item} aria-pressed={selected} className={`${styles.chip} ${selected ? styles.chipActive : ""}`} onClick={() => onChange({ equipment: selected ? questionnaire.equipment.filter(value => value !== item) : [...questionnaire.equipment, item] })}>{item}</button>;
        })}</div>
      </fieldset>
      <p className={styles.safetyNote}>При генерации данные анкеты и профиля передаются модели. При боли остановитесь и обратитесь к специалисту.</p>
      <button className={styles.startButton} disabled={Boolean(busy) || !questionnaire.equipment.length || !configured}>{busy === "ai" ? "AI составляет программу…" : "Создать и сохранить программу →"}</button>
      {!configured && <p className={styles.subtitle}>Базовый недельный план можно составить в профиле.</p>}
    </form>
  </section>;
}
