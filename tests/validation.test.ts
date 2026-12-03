import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setLogSchema, profileSchema, feedbackSchema } from "../src/lib/validation";
import { computeStats, weeklyMuscleSets } from "../src/lib/stats";
import { assertSameOrigin, ApiError } from "../src/lib/errors";
import { plannedRestSeconds, restAfterSet } from "../src/lib/workout-rest";
import { movementKey, recommendedWeight, weightReferences } from "../src/lib/workout-load";
import { workoutWarmup } from "../src/lib/workout-warmup";
import { exerciseCatalog } from "../src/lib/exercise-catalog";
import { exerciseGuide } from "../src/lib/exercise-guides";
const set = { exerciseId: "pushup", reps: 8, weight: 0, requestId: randomUUID() };
test("validates the real repetition and timed set schemas", () => {
  assert.equal(setLogSchema.safeParse(set).success, true);
  for (const body of [{ ...set, reps: 0 }, { ...set, weight: -1 }, { ...set, reps: 1.5 }, { ...set, weight: Infinity }, { ...set, requestId: "duplicate" }]) assert.equal(setLogSchema.safeParse(body).success, false);
  assert.equal(setLogSchema.safeParse({ ...set, reps: 0, durationSeconds: 30 }).success, true);
  assert.equal(setLogSchema.safeParse({ ...set, durationSeconds: 30 }).success, false);
  assert.equal(setLogSchema.safeParse({ ...set, reps: 0, durationSeconds: 30, weight: 5 }).success, false);
});
test("validates profile timezone and bounded feedback", () => {
  assert.equal(profileSchema.safeParse({ name: "Анна", weeklyGoal: 3, timezone: "Europe/Moscow" }).success, true);
  assert.equal(profileSchema.safeParse({ name: "Анна", weeklyGoal: 8, timezone: "invalid" }).success, false);
  assert.equal(feedbackSchema.safeParse({ rating: 5, effort: 11, sessionId: "s" }).success, false);
});
test("computes volume from repetitions, excludes cancellations, and uses the user's calendar", () => {
  const stats = computeStats([
    { finishedAt: "2026-09-30T22:30:00Z", sets: [{ reps: 10, weight: 20 }, { reps: 0, weight: 0, durationSeconds: 30 }] },
    { finishedAt: "2026-10-01T10:00:00Z", sets: [{ reps: 5, weight: 10 }] },
    { cancelledAt: "2026-10-01T11:00:00Z", sets: [{ reps: 100, weight: 50 }] },
    { sets: [{ reps: 10, weight: 50 }] },
  ], new Date("2026-10-01T12:00:00Z"), "Europe/Moscow");
  assert.equal(stats.monthCount, 2); assert.equal(stats.weekCount, 2); assert.equal(stats.weekVolume, 250);
  assert.deepEqual(stats.days.at(-1), { date: "2026-10-01", count: 2, volume: 250 });
});
test("blocks cross-site mutations", () => {
  const old = process.env.APP_URL; delete process.env.APP_URL;
  try {
    assertSameOrigin(new Request("https://forma.example/api/programs", { headers: { Origin: "https://forma.example" } }));
    assert.throws(() => assertSameOrigin(new Request("https://forma.example/api/programs", { headers: { Origin: "https://evil.example" } })), error => error instanceof ApiError && error.status === 403);
  } finally { if (old === undefined) delete process.env.APP_URL; else process.env.APP_URL = old; }
});

