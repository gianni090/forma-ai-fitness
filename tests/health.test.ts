import test from "node:test";
import assert from "node:assert/strict";
import { adaptWorkout, decide, doseWeight, localPolicy, normal, permits, readHealth } from "../src/lib/health-policy";
import { barbellDanceReply } from "../src/lib/training-restrictions";
import { planWarmup } from "../src/lib/workout-warmup";

const legPress = { name: "Жим ногами в платформе", equipment: "Тренажёры", sets: 4, reps: "8–12", notes: "Старый вес 80 кг" };
const bench = { ...legPress, name: "Жим штанги лёжа", equipment: "Штанга" };
const day = { day: 1, durationMinutes: 90, title: "Всё тело", exercises: [legPress, bench] };
const suggest = { action: "select" as const, names: [legPress.name, bench.name, "Выдуманное движение"], lightNames: [bench.name], reply: "Ответ", reason: "Сокращён объём." };

test("legacy profiles and a bad model response cannot resume training after a fracture", () => {
  const { policy } = readHealth(null, { limitations: "Был перелом ноги четыре недели назад" });
  assert.equal(policy.mode, "clinical");
  assert.deepEqual(adaptWorkout(day, decide(policy, policy, suggest, "Уже месяц"), "UTC").exercises, []);
  assert.equal(localPolicy("", policy, "profile").mode, "clinical");
  assert.equal(localPolicy("Не могу дышать", normal, "chat").mode, "clinical");
  assert.equal(readHealth({ invalid: true }, {}).policy.mode, "review");
});
test("ordinary adaptation uses known movements, limits volume and survives subsequent turns", () => {
  const policy = decide(normal, localPolicy("Хочу полегче", normal, "chat"), { ...suggest, names: [bench.name, "Выдуманное движение"] }, "Хочу полегче");
  const workout = adaptWorkout(day, policy, "UTC");
  assert.deepEqual(policy.names, [bench.name]);
  assert.equal(workout.exercises.length, 1);
  assert.equal(workout.exercises[0].sets, 1);
  assert.equal(workout.exercises[0].reps, "8");
  assert.equal(permits(policy, { ...bench, equipment: "Гантели" }), false);
  assert.deepEqual(decide(policy, localPolicy("Ещё", policy, "chat"), suggest, "Ещё").names, [bench.name]);
  assert.equal(day.exercises[1].sets, 4);
});
test("only stated clinician doses unlock the prescribed movement and dated next step", () => {
  const injury = localPolicy("Перелом ноги", normal, "profile");
  const statement = "Врач разрешил только: Жим ногами в платформе; 2 кг; 1×6; с 2027-01-08 до 3 кг";
  const dose = localPolicy(statement, injury, "chat");
  assert.equal(permits(dose, legPress), true);
  assert.equal(permits(dose, bench), false);
  assert.equal(doseWeight(dose, "Europe/Moscow", new Date("2027-01-07T20:59:00Z")), 2);
  assert.equal(doseWeight(dose, "Europe/Moscow", new Date("2027-01-07T21:00:00Z")), 3);
  assert.equal(localPolicy("Нога снова болит", dose, "chat").mode, "clinical");
  assert.equal(localPolicy("Врач разрешил жим ногами в платформе, до 1 кг, 1 подход по 6 повторов", injury, "chat").dose?.kg, 1);
  assert.equal(localPolicy("Через месяц хочу жим ногами 20 кг", injury, "chat").mode, "clinical");
});

test("dental history repairs a legacy pause, but urgent dental trauma and a fracture still pause training", () => {
  const { limits: _old, ...legacyPause } = localPolicy("Перелом ноги", normal, "chat");
  assert.equal(_old?.length, 0);
  const question = "Можно ли танцевать со штангой 120 кг?";
  const archived = { policy: legacyPause, consent: true, pending: null,
    turns: [{ id: "1", source: "chat", text: question, reply: "Спросите врача", failed: false }] };
  const { policy } = readHealth(archived, { limitations: "Выпадение зуба" });
  assert.deepEqual(adaptWorkout(day, policy, "UTC").exercises, day.exercises);
  assert.match(barbellDanceReply(question)!, /Не танцуйте со штангой/);
  assert.doesNotMatch(barbellDanceReply(question)!, /врач|зуб/);
  assert.equal(readHealth(archived, { limitations: "Выпал зуб сегодня после удара" }).policy.mode, "clinical");
  assert.equal(readHealth(archived, { limitations: "Выпадение зуба, перелом ноги" }).policy.mode, "clinical");
  assert.match(localPolicy("Зуб только что выпал после удара", normal, "chat").note, /срочно/);
});

test("localized restrictions keep compatible movements and restrict the warmup", () => {
  const chest = { ...bench, name: "Жим от груди в тренажёре", equipment: "Тренажёры", muscleGroup: "Грудь" };
  const press = { ...legPress, muscleGroup: "Ноги" };
  const pull = { ...legPress, name: "Вертикальная тяга верхнего блока", muscleGroup: "Спина" };
  const overhead = { ...chest, name: "Жим над головой в тренажёре", muscleGroup: "Плечи" };
  const row = { ...pull, name: "Горизонтальная тяга блока" };
  const cardio = { ...legPress, name: "Кардио на эллипсе", muscleGroup: "Кардио" };
  const exercises = [chest, press, pull, overhead, row, cardio];
  const knee = localPolicy("Ушиб колена", normal, "profile");
  const resultKnee = adaptWorkout({ ...day, exercises }, knee, "UTC");
  assert.deepEqual(resultKnee.exercises.map(e => e.name), [chest.name, pull.name, overhead.name]);
  assert.deepEqual(planWarmup(resultKnee.exercises, "fat_loss", knee).map(step => step.title), ["Подготовка к первому движению"]);
  const report = "Растяжение большой круглой мышцы, исключить вертикальную тягу на месяц";
  const shoulder = localPolicy(report, normal, "profile", "UTC", new Date("2026-01-31T12:00:00Z"));
  const resultShoulder = adaptWorkout({ ...day, exercises }, shoulder, "UTC");
  assert.deepEqual(resultShoulder.exercises.map(e => e.name), [press.name]);
  assert.match(shoulder.note, /28\.02\.2026/);
  assert.equal(permits(decide(normal, shoulder, { ...suggest, action: "clinical" }, report, "profile"), pull), false);
  const question = "Зачем делать разминку?";
  assert.equal(decide(shoulder, localPolicy(question, shoulder, "chat"), { ...suggest, action: "clinical" }, question), shoulder);
});

test("a previously cleared profile restores workouts blocked by an old profile pause", () => {
  const policy = localPolicy("Перелом ноги", normal, "profile");
  const turn = (id: string, text: string, source: "chat" | "profile") =>
    ({ id, text, source, reply: "", failed: false });
  const turns = [
    turn("1", "Перелом ноги", "profile"),
    turn("2", "", "profile"),
    turn("3", "Зачем делать разминку?", "chat"),
  ];
  assert.equal(readHealth({ policy, turns, consent: true, pending: null }, { limitations: "" }).policy.mode, "normal");
  const chatReport = turn("4", "Я сломал ногу", "chat");
  assert.equal(readHealth({ policy, turns: [...turns, chatReport], consent: true, pending: null }, { limitations: "" }).policy.mode, "clinical");
});
