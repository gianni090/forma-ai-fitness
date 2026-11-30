import test from "node:test";
import assert from "node:assert/strict";
import { generateProgram, parseProgram, questionnaireSchema, type GeneratedProgram } from "../src/lib/ai";
import { ApiError } from "../src/lib/errors";
import { equipmentOptions, goalOptions, sessionMinutes, type FitnessProfile } from "../src/lib/fitness-profile";
import { buildWeeklyProgram, weeklySplit } from "../src/lib/weekly-program";
const input = questionnaireSchema.parse({ goal: "health", level: "beginner", daysPerWeek: 1, durationMinutes: 30, equipment: ["Без оборудования"] });
const program: GeneratedProgram = { title: "Базовая программа", summary: "Начальная программа на один тренировочный день.", safetyNote: "При боли остановитесь и обратитесь к специалисту.", days: [{ day: 1, title: "Всё тело", focus: "Базовая подготовка", exercises: [{ name: "Приседания", muscleGroup: "Ноги", equipment: "Без оборудования", metric: "reps", sets: 2, reps: "8–12", restSeconds: 60, notes: "Комфортная амплитуда." }] }] };
const profile: FitnessProfile = { heightCm: 177, weightKg: 71, age: 23, gymYears: 1, goal: "health", days: [3], benchmarks: { benchPress: { weightKg: 42, reps: 6 } }, limitations: "Без прыжков" };
const gymInput = { ...input, equipment: [...equipmentOptions] };
test("profile sex selects exercise variations while preserving the logged lifts and volume", () => {
  const female = buildWeeklyProgram({ ...profile, sex: "female" });
  const male = buildWeeklyProgram({ ...profile, sex: "male" });
  const neutral = buildWeeklyProgram({ ...profile, sex: "unspecified" });
  assert.notDeepEqual(female.days[0].exercises.map(item => item.name), male.days[0].exercises.map(item => item.name));
  assert.deepEqual(neutral, buildWeeklyProgram(profile));
  for (const plan of [female, male]) {
    assert.deepEqual(plan.days[0].exercises.map(({ reps, sets, muscleGroup }) => ({ reps, sets, muscleGroup })),
      neutral.days[0].exercises.map(({ reps, sets, muscleGroup }) => ({ reps, sets, muscleGroup })));
    assert.equal(plan.days[0].exercises.find(item => item.name === "Жим штанги лёжа")?.reps, "6");
  }
});
test("validates day count, equipment, duplicate exercises and targets", () => {
  assert.deepEqual(parseProgram(JSON.stringify(program), input), program);
  assert.deepEqual(parseProgram("\x60\x60\x60json\n" + JSON.stringify(program) + "\n\x60\x60\x60", input), program);
  const day = program.days[0], exercise = day.exercises[0];
  for (const invalid of [
    { ...program, days: [day, day] },
    { ...program, days: [{ ...day, day: 2 }] },
    { ...program, days: [{ ...day, exercises: [exercise, exercise] }] },
    { ...program, days: [{ ...day, exercises: [{ ...exercise, equipment: "Штанга" }] }] },
    { ...program, days: [{ ...day, exercises: [{ ...exercise, reps: "12–8" }] }] },
  ]) assert.throws(() => parseProgram(JSON.stringify(invalid), input), error => error instanceof ApiError && error.code === "invalid_ai_output");
});
test("weekly plans vary time by goal and spread the main muscle groups across the chosen days", () => {
  const primary = new Set(["Ноги", "Грудь", "Спина"]);
  for (let count = 1; count <= 7; count++) {
    const times = goalOptions.map(goal => sessionMinutes(count, goal));
    assert.equal(new Set(times).size, goalOptions.length);
    assert.ok(times.every(time => time >= 50));
    if (count === 1) assert.ok(times.every(time => time >= 120 && time <= 180));
    if (count === 2) assert.ok(times.every(time => time >= 90 && time <= 120));
    if (count > 1) assert.ok(goalOptions.every(goal => sessionMinutes(count, goal) < sessionMinutes(count - 1, goal)));

    const days = Array.from({ length: count }, (_, index) => index + 1);
    const weekly = buildWeeklyProgram({ ...profile, days });
    const split = weeklySplit(count);
    assert.deepEqual(parseProgram(JSON.stringify(weekly), { ...gymInput, daysPerWeek: count }, split), weekly);
    const groupsPerDay = weekly.days.map(day => new Set(day.exercises.map(exercise => exercise.muscleGroup).filter(group => primary.has(group))));
    assert.deepEqual(new Set(groupsPerDay.flatMap(groups => [...groups])), primary);
    if (count <= 2) assert.deepEqual(groupsPerDay.map(groups => groups.size), count === 1 ? [3] : [2, 1]);
    else assert.ok(groupsPerDay.every(groups => groups.size <= 1));
    assert.ok(weekly.days.every(day => day.exercises.length >= 4));
    if (count === 3) assert.deepEqual(weekly.days.map(day => day.title), ["Грудь + бицепс", "Спина + трицепс", "Ноги + кор"]);
  }
});
test("rejects a scheduled AI workout with too few exercises or an extra primary group", () => {
  const plan = buildWeeklyProgram({ ...profile, days: [1, 3, 5] });
  const settings = { ...gymInput, daysPerWeek: 3 };
  const [day, ...rest] = plan.days;
  for (const exercises of [day.exercises.slice(0, 3), [...day.exercises, rest[0].exercises[0]]]) {
    assert.throws(() => parseProgram(JSON.stringify({ ...plan, days: [{ ...day, exercises }, ...rest] }), settings, weeklySplit(3)),
      error => error instanceof ApiError && error.code === "invalid_ai_output");
  }
});
test("uses OpenRouter structured output, bounded history and safe failures", async t => {
  const previous = { ...process.env }; Object.assign(process.env, { AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key", NODE_ENV: "test" });
  try {
    await t.test("sends the configured request and validates its response", async () => {
      const selectedProfile = { ...profile, sex: "female" } as const;
      const weekly = buildWeeklyProgram(selectedProfile);
      const result = await generateProgram(gymInput, {
        workouts: [], feedback: [{ rating: 3, effort: 9, notes: "Слишком сложно" }],
        profile: selectedProfile,
      }, async (url, options) => {
        assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
        const body = JSON.parse(String(options?.body)); assert.equal(body.response_format.type, "json_schema"); assert.equal(body.provider.require_parameters, true);
        assert.match(body.messages[1].content, /Слишком сложно/); assert.ok(options?.signal);
        const { fitnessProfile, weeklySplit: requestedSplit, preferredVariations, exerciseCatalog } = JSON.parse(body.messages[1].content);
        assert.deepEqual(fitnessProfile.days, [3]);
        assert.equal(fitnessProfile.heightCm, 177);
        assert.equal(fitnessProfile.limitations, "Без прыжков");
        assert.equal(fitnessProfile.sex, "female");
        assert.ok(preferredVariations.includes("Разведение гантелей лёжа"));
        assert.ok(exerciseCatalog.some((item: { muscleGroup: string }) => item.muscleGroup === "Кардио"));
        assert.equal(exerciseCatalog.some((item: { muscleGroup: string }) => item.muscleGroup === "Разминка"), false);
        assert.deepEqual(fitnessProfile.benchmarks, [{ exercise: "Жим штанги лёжа", weightKg: 42, reps: 6 }]);
        assert.deepEqual(requestedSplit[0].mainGroups, ["Ноги", "Грудь", "Спина"]);
        return Response.json({ choices: [{ message: { content: JSON.stringify(weekly) }, finish_reason: "stop" }] });
      });
      assert.equal(result.provider, "openrouter"); assert.deepEqual(result.program, weekly);
    });
    for (const [status, code] of [[401, "ai_access"], [402, "ai_balance"], [429, "ai_rate_limit"], [500, "ai_upstream"]] as const) await t.test(`handles HTTP ${status} without leaking upstream bodies`, async () => {
      await assert.rejects(generateProgram(input, undefined, async () => new Response("secret-provider-detail", { status })), error => error instanceof ApiError && error.code === code && !error.message.includes("secret"));
    });
    await t.test("handles errors carried by a successful HTTP response", async () => {
      await assert.rejects(generateProgram(input, undefined, async () => Response.json({ error: { code: 429 } })), error => error instanceof ApiError && error.code === "ai_rate_limit");
    });
    await t.test("rejects truncated output and timeout", async () => {
      await assert.rejects(generateProgram(input, undefined, async () => Response.json({ choices: [{ finish_reason: "length", message: { content: "{}" } }] })), error => error instanceof ApiError && error.code === "ai_truncated");
      await assert.rejects(generateProgram(input, undefined, async () => { throw new DOMException("timeout", "TimeoutError"); }), error => error instanceof ApiError && error.status === 504);
    });
    await t.test("requires an API key and forbids Ollama in production", async () => {
      delete process.env.OPENROUTER_API_KEY;
      await assert.rejects(generateProgram(input), error => error instanceof ApiError && error.code === "ai_not_configured");
      Object.assign(process.env, { AI_PROVIDER: "ollama", NODE_ENV: "production" });
      await assert.rejects(generateProgram(input), error => error instanceof ApiError && error.code === "ai_configuration");
    });
  } finally { for (const key of ["AI_PROVIDER", "OPENROUTER_API_KEY", "NODE_ENV"]) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});
