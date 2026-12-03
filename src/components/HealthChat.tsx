"use client";

import { useEffect, useRef, useState } from "react";
import { request } from "@/lib/client";
import type { HealthTurn } from "@/lib/health-policy";
import type { HealthInfo } from "@/lib/types";
import { exerciseCatalog } from "@/lib/exercise-catalog";
import { localScheduleEdit } from "@/lib/schedule-command";
import styles from "@/app/page.module.css";

type Conversation = HealthInfo & { turns: HealthTurn[] };
export function HealthChat({ info, demo, onUpdate }: { info: HealthInfo; demo: boolean; onUpdate: () => Promise<unknown> }) {
  const [turns, setTurns] = useState<HealthTurn[]>([]);
  const [consent, setConsent] = useState(info.consent);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const latest = useRef<HTMLDivElement>(null);
  const pending = useRef<{ id: string; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    request<Conversation>("/api/health-chat").then(data => {
      if (live && !inFlight.current) setTurns(data.turns);
    }).catch(err => { if (live) setError(err.message); });
    return () => { live = false; };
  }, []);
  useEffect(() => { if (latest.current) latest.current.scrollTop = latest.current.scrollHeight; }, [turns]);

  async function send(text: string, retryId?: string, prescription = false) {
    if (!text.trim() || (!prescription && !consent && !localScheduleEdit(text.trim())) || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError("");
    const id = retryId || (pending.current?.text === text ? pending.current.id : crypto.randomUUID());
    pending.current = { id, text };
    try {
      const data = await request<Conversation>("/api/health-chat", "POST", { id, text, consent, prescription });
      setTurns(data.turns);
      if (!prescription) setDraft("");
      pending.current = null;
      await onUpdate();
    } catch (err) { setError(err instanceof Error ? err.message : "Не удалось отправить сообщение."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className={styles.panel}>
    <div className={styles.panelHeader}><div><h2>Здоровье и расписание</h2><p>Помощник учитывает сохранённый профиль. Здесь можно изменить день тренировки или упражнения.</p></div></div>
    {demo && <p className={styles.subtitle}>У деморежима общая история. Для проверки используйте вымышленные данные.</p>}
    {!info.configured && <p className={styles.notice}>Ответы ИИ станут доступны после подключения ключа Groq. Ограничения из профиля учитываются локально.</p>}
    {info.note && <p className={styles.safetyNote}>{info.note}</p>}
    <div ref={latest} className={styles.chatLog} role="log" aria-label="Диалог о тренировках" aria-live="polite">
      {turns.map(turn => <article key={turn.id}>
        <p className={styles.chatUser}><strong>{turn.source === "profile" ? "Из профиля" : "Вы"}</strong>{turn.text || "Поле ограничений очищено"}</p>
        <p className={styles.chatReply}><strong>{turn.failed ? "Статус" : "Forma"}</strong>{turn.reply || "Обрабатываем сообщение…"}</p>
        {turn.reply.includes("Расписание сохранено.") && <a className={styles.textButton} href="#overview">Открыть расписание</a>}
        {(!turn.reply || turn.failed) && turn.id === turns.at(-1)?.id && info.configured && <button className={styles.textButton} disabled={busy || !consent} onClick={() => void send(turn.text, turn.id)}>Повторить запрос</button>}
      </article>)}
    </div>
    <form className={styles.stack} onSubmit={event => { event.preventDefault(); void send(draft.trim()); }}>
      {!info.consent && <label className={styles.consent}><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />Разрешаю передавать ограничения, тренировочный профиль и сообщения в Groq для адаптации плана. Это можно выключить в профиле.</label>}
      <label>Сообщение<textarea maxLength={900} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Добавь в пятницу 6 упражнений на пресс с собственным весом, без кардио." /></label>
      {error && <p role="alert" className={styles.notice}>{error}</p>}
      <div className={styles.actions}><button className={styles.startButton} disabled={busy || !draft.trim() || (!localScheduleEdit(draft.trim()) && (!consent || !info.configured))}>{busy ? "Обрабатываем…" : "Отправить"}</button></div>
    </form>
    <details className={styles.dayCard}><summary><strong>Указать назначенную врачом нагрузку</strong></summary>
      <form className={styles.historyBody} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const next = form.get("date") && form.get("next") ? `; с ${form.get("date")} до ${form.get("next")} кг` : "";
        void send(`Врач разрешил только: ${form.get("movement")}; ${form.get("kg")} кг; ${form.get("sets")}×${form.get("reps")}${next}`, undefined, true);
      }}>
        <p>Заполните по полученному назначению. В расписании останется одно разрешённое движение в дни соответствующей группы мышц. Для гантелей укажите вес одной гантели, для собственного веса — 0 кг.</p>
        <p>Если врач полностью снял ограничения, укажите в профиле или чате «Врач снял все ограничения на тренировки».</p>
        <div className={styles.formGrid}>
          <label className={styles.fullField}>Упражнение из назначения<select name="movement" defaultValue="" required><option value="" disabled>Выберите упражнение</option>{exerciseCatalog.filter(e => e.metric === "reps" && e.muscleGroup !== "Разминка").map(e => <option key={e.name}>{e.name}</option>)}</select></label>
          <label>Предельный вес, кг<input name="kg" required type="number" min="0" max="1000" step="0.1" /></label>
          <label>Подходы<input name="sets" required type="number" min="1" max="8" /></label>
          <label>Повторы в подходе<input name="reps" required type="number" min="1" max="100" /></label>
          <label>Дата следующей ступени, если назначена<input name="date" type="date" onChange={e => { if (e.currentTarget.form) (e.currentTarget.form.elements.namedItem("next") as HTMLInputElement).required = Boolean(e.target.value); }} /></label>
          <label>Предельный вес с этой даты, кг<input name="next" type="number" min="0" max="1000" step="0.1" onChange={e => { if (e.currentTarget.form) (e.currentTarget.form.elements.namedItem("date") as HTMLInputElement).required = Boolean(e.target.value); }} /></label>
        </div><button className={styles.secondaryButton} disabled={busy}>Применить назначение</button>
      </form>
    </details>
  </section>;
}
