import type { Prisma, User } from "@prisma/client";
import { exerciseCatalog } from "./exercise-catalog";
import { ApiError } from "./errors";
import { fitnessProfileSchema, weekdays } from "./fitness-profile";
import { permits, type HealthPolicy } from "./health-policy";
import { primaryMuscle, type MuscleGroup } from "./muscle-groups";
import { schedulePreferences, type ScheduleEdit } from "./schedule-command";
import { defaultWorkSets, plannedRestSeconds } from "./workout-rest";
import { insertPlanExercises, programInclude, workoutDto } from "./workouts";
import type { GeneratedProgram } from "./ai";

type Edit = ScheduleEdit & { group?: MuscleGroup; count?: number };
const coreSetup = ["Скручивания лёжа", "Мёртвый жук", "Планка", "Птица-собака", "Боковая планка на предплечье", "Обратные скручивания лёжа"];
function coreOrder(name: string) {
  const index = coreSetup.indexOf(name);
  return index < 0 ? coreSetup.length : index;
}
const canEdit = new Set(["normal", "targeted", "selected", "noJumps"]);

export async function applyScheduleEdit(tx: Prisma.TransactionClient, user: User, policy: HealthPolicy, edit: Edit, text: string, expectedVersion?: number) {
  if (!canEdit.has(policy.mode)) throw new ApiError(409, policy.note || "Сначала уточните допустимую нагрузку в профиле.");
  const day = weekdays.find(value => value.id === edit.day);
  if (!day || edit.operation === "none") throw new ApiError(400, "На какой день недели внести изменения?");
  const program = user.activeProgramId ? await tx.program.findFirst({
    where: { id: user.activeProgramId, userId: user.id, archivedAt: null }, include: programInclude,
  }) : null;
  if (expectedVersion !== undefined && expectedVersion !== (program?.versions[0]?.version ?? 0))
    throw new ApiError(409, "План изменился, пока я готовил ответ. Повторите команду для текущего расписания.");
  const profile = fitnessProfileSchema.safeParse(user.fitnessProfile).data;
  const scheduled = new Set(program?.planWorkouts.flatMap(item => item.weekday === null ? [] : [item.weekday]));
  const availableDays = [...new Set([...(profile?.days ?? []), ...weekdays.map(item => item.id)])].filter(number => !scheduled.has(number));
  const entries = (program?.planWorkouts ?? []).map(workout => ({ workout, weekday: workout.weekday ?? availableDays.shift() ?? 0 }));
  const entry = entries.find(item => item.weekday === edit.day);
  const workout = entry?.workout;
  if (workout && await tx.workoutSession.findFirst({ where: { userId: user.id, planWorkoutId: workout.id, finishedAt: null, cancelledAt: null }, select: { id: true } }))
    throw new ApiError(409, "Этот день сейчас в процессе. Завершите тренировку перед его изменением.");

  const prefs = schedulePreferences(text);
  const destination = weekdays.find(value => value.id === edit.toDay);
  const remove = new Set(edit.removeNames);
  let additions: GeneratedProgram["days"][number]["exercises"] = [];
  let durationMinutes: number | undefined;
  const skipCardio = prefs.skipCardio || Boolean(workout?.skipCardio);
  let reply: string;
  if (edit.operation === "move") {
    if (!entry || !destination) throw new ApiError(400, "Укажите день запланированной тренировки и день, на который её перенести.");
    if (entries.some(item => item.weekday === destination.id)) throw new ApiError(409, `${destination.name} уже занят. На какой свободный день перенести тренировку?`);
    entry.weekday = destination.id;
    reply = `Перенёс «${entry.workout.title}» на день «${destination.name}». Расписание сохранено.`;
  } else {
    const existing = workout?.exercises ?? [];
    if (edit.operation === "update" && (!workout || !remove.size || ![...remove].every(name => existing.some(item => item.exercise.name === name))))
      throw new ApiError(400, "Укажите, какое из упражнений этого дня нужно заменить или убрать.");
    const retained = existing.filter(item => !remove.has(item.exercise.name));
    const used = new Set(retained.map(item => item.exercise.name));
    const available = exerciseCatalog.filter(item => item.muscleGroup !== "Разминка" && !used.has(item.name)
      && (!prefs.bodyWeight || item.equipment === "Без оборудования") && (!skipCardio || item.muscleGroup !== "Кардио") && permits(policy, item));
    let movements;
    if (edit.group) {
      const candidates = available.filter(item => primaryMuscle(item.muscleGroup) === edit.group);
      if (edit.group === "Кор") candidates.sort((a, b) => coreOrder(a.name) - coreOrder(b.name));
      const count = edit.count ?? defaultWorkSets;
      if (count < 1 || count > 12 || candidates.length < count) throw new ApiError(400, `По условиям подходят ${candidates.length} упражнений. Сколько добавить?`);
      movements = candidates.slice(0, count);
    } else {
      const requested = [...new Set(edit.names)];
      movements = requested.flatMap(name => available.filter(item => item.name === name).slice(0, 1));
      if (movements.length !== requested.length) throw new ApiError(400, "Некоторые упражнения уже в плане, отсутствуют в каталоге или не подходят под заданные ограничения.");
    }
    if ((!movements.length && !remove.size) || !retained.length && !movements.length) throw new ApiError(400, "Уточните, какие упражнения нужно добавить или оставить в тренировке.");
    if (retained.length + movements.length > 12) throw new ApiError(400, "В одном занятии помещается до 12 упражнений. Какие из текущих заменить?");
    additions = movements.map(item => ({ ...item, sets: item.muscleGroup === "Кардио" ? 1 : defaultWorkSets,
      reps: item.metric === "seconds" ? item.muscleGroup === "Кардио" ? "300" : "15–25" : "8–12",
      restSeconds: plannedRestSeconds(item, profile?.goal ?? "health"), notes: "Сохраняйте контролируемый темп и ориентируйтесь на технику упражнения.",
    }));
    const visible = [...retained.filter(item => !skipCardio || (item.muscleGroup || item.exercise.muscleGroup) !== "Кардио").map(item => ({ sets: item.targetSets, restSeconds: item.restSeconds })), ...additions];
    const warmup = skipCardio ? 8 : profile?.goal === "fat_loss" ? 28 : 18;
    const estimated = Math.ceil(visible.reduce((sum, item) => sum + item.sets * 35 + (item.sets - 1) * item.restSeconds, 0) / 60) + warmup;
    if (prefs.maxMinutes !== undefined && estimated > prefs.maxMinutes)
      throw new ApiError(400, `С разминкой и отдыхом получится около ${estimated} минут. Сократить число упражнений, чтобы уложиться в ${prefs.maxMinutes} минут?`);
    durationMinutes = Math.max(estimated, prefs.maxMinutes ? 0 : workout?.durationMinutes ?? 0);
    reply = `Расписание сохранено. ${day.name}: ${additions.length ? additions.map(item => item.name).join(", ") : "указанные упражнения убраны"}.`;
  }

  const programId = program?.id ?? (await tx.program.create({ data: { userId: user.id, name: "Недельный план из чата" } })).id;
  if (edit.operation !== "move") {
    const title = workout?.title ?? (edit.group === "Кор" ? "Пресс и кор" : edit.group ?? "Тренировка");
    const writableWorkout = workout
      ? await tx.planWorkout.update({ where: { id: workout.id }, data: { durationMinutes, skipCardio } })
      : await tx.planWorkout.create({ data: { programId, title, focus: title, dayOfWeek: 1, weekday: edit.day, durationMinutes, skipCardio } });
    if (remove.size && workout) {
      const removeIds = workout.exercises.filter(item => remove.has(item.exercise.name)).map(item => item.id);
      await tx.planExercise.deleteMany({ where: { planWorkoutId: workout.id, id: { in: removeIds } } });
    }
    await insertPlanExercises(tx, writableWorkout.id, additions, Math.max(0, ...(workout?.exercises.map(item => item.order) ?? [])));
    if (!entry) entries.push({ workout: { ...writableWorkout, exercises: [] }, weekday: edit.day });
  }
  entries.sort((a, b) => a.weekday - b.weekday);
  for (const [order, item] of entries.entries()) {
    await tx.planWorkout.update({ where: { id: item.workout.id }, data: { weekday: item.weekday, dayOfWeek: order + 1 } });
  }
  const saved = await tx.program.findUniqueOrThrow({ where: { id: programId }, include: programInclude });
  await tx.programVersion.create({ data: { programId, version: (program?.versions[0]?.version ?? 0) + 1, source: "health-chat",
    data: { title: saved.name, summary: "Программа обновлена из чата.", safetyNote: "Действующие ограничения здоровья применяются при открытии и запуске.", days: saved.planWorkouts.map(workoutDto) },
  } });
  const days = entries.map(item => item.weekday);
  await tx.user.update({ where: { id: user.id }, data: { activeProgramId: programId, weeklyGoal: days.length, ...(profile && { fitnessProfile: { ...profile, days } }) } });
  return reply;
}
