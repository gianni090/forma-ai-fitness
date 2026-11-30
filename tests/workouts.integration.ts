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
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: user.id + ":" } } });
    await prisma.exercise.deleteMany({ where: { name: { endsWith: suffix } } });
    await prisma.$disconnect();
  }
});
