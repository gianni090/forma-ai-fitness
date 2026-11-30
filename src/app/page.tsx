"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthPanel } from "@/components/AuthPanel";
import { WorkoutEditor } from "@/components/WorkoutEditor";
import { AiProgramForm } from "@/components/AiProgramForm";
import { ProfileForm, type ProfileUpdate } from "@/components/ProfileForm";
import { WeeklyCalendar } from "@/components/WeeklyCalendar";
import { ExerciseGuideDialog } from "@/components/ExerciseGuide";
import { WorkoutExerciseList } from "@/components/WorkoutExerciseList";
import { ExerciseLibrary } from "@/components/ExerciseLibrary";
import { MuscleStats } from "@/components/MuscleStats";
import { WarmupDetails } from "@/components/WarmupDetails";
import { HealthChat } from "@/components/HealthChat";
import { ThemeToggle } from "@/components/ThemeToggle";
import { request, RequestError } from "@/lib/client";
import type { ExerciseGuideItem } from "@/lib/exercise-guides";
import { currentWeekday, weekdays } from "@/lib/fitness-profile";
import { movementKey } from "@/lib/workout-load";
import { formatDuration as duration, restAfterSet } from "@/lib/workout-rest";
import type { DashboardData, Session, SetEntry, Workout } from "@/lib/types";
import type { Questionnaire } from "@/lib/ai";
import styles from "./page.module.css";

type View = "overview" | "workout" | "history" | "plans" | "ai" | "profile" | "library" | "health";
const views: Array<{ id: View; name: string; icon: string }> = [{ id: "overview", name: "Обзор", icon: "⌂" }, { id: "workout", name: "Тренировка", icon: "◉" }, { id: "history", name: "История", icon: "◷" }, { id: "plans", name: "Мои планы", icon: "▦" }, { id: "ai", name: "AI-тренер", icon: "✦" }, { id: "health", name: "Чат о здоровье", icon: "♡" }, { id: "library", name: "Упражнения", icon: "▤" }, { id: "profile", name: "Профиль", icon: "○" }];
const initialQuestionnaire: Questionnaire = { goal: "muscle", level: "beginner", daysPerWeek: 3, durationMinutes: 45, equipment: ["Гантели"], limitations: "" };
const number = (value: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value);

