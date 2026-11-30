import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startSession, writeSet, closeSession, deleteSet, saveFeedback, persistProgram, locked, reserveGeneration, completeGeneration, sessionInclude, sessionDto } from "../src/lib/workouts";
import { ApiError } from "../src/lib/errors";
import type { GeneratedProgram, Questionnaire } from "../src/lib/ai";
import { PATCH as editWorkout } from "../src/app/api/workouts/[id]/route";
import { GET as getMe } from "../src/app/api/me/route";
import { PATCH as saveProfile } from "../src/app/api/profile/route";
import { GET as getToday } from "../src/app/api/today/route";
import { POST as chat, GET as chatHistory } from "../src/app/api/health-chat/route";
import { currentWeekday, type FitnessProfile } from "../src/lib/fitness-profile";
import type { DashboardData } from "../src/lib/types";
import { movementKey } from "../src/lib/workout-load";
if (process.env.INTEGRATION_TESTS !== "true") throw new Error("Run integration tests only against a dedicated test DB with INTEGRATION_TESTS=true.");
test("PostgreSQL ownership, concurrency, snapshots, idempotency and quotas", async t => {
  Object.assign(process.env, { NODE_ENV: "test", AUTH_DEMO_MODE: "true", OPENROUTER_API_KEY: "test-only", AI_PROVIDER: "openrouter", AI_DAILY_LIMIT: "2" });
  const user = await prisma.user.upsert({ where: { authId: "demo-user" }, update: {}, create: { authId: "demo-user" } });
  const other = await prisma.user.create({ data: { authId: randomUUID() } });
  const suffix = randomUUID().slice(0, 8);
  const program: GeneratedProgram = { title: "Integration plan", summary: "Integration testing fixture program.", safetyNote: "Integration testing safety placeholder.", days: [{ day: 1, title: "Integration workout", focus: "Тест", exercises: [
    { name: `Squat ${suffix}`, muscleGroup: "Ноги", equipment: "Без оборудования", metric: "reps", sets: 2, reps: "8–12", restSeconds: 60, notes: "Test notes" },
    { name: `Plank ${suffix}`, muscleGroup: "Кор", equipment: "Без оборудования", metric: "seconds", sets: 2, reps: "30", restSeconds: 60, notes: "Timed exercise" },
  ] }] };
  const input: Questionnaire = { goal: "health", level: "beginner", daysPerWeek: 1, durationMinutes: 30, equipment: ["Без оборудования"], limitations: "" };
  try {
    const saved = await locked(user.id, tx => persistProgram(tx, user.id, program, "manual"));
    const workout = await prisma.planWorkout.findFirstOrThrow({ where: { programId: saved.id } });
    let sessionId = "", squatId = "", plankId = "", setId = "";
    await t.test("parallel starts create one active session", async () => {
      const responses = await Promise.all(Array.from({ length: 6 }, () => startSession(user.id, workout.id)));
      assert.equal(new Set(responses.map(result => result.session.id)).size, 1);
      assert.equal(responses.filter(result => !result.resumed).length, 1);
      sessionId = responses[0].session.id; squatId = responses[0].session.exercises[0].id; plankId = responses[0].session.exercises[1].id;
      assert.equal(responses[0].session.exercises.length, 2);
    });
    await t.test("a different user cannot write or finish this session", async () => {
      await assert.rejects(closeSession(other.id, sessionId), error => error instanceof ApiError && error.status === 404);
      await assert.rejects(writeSet(other.id, sessionId, { exerciseId: squatId, reps: 8, weight: 10, requestId: randomUUID() }), error => error instanceof ApiError && error.status === 404);
    });
    await t.test("retries of the same set are deduplicated", async () => {
      const values = { exerciseId: squatId, reps: 8, weight: 10, requestId: randomUUID() };
      const result = await Promise.all(Array.from({ length: 4 }, () => writeSet(user.id, sessionId, values)));
      assert.ok(result.every(session => session.sets.length === 1)); setId = result[0].sets[0].id;
      assert.equal(new Set(result.map(session => session.sets[0].completedAt)).size, 1);
      assert.ok(result.every(session => session.sets[0].requestId === values.requestId));
    });
    await t.test("timed sets use seconds; corrections and removal work", async () => {
      await assert.rejects(writeSet(user.id, sessionId, { exerciseId: plankId, reps: 30, weight: 0, requestId: randomUUID() }), error => error instanceof ApiError && error.status === 400);
      const timed = await writeSet(user.id, sessionId, { exerciseId: plankId, reps: 0, weight: 0, durationSeconds: 30, requestId: randomUUID() });
      assert.equal(timed.sets[1].durationSeconds, 30);
      const edited = await writeSet(user.id, sessionId, { exerciseId: squatId, reps: 9, weight: 12.5, requestId: randomUUID() }, setId); assert.equal(edited.sets[0].reps, 9);
      const removed = await deleteSet(user.id, sessionId, timed.sets[1].id); assert.equal(removed.sets.length, 1);
    });
    await t.test("cannot edit a plan while its workout is active", async () => {
      const response = await editWorkout(new Request("http://localhost/api/workouts/" + workout.id, { method: "PATCH", body: JSON.stringify({ title: "Changed", exercises: program.days[0].exercises }) }), { params: Promise.resolve({ id: workout.id }) });
      assert.equal(response.status, 409);
    });
    await t.test("finish is idempotent and closes the journal", async () => {
      const result = await Promise.all([closeSession(user.id, sessionId), closeSession(user.id, sessionId)]);
      assert.equal(result[0].finishedAt, result[1].finishedAt);
      await assert.rejects(writeSet(user.id, sessionId, { exerciseId: squatId, reps: 8, weight: 0, requestId: randomUUID() }), error => error instanceof ApiError && error.status === 409);
    });
    await t.test("feedback is upserted for the owner only", async () => {
      const feedback = { sessionId, rating: 4, effort: 7, notes: "Integration feedback" };
      await Promise.all([saveFeedback(user.id, feedback), saveFeedback(user.id, feedback)]);
      assert.equal(await prisma.feedback.count({ where: { userId: user.id, sessionId } }), 1);
      await assert.rejects(saveFeedback(other.id, feedback), error => error instanceof ApiError && error.status === 404);
    });
    await t.test("editing changes future targets while preserving past snapshots", async () => {
      const response = await editWorkout(new Request("http://localhost/api/workouts/" + workout.id, { method: "PATCH", body: JSON.stringify({ title: "Changed workout", exercises: program.days[0].exercises.map(item => ({ ...item, sets: 4 })) }) }), { params: Promise.resolve({ id: workout.id }) });
      assert.equal(response.status, 200);
      const old = sessionDto(await prisma.workoutSession.findUniqueOrThrow({ where: { id: sessionId }, include: sessionInclude }));
      assert.equal(old.exercises[0].sets, 2);
      assert.equal(old.title, "Integration workout");
      const future = await startSession(user.id, workout.id); assert.equal(future.session.exercises[0].sets, 4);
      await closeSession(user.id, future.session.id, true);
    });
    await t.test("AI reservations replay success and enforce persistent daily quotas", async () => {
      const key = randomUUID(); const run = await reserveGeneration(user.id, input, key);
      await assert.rejects(reserveGeneration(user.id, input, randomUUID()), error => error instanceof ApiError && error.status === 409);
      await completeGeneration(user, run.id, input, { program, provider: "openrouter", latencyMs: 10 });
      assert.equal((await reserveGeneration(user.id, input, key)).status, "completed");
      const second = await reserveGeneration(user.id, input, randomUUID()); await prisma.aiRun.update({ where: { id: second.id }, data: { status: "failed" } });
      await assert.rejects(reserveGeneration(user.id, input, randomUUID()), error => error instanceof ApiError && error.status === 429);
    });
    await t.test("direct table access cannot bypass server authorization", async () => {
      const tables = ["User", "Exercise", "Program", "PlanWorkout", "PlanExercise", "WorkoutSession", "SessionExercise", "SetLog", "ProgramVersion", "AiRun", "RateLimit", "Feedback", "_prisma_migrations"];
      assert.ok(await prisma.user.count() > 0);
      await prisma.$transaction(async tx => {
        // PostgreSQL's read-all role has SELECT grants but does not bypass RLS.
        await tx.$executeRawUnsafe("SET LOCAL ROLE pg_read_all_data");
        for (const table of tables) {
          // Identifiers come only from the fixed list above.
          const rows = await tx.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*) AS count FROM "${table}"`);
          assert.equal(rows[0].count, BigInt(0), `${table} must be private`);
        }
      });
      await assert.rejects(prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE pg_write_all_data");
        await tx.$executeRaw`INSERT INTO "User" ("id", "authId") VALUES (${randomUUID()}, ${randomUUID()})`;
      }), /row-level security/i);
    });
    await t.test("public production requests cannot use the demo account", async () => {
      Object.assign(process.env, { NODE_ENV: "production" }); delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      const response = await getMe(); assert.equal(response.status, 503); Object.assign(process.env, { NODE_ENV: "test" });
    });
    await t.test("builds a weekly plan from the saved profile and observes the selected days", async () => {
      const today = currentWeekday(new Date(), "Europe/Moscow");
      const tomorrow = today % 7 + 1;
      const profile: FitnessProfile = {
        heightCm: 178, weightKg: 73.5, age: 22, gymYears: 2, goal: "muscle", sex: "female",
        days: [tomorrow], benchmarks: { benchPress: { weightKg: 40, reps: 6 } }, limitations: "Без прыжков",
      };
      const save = (fitnessProfile: FitnessProfile) => saveProfile(new Request("http://localhost/api/profile", {
        method: "PATCH",
        body: JSON.stringify({ name: "Test", timezone: "Europe/Moscow", weeklyGoal: fitnessProfile.days.length, fitnessProfile, createPlan: true }),
      }));
      assert.equal((await save(profile)).status, 200);
      assert.equal((await (await getToday()).json()).workout, null);
      const initial: DashboardData = await (await getMe()).json();
      const first = initial.programs.find(item => item.id === initial.user.activeProgramId)?.workouts[0];
      assert.ok(first);
      assert.equal(first.weekday, tomorrow);
      assert.match(first.exercises.find(item => item.name === "Жим штанги лёжа")!.notes, /40 кг × 6/);
      assert.ok(first.exercises.some(item => item.name === "Разведение гантелей лёжа"));
      assert.deepEqual(initial.user.fitnessProfile, profile);
      assert.deepEqual(initial.weightReferences?.[movementKey({ name: "Жим штанги лёжа", equipment: "Штанга" })], { weight: 40, reps: 6 });
      assert.ok(initial.stats.muscleSets?.some(item => item.group === "Ноги" && item.count > 0));

      const days = [tomorrow, today, (today + 2) % 7 + 1];
      assert.equal((await save({ ...profile, days })).status, 200);
      const next: DashboardData = await (await getMe()).json();
      const workouts = next.programs.find(item => item.id === next.user.activeProgramId)?.workouts;
      assert.deepEqual(workouts?.map(item => item.weekday), [...days].sort((a, b) => a - b));
      assert.ok(workouts?.every(item => item.durationMinutes! < first.durationMinutes! && item.exercises.length < first.exercises.length));
      const scheduled = (await (await getToday()).json()).workout;
      assert.equal(scheduled.weekday, today);
      const { session } = await startSession(user.id, scheduled.id);
      assert.equal(session.planId, scheduled.id);
      assert.ok(session.exercises.length);
      await closeSession(user.id, session.id, true);
      const cardioWorkout = await editWorkout(new Request("http://localhost/api/workouts/" + scheduled.id, {
        method: "PATCH", body: JSON.stringify({ title: "Кардио", exercises: [
          { name: "Ходьба на беговой дорожке", equipment: "Тренажёры", muscleGroup: "Кардио", sets: 1, reps: "1200", restSeconds: 60, metric: "seconds", notes: "" },
        ] }),
      }), { params: Promise.resolve({ id: scheduled.id }) });
      assert.equal(cardioWorkout.status, 200);
      assert.equal((await startSession(user.id, scheduled.id)).session.exercises[0].reps, "1200");
    });
    await t.test("profile and chat automatically adapt existing plans and an active session across API failures", async () => {
      const active = await prisma.workoutSession.findFirst({ where: { userId: user.id, cancelledAt: null, finishedAt: null } });
      if (active) await closeSession(user.id, active.id, true);
      const fetchBefore = globalThis.fetch;
      const keyBefore = process.env.GROQ_API_KEY;
      process.env.GROQ_API_KEY = "local-test-only";
      const press = "Жим штанги лёжа";
      let requests = 0;
      let outage = false;
      globalThis.fetch = async (url, init) => {
        assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
        const body = JSON.parse(String(init?.body));
        assert.equal(body.response_format.json_schema.strict, true);
        assert.ok(!body.messages[1].content.includes(user.authId));
        requests++;
        if (outage) return new Response(null, { status: 429 });
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          action: "select", names: [press], lightNames: [press], reason: "Снижен объём.", reply: "Оставлен облегчённый вариант.",
        }) } }] });
      };
      const send = async (text: string, id = randomUUID()) => {
        const response = await chat(new Request("http://localhost/api/health-chat", { method: "POST", body: JSON.stringify({ text, id, consent: true }) }));
        assert.equal(response.status, 200);
        return response.json();
      };
      try {
        const current = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        const profile = current.fitnessProfile as FitnessProfile;
        const resp = await saveProfile(new Request("http://localhost/api/profile", { method: "PATCH", body: JSON.stringify({
          name: "Test", weeklyGoal: 3, timezone: "Europe/Moscow", fitnessProfile: { ...profile, limitations: "Быстро устаю" }, healthConsent: true,
        }) }));
        assert.equal(resp.status, 200);
        assert.equal(requests, 1);
        const first: DashboardData = await (await getMe()).json();
        const available = first.programs.flatMap(p => p.workouts).find(w => w.exercises.some(e => e.name === press))!;
        assert.ok(available.exercises.every(e => e.name === press && e.sets === 1 && e.light));
        const started = (await startSession(user.id, available.id)).session;
        const key = randomUUID();
        await send("Я сломал ногу на этой неделе", key);
        await send("Я сломал ногу на этой неделе", key);
        assert.equal(requests, 2);
        assert.equal((await (await getMe()).json()).active.exercises.length, 0);
        await assert.rejects(writeSet(user.id, started.id, { exerciseId: started.exercises[0].id, requestId: randomUUID(), reps: 1, weight: 0 }), /приостановлено/);
        await closeSession(user.id, started.id, true);
        await send("Прошло четыре недели, могу увеличить вес?");
        await assert.rejects(startSession(user.id, available.id), /на паузе/);
        await send("Врач разрешил только: Жим ногами в платформе; 2 кг; 1×6");
        const adjusted: DashboardData = await (await getMe()).json();
        const day = adjusted.programs.flatMap(p => p.workouts).find(w => w.exercises.some(e => e.weightCap === 2))!;
        const legSession = (await startSession(user.id, day.id)).session;
        const values = { exerciseId: legSession.exercises[0].id, requestId: randomUUID(), reps: 6, weight: 2 };
        await assert.rejects(writeSet(user.id, legSession.id, { ...values, weight: 3 }), /превышают/);
        await writeSet(user.id, legSession.id, values);
        await assert.rejects(writeSet(user.id, legSession.id, { ...values, requestId: randomUUID() }), /превышают/);
        outage = true;
        const last = await send("Нога снова болит");
        assert.match(last.turns.at(-1).reply, /Лимит/);
        await assert.rejects(writeSet(user.id, legSession.id, { ...values, requestId: randomUUID() }), /приостановлено/);
        assert.equal((await (await chatHistory()).json()).turns.at(-1).text, "Нога снова болит");
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).healthCoach, null);
        const requestCount = requests;
        const offline = await chat(new Request("http://localhost/api/health-chat", { method: "POST", body: JSON.stringify({
          id: randomUUID(), text: "Врач разрешил только: Жим ногами в платформе; 1 кг; 1×4", consent: false, prescription: true,
        }) }));
        assert.equal(offline.status, 200);
        assert.equal((await offline.json()).turns.at(-1).failed, false);
        assert.equal(requests, requestCount);
      } finally {
        globalThis.fetch = fetchBefore;
        if (keyBefore === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = keyBefore;
      }
    });
    await t.test("the schedule and resumed session both retain an adapted warmup for localized restrictions", async () => {
      const current = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      await prisma.workoutSession.updateMany({ where: { userId: user.id, cancelledAt: null, finishedAt: null }, data: { cancelledAt: new Date() } });
      await prisma.user.update({ where: { id: user.id }, data: { healthCoach: { consent: false, pending: null, turns: [], policy: { mode: "normal", names: [], lightNames: [], note: "", dose: null } } } });
      const report = async (limitations: string) => {
        const response = await saveProfile(new Request("http://localhost/api/profile", { method: "PATCH", body: JSON.stringify({
          name: "Test", weeklyGoal: 3, timezone: "Europe/Moscow", fitnessProfile: { ...current.fitnessProfile as FitnessProfile, sex: "unspecified", limitations },
          healthConsent: false, createPlan: true,
        }) }));
        assert.equal(response.status, 200);
        const next: DashboardData = await (await getMe()).json();
        return next.programs.find(p => p.id === next.user.activeProgramId)!.workouts;
      };
      const kneeDays = await report("Ушиб колена");
      assert.ok(kneeDays.some(day => day.exercises.length && day.warmup?.length));
      assert.ok(kneeDays.every(day => day.exercises.every(e => e.muscleGroup !== "Ноги")));
      const backup = kneeDays.find(day => day.exercises.length)!;
      const { session } = await startSession(user.id, backup.id);
      assert.deepEqual(session.warmup, backup.warmup);
      assert.deepEqual((await startSession(user.id)).session.warmup, backup.warmup);
      await closeSession(user.id, session.id, true);
      // Start a separate scenario after the old injury was resolved.
      await report("Врач снял все ограничения на тренировки");
      const shoulderDays = await report("Растяжение большой круглой мышцы, исключить вертикальную тягу на месяц");
      assert.ok(shoulderDays.some(day => day.exercises.some(e => e.muscleGroup === "Ноги")));
      assert.ok(shoulderDays.every(day => day.exercises.every(e => !e.name.includes("Вертикальная тяга"))));
      const restored = await report("");
      assert.equal(restored.length, 3);
      assert.ok(restored.every(day => day.exercises.length && day.warmup?.length));
      assert.ok(restored.some(day => day.exercises.some(e => e.name.includes("Вертикальная тяга"))));

      await report("Перелом ноги");
      const restoredFromPause = await report("");
      assert.ok(restoredFromPause.every(day => day.exercises.length && day.warmup?.length));

      await report("Ушиб колена");
      const keyBefore = process.env.GROQ_API_KEY;
      delete process.env.GROQ_API_KEY;
      try {
        const reported = await chat(new Request("http://localhost/api/health-chat", { method: "POST", body: JSON.stringify({
          id: randomUUID(), text: "Я сломал ногу сегодня", consent: true,
        }) }));
        assert.equal(reported.status, 200);
      } finally {
        if (keyBefore !== undefined) process.env.GROQ_API_KEY = keyBefore;
      }
      const stillPaused = await report("");
      assert.ok(stillPaused.every(day => !day.exercises.length));
    });
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: user.id + ":" } } });
    await prisma.exercise.deleteMany({ where: { name: { endsWith: suffix } } });
    await prisma.$disconnect();
  }
});
