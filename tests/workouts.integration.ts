import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startSession, writeSet, closeSession, deleteSet, saveFeedback, reserveGeneration, completeGeneration, sessionInclude, sessionDto } from "../src/lib/workouts";
import { persistProgram } from "../src/lib/program-persistence";
import { ApiError } from "../src/lib/errors";
import type { GeneratedProgram, Questionnaire } from "../src/lib/ai";
import { GET as getWorkout, PATCH as editWorkout } from "../src/app/api/workouts/[id]/route";
import { POST as createProgram } from "../src/app/api/programs/route";
import { GET as getMe } from "../src/app/api/me/route";
import { PUT as saveQuestionnaire } from "../src/app/api/profile/questionnaire/route";
import { POST as generateFromProfile } from "../src/app/api/ai/program/route";
import { GET as getSessions } from "../src/app/api/sessions/route";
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
  const fitnessProfile = { ...input, ageYears: 26, activity: "occasional", limitationStatus: "specified", limitations: "Исключить прыжки" };
  const questionnaireRequest = (body: unknown) => new Request("http://localhost/api/profile/questionnaire", {
    method: "PUT", body: JSON.stringify(body),
  });
  const starterExerciseIds: string[] = [];
  try {
    await t.test("an empty dashboard excludes another user's program and active session", async () => {
      await prisma.program.create({ data: { userId: other.id, name: "Other user's program" } });
      await prisma.workoutSession.create({ data: { userId: other.id, title: "Other user's session" } });
      const response = await getMe();
      assert.equal(response.status, 200);
      const dashboard = await response.json();
      assert.deepEqual(dashboard.programs, []);
      assert.equal(dashboard.active, null);
      assert.equal(dashboard.stats.total, 0);
    });
    await t.test("legacy answers prefill onboarding and the validated questionnaire survives reload", async () => {
      await prisma.user.update({ where: { id: user.id }, data: { questionnaire: input } });
      const before = await (await getMe()).json();
      assert.equal(before.user.onboardingRequired, true);
      assert.deepEqual(before.user.questionnaire, input);

      const missing = await generateFromProfile(new Request("http://localhost/api/ai/program", {
        method: "POST", body: JSON.stringify({ ...fitnessProfile, requestId: randomUUID() }),
      }));
      assert.equal(missing.status, 409);
      assert.equal((await missing.json()).code, "questionnaire_required");
      assert.equal(await prisma.aiRun.count({ where: { userId: user.id } }), 0);
      assert.equal((await saveQuestionnaire(questionnaireRequest({ ...fitnessProfile, limitations: "  " }))).status, 400);
      assert.equal((await saveQuestionnaire(questionnaireRequest({ ...fitnessProfile, userId: other.id }))).status, 200);

      const after = await (await getMe()).json();
      assert.equal(after.user.onboardingRequired, false);
      assert.deepEqual(after.user.questionnaire, fitnessProfile);
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).questionnaire, null);
    });
    await t.test("the starter plan is saved with workouts, version and active selection", async () => {
      const title = "Мой стартовый план_1";
      const existingExercises = new Set((await prisma.exercise.findMany({
        where: { equipment: "Без оборудования", name: { in: ["Приседания с собственным весом", "Отжимания от стены", "Планка"] } },
        select: { id: true },
      })).map(exercise => exercise.id));
      const response = await createProgram(new Request("http://localhost/api/programs", {
        method: "POST",
        body: JSON.stringify({ name: title }),
      }));
      assert.equal(response.status, 201);
      const { programId, savedProgram } = await response.json();
      const starter = await prisma.program.findUniqueOrThrow({
        where: { id: programId },
        include: { planWorkouts: { include: { exercises: { orderBy: { order: "asc" } } } }, versions: true },
      });
      const linkedExercises = starter.planWorkouts.flatMap(workout => workout.exercises.map(exercise => exercise.exerciseId));
      starterExerciseIds.push(...linkedExercises.filter(id => !existingExercises.has(id)));
      try {
        assert.equal(starter.userId, user.id);
        assert.equal(starter.name, title);
        assert.equal(starter.versions[0].source, "manual");
        assert.equal(starter.planWorkouts.length, 1);
        assert.deepEqual(starter.planWorkouts[0].exercises.map(exercise => exercise.metric), ["reps", "reps", "seconds"]);
        const dashboard = await (await getMe()).json();
        assert.equal(dashboard.user.activeProgramId, programId);
        const dashboardProgram = dashboard.programs.find((entry: { id: string }) => entry.id === programId);
        assert.equal(dashboardProgram.workouts[0].exercises.length, 3);
        assert.deepEqual(savedProgram, dashboardProgram);
      } finally {
        await prisma.program.delete({ where: { id: programId } });
      }
    });
    await t.test("one catalog exercise can appear on different program days", async () => {
      const firstDay = program.days[0];
      const secondDay = { ...firstDay, day: 2, exercises: firstDay.exercises.map(exercise => ({ ...exercise, sets: 4 })) };
      const saved = await persistProgram(prisma, user.id, { ...program, days: [firstDay, secondDay] }, "manual");
      try {
        const workouts = await prisma.planWorkout.findMany({
          where: { programId: saved.id },
          include: { exercises: { orderBy: { order: "asc" } } },
          orderBy: { dayOfWeek: "asc" },
        });
        assert.deepEqual(workouts[0].exercises.map(exercise => exercise.exerciseId), workouts[1].exercises.map(exercise => exercise.exerciseId));
        assert.deepEqual(workouts[1].exercises.map(exercise => exercise.targetSets), [4, 4]);
      } finally {
        await prisma.program.delete({ where: { id: saved.id } });
      }
    });
    const saved = await persistProgram(prisma, user.id, program, "manual");
    const workout = await prisma.planWorkout.findFirstOrThrow({ where: { programId: saved.id } });
    await t.test("the lightweight dashboard loads day details on demand for the owner only", async () => {
      const full = await (await getMe()).json();
      const response = await getMe(new Request("http://localhost/api/me?view=summary"));
      assert.equal(response.status, 200);
      const summary = await response.json();

      assert.deepEqual(summary.stats, full.stats);
      assert.deepEqual(summary.user, full.user);
      assert.deepEqual(summary.programs[0].data, { summary: program.summary, safetyNote: program.safetyNote });
      assert.deepEqual(summary.programs[0].workouts[0].exercises, []);
      assert.equal(summary.programs[0].workouts[0].exerciseCount, 2);

      const request = new Request("http://localhost/api/workouts/" + workout.id);
      const getDay = (id: string) => getWorkout(request, { params: Promise.resolve({ id }) });
      const detail = await getDay(workout.id);
      assert.equal(detail.status, 200);
      assert.deepEqual((await detail.json()).workout, full.programs[0].workouts[0]);

      const otherProgram = await prisma.program.findFirstOrThrow({ where: { userId: other.id } });
      const otherWorkout = await prisma.planWorkout.create({ data: { programId: otherProgram.id, title: "Other workout", dayOfWeek: 1 } });
      assert.equal((await getDay(otherWorkout.id)).status, 404);
    });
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
    });
    await t.test("timed sets use seconds; corrections and removal work", async () => {
      await assert.rejects(writeSet(user.id, sessionId, { exerciseId: plankId, reps: 30, weight: 0, requestId: randomUUID() }), error => error instanceof ApiError && error.status === 400);
      const timed = await writeSet(user.id, sessionId, { exerciseId: plankId, reps: 0, weight: 0, durationSeconds: 30, requestId: randomUUID() });
      assert.equal(timed.sets[1].durationSeconds, 30);
      const edited = await writeSet(user.id, sessionId, { exerciseId: squatId, reps: 9, weight: 12.5, requestId: randomUUID() }, setId); assert.equal(edited.sets[0].reps, 9);
      const removed = await deleteSet(user.id, sessionId, timed.sets[1].id); assert.equal(removed.sets.length, 1);
    });
    await t.test("the dashboard returns the complete active session and planned exercises", async () => {
      const expectedSession = await prisma.workoutSession.findUniqueOrThrow({ where: { id: sessionId }, include: sessionInclude });
      const response = await getMe();
      assert.equal(response.status, 200);
      const dashboard = await response.json();
      assert.deepEqual(dashboard.active, JSON.parse(JSON.stringify(sessionDto(expectedSession))));
      assert.deepEqual(dashboard.programs.map((entry: { id: string }) => entry.id), [saved.id]);
      assert.equal(dashboard.programs[0].data.title, program.title);
      assert.equal(dashboard.programs[0].workouts[0].exercises[0].name, program.days[0].exercises[0].name);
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
    await t.test("dashboard statistics include a completed workout and its recorded volume", async () => {
      const response = await getMe();
      assert.equal(response.status, 200);
      const dashboard = await response.json();
      assert.equal(dashboard.active, null);
      assert.equal(dashboard.stats.total, 1);
      assert.equal(dashboard.stats.weekCount, 1);
      assert.equal(dashboard.stats.weekVolume, 9 * 12.5);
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
    await t.test("session history preserves session details, cursor order and owner boundaries", async () => {
      const history = (cursor?: string) => getSessions(new Request("http://localhost/api/sessions" + (cursor ? "?cursor=" + cursor : "")));
      const expected = await prisma.workoutSession.findMany({ where: { userId: user.id }, include: sessionInclude, orderBy: [{ startedAt: "desc" }, { id: "desc" }] });
      const first = await history();
      assert.equal(first.status, 200);
      assert.deepEqual(await first.json(), { sessions: JSON.parse(JSON.stringify(expected.map(sessionDto))), nextCursor: null });
      const foreign = await prisma.workoutSession.findFirstOrThrow({ where: { userId: other.id } });
      assert.equal((await history(foreign.id)).status, 400);
      assert.equal((await history("missing")).status, 400);
      const stamp = new Date();
      await prisma.workoutSession.createMany({ data: Array.from({ length: 30 }, () => ({ userId: user.id, startedAt: stamp, finishedAt: stamp })) });
      const sorted = await prisma.workoutSession.findMany({ where: { userId: user.id }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: { id: true } });
      const page1 = await (await history()).json();
      assert.equal(page1.nextCursor, sorted[29].id);
      const page2 = await (await history(page1.nextCursor)).json();
      assert.equal(page2.nextCursor, null);
      assert.deepEqual([...page1.sessions, ...page2.sessions].map(s => s.id), sorted.map(s => s.id));
      assert.deepEqual(await (await history(sorted.at(-1)!.id)).json(), { sessions: [], nextCursor: null });
    });
    await t.test("AI reservations replay success and enforce persistent daily quotas", async () => {
      const key = randomUUID(); const run = await reserveGeneration(user.id, input, key);
      await assert.rejects(reserveGeneration(user.id, input, randomUUID()), error => error instanceof ApiError && error.status === 409);
      await completeGeneration(user.id, run.id, { program, provider: "openrouter", latencyMs: 10 });
      assert.equal((await reserveGeneration(user.id, input, key)).status, "completed");
      const second = await reserveGeneration(user.id, input, randomUUID()); await prisma.aiRun.update({ where: { id: second.id }, data: { status: "failed" } });
      await assert.rejects(reserveGeneration(user.id, input, randomUUID()), error => error instanceof ApiError && error.status === 429);
    });
    await t.test("generation uses the saved answers and leaves edits during generation in place", async () => {
      process.env.AI_DAILY_LIMIT = "10";
      const previousFetch = globalThis.fetch;
      const edited = { ...fitnessProfile, activity: "low", limitationStatus: "none", limitations: "" };
      let modelCalls = 0;
      globalThis.fetch = async (url, options) => {
        assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
        const body = JSON.parse(String(options?.body));
        const modelInput = JSON.parse(body.messages[1].content);
        assert.deepEqual(modelInput.questionnaire, fitnessProfile);
        modelCalls++;
        assert.equal((await saveQuestionnaire(questionnaireRequest(edited))).status, 200);
        return Response.json({ choices: [{ message: { content: JSON.stringify(program) } }] });
      };
      try {
        const response = await generateFromProfile(new Request("http://localhost/api/ai/program", {
          method: "POST", body: JSON.stringify({ requestId: randomUUID(), ...edited }),
        }));
        assert.equal(response.status, 201);
        assert.equal(modelCalls, 1);
        assert.deepEqual((await (await getMe()).json()).user.questionnaire, edited);
      } finally {
        globalThis.fetch = previousFetch;
      }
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
        await tx.$executeRawUnsafe("SET LOCAL ROLE pg_read_all_data");
        await persistProgram(tx, user.id, program, "manual");
      }), /permission denied for function forma_save_program/i);
      await assert.rejects(prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE pg_write_all_data");
        await tx.$executeRaw`INSERT INTO "User" ("id", "authId") VALUES (${randomUUID()}, ${randomUUID()})`;
      }), /row-level security/i);
    });
    await t.test("public production requests cannot use the demo account", async () => {
      Object.assign(process.env, { NODE_ENV: "production" }); delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      const response = await getMe(); assert.equal(response.status, 503); Object.assign(process.env, { NODE_ENV: "test" });
    });
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } });
    await prisma.rateLimit.deleteMany({ where: { key: { startsWith: user.id + ":" } } });
    await prisma.exercise.deleteMany({ where: { name: { endsWith: suffix } } });
    await prisma.exercise.deleteMany({ where: { id: { in: starterExerciseIds }, planExercises: { none: {} }, sessionExercises: { none: {} } } });
    await prisma.$disconnect();
  }
});