export default function Home() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]); const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [view, setView] = useState<View>("overview"); const [loading, setLoading] = useState(true);
  const [auth, setAuth] = useState(false); const [setup, setSetup] = useState(""); const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(""); const actionLock = useRef(false);
  const [tick, setTick] = useState(() => Date.now()); const [restEnd, setRestEnd] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState(""); const [reps, setReps] = useState("8"); const [weight, setWeight] = useState("0"); const [seconds, setSeconds] = useState("30");
  const [editingSet, setEditingSet] = useState<SetEntry | null>(null); const pendingSet = useRef<string | null>(null); const pendingAi = useRef<string | null>(null);
  const [questionnaire, setQuestionnaire] = useState<Questionnaire>(initialQuestionnaire);
  const [editor, setEditor] = useState<Workout | null>(null); const [newName, setNewName] = useState("Мой стартовый план"); const [archive, setArchive] = useState(false);
  const [technique, setTechnique] = useState<ExerciseGuideItem | null>(null);
  const [feedbackSession, setFeedbackSession] = useState<Session | null>(null);
  const [rating, setRating] = useState(5); const [effort, setEffort] = useState(6); const [feedbackNotes, setFeedbackNotes] = useState("");

  const refresh = useCallback(async (initial = false) => {
    const next = await request<DashboardData>("/api/me");
    if (next.active && !next.health?.restricted && (!next.active.exercises.length || next.active.exercises.some(item => !item.sets))) {
      next.active = (await request<{ session: Session }>("/api/sessions", "POST", {})).session;
    }
    const history = await request<{ sessions: Session[]; nextCursor: string | null }>("/api/sessions");
    setData(next); setSessions(history.sessions); setNextCursor(history.nextCursor); setAuth(false); setSetup("");
    if (initial) setQuestionnaire(next.user.questionnaire ?? initialQuestionnaire);
    if (next.active) {
      const saved = Number(localStorage.getItem(`rest:${next.active.id}`));
      if (saved && saved > Date.now() && saved < Date.now() + 300_000) setRestEnd(saved);
    }
    return next;
  }, [setQuestionnaire]);
  const load = useCallback(async () => {
    try { await refresh(true); }
    catch (error) {
      if (error instanceof RequestError && error.status === 401) {
        setAuth(true); setData(null);
        setSetup(new URLSearchParams(window.location.search).get("authError") === "1" ? "Ссылка входа устарела или недействительна. Войдите в аккаунт или запросите новую ссылку восстановления." : "");
      }
      else setSetup(error instanceof Error ? error.message : "Не удалось загрузить приложение.");
    } finally { setLoading(false); }
  }, [refresh]);
  useEffect(() => { let live = true; queueMicrotask(() => { if (live) void load(); }); return () => { live = false; }; }, [load]);
  useEffect(() => {
    const onHash = () => { const next = window.location.hash.slice(1); if (views.some(item => item.id === next)) setView(next as View); };
    queueMicrotask(onHash); window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { const timer = setInterval(() => setTick(Date.now()), data?.active || restEnd ? 1000 : 60_000); return () => clearInterval(timer); }, [data?.active?.id, restEnd, data?.active]);
  async function perform(label: string, action: () => Promise<void>, success = "") {
    if (actionLock.current) return false; actionLock.current = true; setBusy(label); setMessage("");
    try { await action(); await refresh(); if (success) setMessage(success); return true; }
    catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось выполнить действие."); return false; }
    finally { actionLock.current = false; setBusy(""); }
  }
  function navigate(next: View) { setView(next); router.push(`#${next}`, { scroll: false }); }
  function chooseExercise(id: string) {
    setSelectedId(id); setEditingSet(null); pendingSet.current = null;
    const item = data?.active?.exercises.find(item => item.id === id); const target = item?.reps.match(/^\d+/)?.[0];
    setReps(target || "8"); setSeconds(target || "30"); setWeight("0");
  }
  async function start(workoutId: string) {
    await perform("start", async () => { const result = await request<{ session: Session }>("/api/sessions", "POST", { planId: workoutId }); setSelectedId(result.session.exercises[0]?.id || ""); setEditingSet(null); navigate("workout"); }, "Тренировка начата. Записывайте подходы после выполнения.");
  }
  async function editWorkout(workout: Workout) {
    if (!data?.health?.restricted) { setEditor(workout); return; }
    try {
      const { baseWorkout } = await request<{ baseWorkout: Workout }>(`/api/workouts/${workout.id}`);
      setEditor(baseWorkout);
      setMessage("Вы редактируете исходные упражнения. При начале тренировки действуют текущие ограничения.");
    } catch (err) { setMessage(err instanceof Error ? err.message : "Не удалось открыть упражнения."); }
  }
  async function addSet() {
    const active = data?.active; const selected = active?.exercises.find(item => item.id === selectedId) || active?.exercises[0];
    if (!active || !selected) return;
    pendingSet.current ??= crypto.randomUUID();
    const body = { exerciseId: selected.id, reps: selected.metric === "seconds" ? 0 : Number(reps), weight: selected.metric === "seconds" ? 0 : Number(weight), ...(selected.metric === "seconds" ? { durationSeconds: Number(seconds) } : {}), requestId: pendingSet.current };
    const ok = await perform("set", async () => {
      const path = `/api/sessions/${active.id}/sets${editingSet ? `/${editingSet.id}` : ""}`;
      const { session } = await request<{ session: Session }>(path, editingSet ? "PATCH" : "POST", body);
      if (!editingSet) {
        const saved = session.sets.find(set => set.requestId === body.requestId);
        const now = Date.now();
        const completedAt = saved ? new Date(saved.completedAt).getTime() : now;
        const earlierSets = saved
          ? session.sets.filter(set => set.id !== saved.id && new Date(set.completedAt).getTime() <= completedAt)
          : active.sets;
        const previous = earlierSets.filter(set => set.exerciseId === selected.id);
        const reference = data?.weightReferences?.[movementKey(selected)];
        const pause = restAfterSet(selected, saved ?? body, previous, earlierSets.length, reference);
        const target = Math.min(now, completedAt) + pause * 1000;
        setTick(now);
        setRestEnd(target);
        localStorage.setItem(`rest:${active.id}`, String(target));
      }
    }, editingSet ? "Подход исправлен." : "Подход сохранён.");
    if (ok) { pendingSet.current = null; setEditingSet(null); }
  }
  async function close(cancel = false) {
    const active = data?.active; if (!active) return;
    await perform("close", async () => {
      const result = await request<{ session: Session }>(`/api/sessions/${active.id}/${cancel ? "cancel" : "finish"}`, "PATCH");
      localStorage.removeItem(`rest:${active.id}`); setRestEnd(null); setEditingSet(null); pendingSet.current = null; navigate("history");
      if (!cancel) openFeedback(result.session);
    }, cancel ? "Тренировка отменена. Записанные подходы сохранены в истории." : "Тренировка завершена. Оцените, как она прошла.");
  }
  function openFeedback(session: Session) { setFeedbackSession(session); setRating(session.feedback?.rating || 5); setEffort(session.feedback?.effort || 6); setFeedbackNotes(session.feedback?.notes || ""); }
  async function generate() {
    pendingAi.current ??= crypto.randomUUID();
    await perform("ai", async () => {
      try { await request("/api/ai/program", "POST", { ...questionnaire, requestId: pendingAi.current }); pendingAi.current = null; navigate("plans"); }
      catch (error) { if (error instanceof RequestError && error.status !== 0 && error.code !== "ai_running") pendingAi.current = null; throw error; }
    }, "Персональная программа создана и выбрана активной.");
  }
  async function programAction(id: string, action: string, name?: string) { await perform("program", async () => { await request(`/api/programs/${id}`, "PATCH", { action, ...(name ? { name } : {}) }); }, "Программа обновлена."); }

  async function saveProfile(profile: ProfileUpdate) {
    await perform("profile", async () => {
      await request("/api/profile", "PATCH", profile);
      pendingAi.current = null;
      if (profile.createPlan) navigate("overview");
    }, profile.createPlan ? "Недельный план создан." : "Профиль сохранён.");
  }

  async function logout() {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy("logout");
    try {
      await request("/api/auth", "POST", { mode: "signout" });
      setData(null); setSessions([]); setAuth(true); setFeedbackSession(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не удалось выйти.");
    } finally {
      actionLock.current = false;
      setBusy("");
    }
  }

  if (loading && !data) return <main className={styles.authShell}><section className={styles.authCard}><h1>Forma</h1><p role="status">Загружаем ваш дневник…</p></section></main>;
  if (auth) return <AuthPanel initialMessage={setup} onAuthenticated={() => void load()} />;
  if (!data) return <main className={styles.authShell}><section className={styles.authCard}><h1>Forma</h1><p className={styles.notice} role="alert">{setup || "Не удалось загрузить данные."}</p><button className={styles.startButton} onClick={() => void load()}>Попробовать снова</button></section></main>;
  const active = data.active; const selected = active?.exercises.find(item => item.id === selectedId) || active?.exercises[0];
  const activeProgram = data.programs.find(item => item.id === data.user.activeProgramId && !item.archivedAt);
  const scheduled = activeProgram?.workouts.some(workout => workout.weekday != null);
  const date = (value: string) => new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: data.user.timezone });
  const remaining = restEnd ? Math.max(0, Math.ceil((restEnd - tick) / 1000)) : 0;
  const maxCount = Math.max(1, ...data.stats.days.map(item => item.count));
  const goal = data.user.fitnessProfile?.goal ?? data.user.questionnaire?.goal ?? "health";
  const edit = (entry: SetEntry) => { setEditingSet(entry); setSelectedId(entry.exerciseId); setReps(String(entry.reps)); setWeight(String(entry.weight)); setSeconds(String(entry.durationSeconds || 30)); pendingSet.current = null; };
  return <main className={styles.shell}>
    <aside className={styles.sidebar}>
      <a href="#overview" className={styles.brand}><span className={styles.brandMark} aria-hidden="true" />Forma</a>
      <nav className={styles.nav} aria-label="Главное меню">{views.map(item => <a href={`#${item.id}`} className={`${styles.navLink} ${view === item.id ? styles.navActive : ""}`} key={item.id} aria-current={view === item.id ? "page" : undefined}><span aria-hidden="true">{item.icon}</span>{item.name}</a>)}</nav>
      <div className={styles.sidebarBottom}>
        <button className={styles.profileLink} onClick={() => navigate("profile")}><span className={styles.avatar}>{data.user.name.slice(0, 1)}</span><span>{data.user.name}<small>Ваш профиль</small></span></button>
      </div>
    </aside>
    <section className={styles.content}>
      <header className={styles.header}>
        <div>
          <div className={styles.headerMeta}><p className={styles.eyebrow}>{date(new Date(tick).toISOString())}</p>{data.demo && <span className={styles.statusBadge}>Деморежим</span>}</div>
          <h1>{view === "overview" ? `Добрый день, ${data.user.name}` : views.find(item => item.id === view)?.name}</h1>
        </div>
        <div className={styles.headerActions}>
          <ThemeToggle />
          {active && view !== "workout" && <button className={styles.secondaryButton} onClick={() => navigate("workout")}>Продолжить тренировку →</button>}
        </div>
      </header>
      {data.health?.restricted && ["overview", "workout", "plans"].includes(view) && <div className={styles.notice}><p>{data.health.note}</p><button className={styles.textButton} onClick={() => navigate("health")}>Открыть чат о здоровье →</button></div>}
      {message && <div className={styles.notice} role="status" aria-live="polite">{message}</div>}
      {feedbackSession && <section className={styles.panel}><div className={styles.panelHeader}><div><p className={styles.eyebrow}>ОБРАТНАЯ СВЯЗЬ</p><h2>{feedbackSession.title}</h2></div><button className={styles.textButton} onClick={() => setFeedbackSession(null)}>Позже</button></div><form className={styles.formGrid} onSubmit={event => { event.preventDefault(); void perform("feedback", async () => { await request("/api/feedback", "POST", { sessionId: feedbackSession.id, rating, effort, notes: feedbackNotes }); setFeedbackSession(null); }, "Оценка сохранена и будет учтена при генерации программы."); }}><label>Оценка<select value={rating} onChange={e => setRating(Number(e.target.value))}>{[5, 4, 3, 2, 1].map(value => <option key={value} value={value}>{value} / 5</option>)}</select></label><label>Сложность<select value={effort} onChange={e => setEffort(Number(e.target.value))}>{Array.from({ length: 10 }, (_, i) => i + 1).map(value => <option key={value}>{value}</option>)}</select></label><label className={styles.fullField}>Комментарий<textarea maxLength={500} value={feedbackNotes} onChange={e => setFeedbackNotes(e.target.value)} placeholder="Что получилось, что стоит изменить?" /></label><button className={styles.startButton} disabled={Boolean(busy)}>Сохранить оценку</button></form></section>}
      {view === "overview" && <>
        <div className={styles.stats}>{[{ label: "Тренировок за 7 дней", value: data.stats.weekCount, unit: `/ ${data.user.weeklyGoal}` }, { label: "Тренировок в месяце", value: data.stats.monthCount, unit: "" }, { label: "Объём за 7 дней", value: data.stats.weekVolume, unit: "кг" }].map(item => <article className={styles.statCard} key={item.label}><small>{item.label}</small><strong>{number(item.value)} <em>{item.unit}</em></strong></article>)}</div>
        <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <h2>{scheduled ? "Расписание на неделю" : activeProgram?.name || "Начните с программы"}</h2>
              {scheduled && <p>{activeProgram?.name}</p>}
            </div>
            <button className={styles.textButton} onClick={() => navigate("plans")}>Все планы →</button>
          </div>
          {active && <button className={styles.startButton} onClick={() => navigate("workout")}>Продолжить: {active.title}</button>}
          {scheduled && activeProgram
            ? <WeeklyCalendar goal={goal} workouts={activeProgram.workouts} today={currentWeekday(new Date(tick), data.user.timezone)} disabled={Boolean(busy) || Boolean(active)} onStart={id => void start(id)} />
            : !active && (activeProgram
              ? <div className={styles.actions}>{activeProgram.workouts.map(workout => <button key={workout.id} className={styles.secondaryButton} disabled={Boolean(busy) || !workout.exercises.length} onClick={() => void start(workout.id)}>День {workout.day}: {workout.title} →</button>)}</div>
              : <div className={styles.actions}><button className={styles.startButton} onClick={() => navigate("profile")}>Настроить недельный план</button><button className={styles.secondaryButton} onClick={() => navigate("plans")}>Создать стартовый план</button></div>)}
        </section>
        <MuscleStats sets={data.stats.muscleSets} />
        <section className={styles.panel}><div className={styles.panelHeader}><div><p className={styles.eyebrow}>ВАШ РИТМ</p><h2>Тренировки за последние 7 дней</h2><p>Количество завершённых тренировок по дням. Объём = вес × повторы.</p></div></div><div className={styles.chart} role="img" aria-label={data.stats.days.map(day => `${day.date}: ${day.count} тренировок`).join(", ")}>{data.stats.days.map(day => <div className={styles.barWrap} key={day.date}><strong>{day.count}</strong><div className={styles.barTrack}><div className={styles.bar} style={{ height: `${day.count / maxCount * 100}%` }} /></div><small>{new Date(day.date + "T12:00:00Z").toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" })}</small></div>)}</div><p className={styles.subtitle}>Всего завершено тренировок: {data.stats.total}</p></section>
      </>}
      {view === "workout" && (active ? <div className={styles.grid}>
        <section className={styles.panel}><div className={styles.panelHeader}><div><p className={styles.eyebrow}>В ПРОЦЕССЕ · {duration(Math.max(0, Math.floor((tick - new Date(active.startedAt).getTime()) / 1000)))}</p><h2>{active.title}</h2><p>Записано подходов · {active.sets.length}</p></div></div><WarmupDetails exercises={active.exercises} goal={goal} warmup={active.warmup} expanded={!active.sets.length} /><WorkoutExerciseList references={data.weightReferences} exercises={active.exercises} active={{ selectedId: selected?.id, sets: active.sets, disabled: Boolean(editingSet), onSelect: chooseExercise }} onTechnique={setTechnique} /><div className={styles.actions}><button className={styles.startButton} disabled={Boolean(busy) || !active.sets.length} onClick={() => void close()}>Завершить тренировку</button><button className={styles.textButton} disabled={Boolean(busy)} onClick={() => void close(true)}>Отменить тренировку</button></div></section>
        <section className={styles.panel}><div className={styles.panelHeader}><div><h2>{editingSet ? "Исправить подход" : "Записать подход"}</h2><p>{selected?.name}</p></div></div><form className={styles.stack} onSubmit={event => { event.preventDefault(); void addSet(); }}>{selected?.metric === "seconds" ? <label>Длительность, секунды<input type="number" min={1} max={3600} required value={seconds} onChange={e => { setSeconds(e.target.value); pendingSet.current = null; }} /></label> : <div className={styles.formGrid}><label>Повторы<input type="number" min={1} max={selected?.weightCap !== undefined ? Number(selected.reps) : 1000} required value={reps} onChange={e => { setReps(e.target.value); pendingSet.current = null; }} /></label><label>{selected?.equipment === "Гантели" ? "Вес, кг на гантель" : "Вес, кг"}<input type="number" min={0} max={selected?.weightCap ?? 1000} step="0.1" required value={weight} onChange={e => { setWeight(e.target.value); pendingSet.current = null; }} /></label></div>}<button className={styles.startButton} disabled={Boolean(busy) || !selected}>{busy === "set" ? "Сохраняем…" : editingSet ? "Сохранить исправление" : "+ Записать выполненный подход"}</button>{editingSet && <button type="button" className={styles.textButton} onClick={() => { setEditingSet(null); pendingSet.current = null; }}>Отмена редактирования</button>}</form>
        {restEnd && <div className={styles.restTimer} role="timer"><div><small>Отдых между подходами</small><strong>{remaining ? duration(remaining) : "Время отдыха закончилось"}</strong></div><button className={styles.textButton} onClick={() => { localStorage.removeItem(`rest:${active.id}`); setRestEnd(null); }}>Сбросить</button></div>}
        <div className={styles.setList}>{active.sets.map((entry, i) => <div className={styles.setRow} key={entry.id}><span><strong>{i + 1}. {entry.name}</strong><small>{entry.durationSeconds ? `${entry.durationSeconds} сек` : `${entry.reps} повт. × ${number(entry.weight)} кг`}</small></span><div className={styles.actions}><button className={styles.textButton} disabled={Boolean(busy)} onClick={() => edit(entry)}>Изменить</button><button className={styles.textButton} disabled={Boolean(busy)} onClick={() => void perform("delete", async () => { await request(`/api/sessions/${active.id}/sets/${entry.id}`, "DELETE"); if (editingSet?.id === entry.id) setEditingSet(null); }, "Подход удалён.")}>Убрать</button></div></div>)}</div></section>
      </div> : <section className={styles.panel}><h2>Сейчас нет активной тренировки</h2><p className={styles.subtitle}>Выберите день в своей программе.</p><button className={styles.startButton} onClick={() => navigate("plans")}>Перейти к программам</button></section>)}
      {view === "history" && <section className={styles.panel}><div className={styles.panelHeader}><div><h2>Ваш журнал</h2><p>Результаты остаются здесь после завершения или отмены сессии.</p></div></div>{!sessions.length && <p className={styles.emptyState}>Тренировок пока нет. Начните первую из своего плана.</p>}{sessions.map(session => <details className={styles.historyCard} key={session.id}><summary><span><strong>{session.title}</strong><small>{date(session.startedAt)} · {session.sets.length} подходов</small></span><span className={styles.badge}>{session.finishedAt ? "Завершена" : session.cancelledAt ? "Отменена" : "В процессе"}</span></summary><div className={styles.historyBody}>{session.sets.map(entry => <p key={entry.id}>{entry.name}: {entry.durationSeconds ? `${entry.durationSeconds} сек` : `${entry.reps} × ${number(entry.weight)} кг`}</p>)}<p className={styles.subtitle}>Объём: {number(session.sets.reduce((sum, set) => sum + set.reps * set.weight, 0))} кг{session.finishedAt ? ` · Время сессии: ${duration(Math.floor((new Date(session.finishedAt).getTime() - new Date(session.startedAt).getTime()) / 1000))}` : ""}</p>{session.feedback && <p>Оценка: {session.feedback.rating}/5 · сложность: {session.feedback.effort}/10{session.feedback.notes ? ` · ${session.feedback.notes}` : ""}</p>}{session.finishedAt && <button className={styles.secondaryButton} onClick={() => openFeedback(session)}>{session.feedback ? "Изменить оценку" : "Оценить тренировку"}</button>}</div></details>)}{nextCursor && <button className={styles.secondaryButton} disabled={Boolean(busy)} onClick={async () => { if (actionLock.current) return; actionLock.current = true; setBusy("history"); try { const next = await request<{ sessions: Session[]; nextCursor: string | null }>(`/api/sessions?cursor=${encodeURIComponent(nextCursor)}`); setSessions(current => [...current, ...next.sessions]); setNextCursor(next.nextCursor); } catch (error) { setMessage(error instanceof Error ? error.message : "Не удалось загрузить историю."); } finally { actionLock.current = false; setBusy(""); } }}>Загрузить ещё</button>}</section>}
      {view === "plans" && <>
        {editor ? <WorkoutEditor goal={goal} onTechnique={setTechnique} key={editor.id} workout={editor} busy={Boolean(busy)} onClose={() => setEditor(null)} onSave={async body => { const ok = await perform("edit", async () => { await request(`/api/workouts/${editor.id}`, "PATCH", body); }, "Тренировка обновлена. История сохранена."); if (ok) setEditor(null); }} /> : <>
        <section className={styles.panel}><div className={styles.panelHeader}><h2>Мои программы</h2><button className={styles.textButton} onClick={() => setArchive(value => !value)}>{archive ? "Активные планы" : "Архив"}</button></div><form className={styles.actions} onSubmit={event => { event.preventDefault(); void perform("create", async () => { await request("/api/programs", "POST", { name: newName }); }, "Стартовая программа создана. Можно настроить упражнения."); }}><label className={styles.grow}>Название стартового плана<input required minLength={2} maxLength={80} value={newName} onChange={e => setNewName(e.target.value)} /></label><button className={styles.secondaryButton} disabled={Boolean(busy)}>Создать</button><button type="button" className={styles.startButton} onClick={() => navigate("ai")}>Создать с AI ✦</button></form></section>
        {data.programs.filter(program => Boolean(program.archivedAt) === archive).map(program => <section className={styles.panel} key={program.id}><div className={styles.panelHeader}><div><p className={styles.eyebrow}>{program.id === data.user.activeProgramId ? "АКТИВНАЯ ПРОГРАММА" : `СОЗДАНА ${date(program.createdAt)}`}</p><h2>{program.name}</h2><p>{program.data?.summary}</p></div><div className={styles.actions}>{archive ? <button className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void programAction(program.id, "restore")}>Восстановить</button> : <><button className={styles.textButton} disabled={Boolean(busy) || program.id === data.user.activeProgramId} onClick={() => void programAction(program.id, "activate")}>Выбрать активной</button><button className={styles.textButton} disabled={Boolean(busy)} onClick={() => void programAction(program.id, "archive")}>В архив</button></>}</div></div>{program.workouts.map(workout => <details className={styles.dayCard} key={workout.id}><summary><span className={styles.badge}>{weekdays.find(day => day.id === workout.weekday)?.name ?? `ДЕНЬ ${workout.day}`}</span><strong>{workout.title}</strong><small>{workout.durationMinutes && `≈ ${workout.durationMinutes} мин · `}{workout.exercises.length} упражнений</small></summary><div className={styles.historyBody}><WarmupDetails exercises={workout.exercises} goal={goal} warmup={workout.warmup} /><WorkoutExerciseList references={data.weightReferences} exercises={workout.exercises} onTechnique={setTechnique} />{!archive && <div className={styles.actions}><button className={styles.startButton} disabled={Boolean(busy) || Boolean(active) || !workout.exercises.length} onClick={() => void start(workout.id)}>Начать тренировку →</button><button className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void editWorkout(workout)}>Изменить упражнения</button></div>}</div></details>)}{program.data?.safetyNote && <p className={styles.safetyNote}>{program.data.safetyNote}</p>}</section>)}
        {!data.programs.some(program => Boolean(program.archivedAt) === archive) && <p className={styles.emptyState}>{archive ? "Архив пока пуст." : "Программ пока нет. Создайте стартовый план или заполните анкету AI."}</p>}
        </>}
      </>}
      {view === "health" && data.health && <HealthChat info={data.health} demo={data.demo} onUpdate={refresh} />}
      {view === "library" && <ExerciseLibrary onTechnique={setTechnique} />}
      {view === "ai" && <AiProgramForm questionnaire={questionnaire} profile={data.user.fitnessProfile} configured={data.aiConfigured} busy={busy}
        onChange={values => { pendingAi.current = null; setQuestionnaire(current => ({ ...current, ...values })); }}
        onGenerate={() => void generate()} onProfile={() => navigate("profile")} />}
      {view === "profile" && <section className={styles.panel}>
        <div className={styles.panelHeader}><h2>Анкета для тренировок</h2>{!data.demo && <button className={styles.secondaryButton} disabled={Boolean(busy)} onClick={() => void logout()}>Выйти из аккаунта</button>}</div>
        <ProfileForm healthConsent={data.health?.consent ?? false} onTechnique={setTechnique} user={data.user} busy={busy} onSave={profile => void saveProfile(profile)} />
      </section>}
    </section>
    {technique && <ExerciseGuideDialog exercise={technique} onClose={() => setTechnique(null)} />}
  </main>;
}

