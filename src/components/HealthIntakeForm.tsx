"use client";

import { useState } from "react";
import { weekdays } from "@/lib/fitness-profile";
import { activityLevels, approvedAerobicMovements, medicalContexts, urgentSymptoms, type HealthIntake } from "@/lib/health-intake";
import styles from "@/app/page.module.css";

const fields = [
  ["diagnoses", "Диагнозы, подтверждённые врачом", "Укажите то, что влияет на нагрузку."],
  ["affectedAreas", "Области травмы, боли или ограничения", "Например, правое колено или поясница."],
  ["operations", "Операции и стадия восстановления", "Что оперировали, когда и на каком этапе восстановление."],
  ["devices", "Протезы, импланты и кардиостимулятор", ""],
  ["symptoms", "Текущие симптомы и утомляемость", ""],
  ["movementLimits", "Что провоцирует боль и какие движения ограничены", "Например, не сгибать правое колено глубоко, жим ногами разрешён."],
  ["tolerance", "Как переносите ходьбу, лестницу и обычные нагрузки", ""],
  ["medication", "Лекарства, влияющие на нагрузку, пульс или давление", ""],
  ["readings", "Недавние показатели пульса и давления", "При наличии укажите значение и когда оно измерено."],
  ["purpose", "Цель с учётом здоровья", "Например, вернуться к привычной активности или укрепить мышцы."],
] as const;

export function collectHealthIntake(form: FormData): HealthIntake {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  return {
    contexts: form.getAll("medical-context") as HealthIntake["contexts"],
    redFlags: form.getAll("medical-red-flag") as HealthIntake["redFlags"],
    diagnoses: field("diagnoses"), affectedAreas: field("affectedAreas"), operations: field("operations"),
    devices: field("devices"), symptoms: field("symptoms"), movementLimits: field("movementLimits"), purpose: field("purpose"),
    previousActivity: field("previousActivity") as HealthIntake["previousActivity"],
    tolerance: field("tolerance"), medication: field("medication"), readings: field("readings"),
    clearance: (field("clearance") || "unknown") as HealthIntake["clearance"],
    aerobic: form.has("add-aerobic") ? {
      exercise: field("approved-exercise") as NonNullable<HealthIntake["aerobic"]>["exercise"],
      minutes: Number(field("approved-minutes")),
      weekdays: form.getAll("approved-weekday").map(Number),
      intensity: field("approved-intensity") as NonNullable<HealthIntake["aerobic"]>["intensity"],
      pulseCap: field("approved-pulse") ? Number(field("approved-pulse")) : null,
    } : null,
  };
}

export function HealthIntakeForm({ intake }: { intake?: HealthIntake | null }) {
  const [clearance, setClearance] = useState(intake?.clearance ?? "unknown");
  const [addAerobic, setAddAerobic] = useState(Boolean(intake?.aerobic));
  const aerobic = intake?.aerobic;
  return <details className={styles.dayCard}>
    <summary><strong>Анкета здоровья</strong></summary>
    <div className={styles.historyBody}>
      <div className={styles.stack}>
        <fieldset className={styles.equipment}>
          <legend>1. Состояние здоровья</legend>
          {Object.entries(medicalContexts).map(([id, label]) => <label className={styles.consent} key={id}><input type="checkbox" name="medical-context" value={id} defaultChecked={intake?.contexts.some(context => context === id)} />{label}</label>)}
          <div className={styles.formGrid}>
            {fields.map(([id, label, placeholder]) => <label key={id}>{label}<textarea name={id} maxLength={350} defaultValue={intake?.[id]} placeholder={placeholder} /></label>)}
            <label>Уровень активности до обращения<select name="previousActivity" defaultValue={intake?.previousActivity ?? ""}>
              <option value="">Не указан</option>{Object.entries(activityLevels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </div>
        </fieldset>
        <fieldset className={styles.equipment}>
          <legend>2. Важные симптомы и допуск врача</legend>
          {Object.entries(urgentSymptoms).map(([id, label]) => <label className={styles.consent} key={id}><input type="checkbox" name="medical-red-flag" value={id} defaultChecked={intake?.redFlags.some(flag => flag === id)} />{label}</label>)}
          <label>Рекомендации врача<select name="clearance" value={clearance} onChange={event => setClearance(event.target.value as HealthIntake["clearance"])}>
            <option value="unknown">Не обсуждали или рекомендации не указаны</option>
            <option value="restricted">Разрешил нагрузку с конкретными ограничениями</option>
            <option value="noExercise">Временно запретил тренировки</option>
          </select></label>
          {clearance === "restricted" && <>
            <label className={styles.consent}><input type="checkbox" name="add-aerobic" checked={addAerobic} onChange={event => setAddAerobic(event.target.checked)} />Внести разрешённую аэробную нагрузку</label>
            {addAerobic && <>
              <div className={styles.formGrid}>
                <label>Разрешённое движение<select name="approved-exercise" required defaultValue={aerobic?.exercise ?? ""}>
                  <option value="">Выберите из назначения врача</option>{approvedAerobicMovements.map(name => <option key={name}>{name}</option>)}
                </select></label>
                <label>Предел времени за занятие, мин<input name="approved-minutes" type="number" min={1} max={60} required defaultValue={aerobic?.minutes} /></label>
                <label>Разрешённая интенсивность<select name="approved-intensity" required defaultValue={aerobic?.intensity ?? ""}>
                  <option value="">Выберите из назначения врача</option><option value="light">Лёгкая</option><option value="moderate">Умеренная</option>
                </select></label>
                <label>Предел пульса из назначения, уд/мин<input name="approved-pulse" type="number" min={1} max={240} defaultValue={aerobic?.pulseCap ?? ""} /></label>
              </div>
              <fieldset className={styles.equipment}><legend>Дни, разрешённые врачом</legend>
                <div className={styles.actions}>{weekdays.map(day => <label className={styles.consent} key={day.id}><input type="checkbox" name="approved-weekday" value={day.id} defaultChecked={aerobic?.weekdays.includes(day.id)} />{day.short}</label>)}</div>
              </fieldset>
            </>}
          </>}
        </fieldset>
      </div>
    </div>
  </details>;
}
