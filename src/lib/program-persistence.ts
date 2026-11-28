import type { Prisma, Program } from "@prisma/client";
import type { GeneratedProgram } from "./ai";

export async function persistProgram(
  db: Pick<Prisma.TransactionClient, "$queryRaw">,
  userId: string,
  program: GeneratedProgram,
  source: string,
) {
  const programJson = JSON.stringify(program);
  // Keep the same per-user lock as the other workout writes. A single statement
  // also lets callers save a plan without a client-managed transaction.
  const [created] = await db.$queryRaw<Program[]>`
    WITH owner_lock AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtext(${userId}))
    ), created AS (
      INSERT INTO "Program" (id, "userId", name)
      SELECT gen_random_uuid()::text, ${userId}, ${program.title} FROM owner_lock
      RETURNING *
    ), days AS MATERIALIZED (
      SELECT gen_random_uuid()::text AS id, day, day_position
      FROM jsonb_array_elements(${programJson}::jsonb -> 'days') WITH ORDINALITY AS entries(day, day_position)
    ), workouts AS (
      INSERT INTO "PlanWorkout" (id, "programId", title, focus, "dayOfWeek")
      SELECT days.id, created.id, day->>'title', day->>'focus', (day->>'day')::integer
      FROM days CROSS JOIN created
      RETURNING id
    ), items AS MATERIALIZED (
      SELECT workouts.id AS workout_id, day_position, exercise_position, item,
             item->>'name' AS name, item->>'equipment' AS equipment
      FROM days JOIN workouts USING (id)
      CROSS JOIN LATERAL jsonb_array_elements(day->'exercises') WITH ORDINALITY AS entries(item, exercise_position)
    ), catalog AS (
      INSERT INTO "Exercise" (id, name, equipment, "muscleGroup")
      SELECT gen_random_uuid()::text, name, equipment, item->>'muscleGroup'
      FROM (
        SELECT DISTINCT ON (name, equipment) name, equipment, item
        FROM items
        ORDER BY name, equipment, day_position, exercise_position
      ) AS unique_exercises
      ORDER BY name, equipment
      ON CONFLICT (name, equipment) DO UPDATE SET name = EXCLUDED.name
      RETURNING id, name, equipment
    ), plan_exercises AS (
      INSERT INTO "PlanExercise" (
        id, "planWorkoutId", "exerciseId", "order", "targetSets", "targetReps",
        "restSeconds", metric, notes, "muscleGroup"
      )
      SELECT gen_random_uuid()::text, items.workout_id, catalog.id, items.exercise_position,
             (item->>'sets')::integer, item->>'reps', (item->>'restSeconds')::integer,
             item->>'metric', item->>'notes', item->>'muscleGroup'
      FROM items JOIN catalog USING (name, equipment)
    ), version AS (
      INSERT INTO "ProgramVersion" (id, "programId", version, source, data)
      SELECT gen_random_uuid()::text, id, 1, ${source}, ${programJson}::jsonb FROM created
    ), activated AS (
      UPDATE "User" SET "activeProgramId" = created.id FROM created
      WHERE "User".id = created."userId"
      RETURNING "User"."activeProgramId"
    )
    SELECT created.* FROM created JOIN activated ON activated."activeProgramId" = created.id
  `;
  return created;
}