test("rest varies by exercise, goal and the sets performed", () => {
  const shoulders = { name: "Подъём гантелей в стороны", muscleGroup: "Плечи" };
  const legs = { name: "Жим ногами в платформе", muscleGroup: "Ноги" };
  assert.equal(plannedRestSeconds(shoulders, "fat_loss"), 60);
  assert.equal(plannedRestSeconds(legs, "muscle"), 165);
  assert.ok(plannedRestSeconds(legs, "strength") < plannedRestSeconds(legs, "muscle"));

  const legPress = { ...legs, restSeconds: 165 };
  const ordinary = { reps: 10, weight: 80 };
  const heavier = { reps: 8, weight: 90 };
  assert.equal(restAfterSet(legPress, ordinary, [], 0), 165);
  assert.equal(restAfterSet(legPress, ordinary, [ordinary], 2), 170);
  assert.equal(restAfterSet(legPress, ordinary, [], 4, undefined, true), 175);
  assert.equal(restAfterSet(legPress, ordinary, [ordinary], 5, undefined, true), 180);
  assert.equal(restAfterSet(legPress, ordinary, [ordinary, ordinary], 5), 175);
  assert.equal(restAfterSet({ ...legPress, sets: 5 }, ordinary, [ordinary, ordinary], 5), 185);
  assert.equal(restAfterSet(legPress, heavier, [], 0, ordinary), 195);
  assert.equal(restAfterSet(legPress, heavier, [ordinary, ordinary], 10), 210);
  assert.equal(restAfterSet({ ...shoulders, restSeconds: 80 }, { reps: 6, weight: 18 }, [], 9), 90);
  assert.equal(restAfterSet({ ...legs, restSeconds: 240 }, heavier, [], 0, ordinary), 240);
});

test("counts logged primary-muscle sets from Monday in the user timezone", () => {
  const set = { muscleGroup: "Спина", reps: 12, durationSeconds: null, completedAt: new Date("2026-11-29T21:00:00Z") };
  const rows = weeklyMuscleSets([
    ...Array(4).fill(set), ...Array(4).fill({ ...set, muscleGroup: "Широчайшие мышцы спины" }),
    { ...set, completedAt: new Date("2026-11-29T20:59:59Z") },
    { ...set, muscleGroup: "Кор", reps: 0, durationSeconds: 30 },
    { ...set, muscleGroup: "Плечи", reps: 0 },
  ], new Date("2026-11-30T12:00:00Z"), "Europe/Moscow");
  assert.equal(rows.length, 7);
  assert.equal(rows.find(row => row.group === "Спина")?.count, 8);
  assert.equal(rows.find(row => row.group === "Кор")?.count, 1);
  assert.equal(rows.find(row => row.group === "Плечи")?.count, 0);
});

test("suggests weight from recent sets of the same movement and equipment", () => {
  const exercise = { name: "Жим штанги лёжа", equipment: "Штанга", metric: "reps", reps: "8–12" };
  const old = { ...exercise, reps: 8, weight: 40, completedAt: new Date("2026-11-27T10:00:00Z"), cancelled: false };
  const recent = { ...old, reps: 6, weight: 50, completedAt: new Date("2026-11-28T10:00:00Z") };
  const refs = weightReferences([recent, old, { ...recent, weight: 100, completedAt: new Date("2026-11-29T10:00:00Z"), cancelled: true }]);
  assert.deepEqual(refs[movementKey(exercise)], { reps: 6, weight: 50 });
  assert.equal(recommendedWeight(exercise, refs), 47);
  assert.equal(recommendedWeight({ ...exercise, reps: "5–8" }, refs), 50);
  assert.equal(recommendedWeight({ ...exercise, equipment: "Гантели" }, refs), undefined);
  assert.equal(recommendedWeight({ ...exercise, name: "Жим штанги на наклонной скамье" }, refs), undefined);
});

test("the gym library provides a unique movement and guide per entry, and warm-ups adapt to the goal", () => {
  assert.equal(new Set(exerciseCatalog.map(exercise => exercise.name)).size, 135);
  assert.ok(exerciseCatalog.every(exercise => exerciseGuide(exercise.name)?.steps.length));
  assert.equal(exerciseCatalog.filter(exercise => exercise.muscleGroup === "Кардио" && exercise.metric === "seconds").length, 16);
  assert.equal(exerciseCatalog.filter(exercise => exercise.muscleGroup === "Разминка").length, 32);
  const exercises = [{ name: "Жим ногами в платформе", muscleGroup: "Ноги" }];
  const warmup = workoutWarmup(exercises, "fat_loss");
  assert.equal(warmup[0].minutes, 20);
  assert.match(warmup.find(item => item.title === "Валик")!.instructions, /бедра/);
  assert.match(warmup.find(item => item.title === "Лёгкая резинка")!.instructions, /мини-лентой/);
  assert.equal(workoutWarmup(exercises, "muscle")[0].minutes, 10);
});
