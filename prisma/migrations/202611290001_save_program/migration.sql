-- Save the entire program in one database call while retaining the owner lock.
CREATE OR REPLACE FUNCTION public.forma_save_program(owner_id text, program_data jsonb, program_source text)
RETURNS TABLE (program_id text)
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
WITH owner_lock AS MATERIALIZED (
  SELECT pg_advisory_xact_lock(hashtext(owner_id))
), created AS (
  INSERT INTO public."Program" (id, "userId", name)
  SELECT gen_random_uuid()::text, owner_id, program_data->>'title' FROM owner_lock
  RETURNING id
), days AS MATERIALIZED (
  SELECT gen_random_uuid()::text AS id, day, day_position
  FROM jsonb_array_elements(program_data -> 'days') WITH ORDINALITY AS entries(day, day_position)
), workouts AS (
  INSERT INTO public."PlanWorkout" (id, "programId", title, focus, "dayOfWeek")
  SELECT days.id, created.id, day->>'title', day->>'focus', (day->>'day')::integer
  FROM days CROSS JOIN created
  RETURNING id
), items AS MATERIALIZED (
  SELECT workouts.id AS workout_id, day_position, exercise_position, item,
         item->>'name' AS name, item->>'equipment' AS equipment
  FROM days JOIN workouts USING (id)
  CROSS JOIN LATERAL jsonb_array_elements(day->'exercises') WITH ORDINALITY AS entries(item, exercise_position)
), catalog AS (
  INSERT INTO public."Exercise" (id, name, equipment, "muscleGroup")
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
  INSERT INTO public."PlanExercise" (
    id, "planWorkoutId", "exerciseId", "order", "targetSets", "targetReps",
    "restSeconds", metric, notes, "muscleGroup"
  )
  SELECT gen_random_uuid()::text, items.workout_id, catalog.id, items.exercise_position,
         (item->>'sets')::integer, item->>'reps', (item->>'restSeconds')::integer,
         item->>'metric', item->>'notes', item->>'muscleGroup'
  FROM items JOIN catalog USING (name, equipment)
), version AS (
  INSERT INTO public."ProgramVersion" (id, "programId", version, source, data)
  SELECT gen_random_uuid()::text, id, 1, program_source, program_data FROM created
), activated AS (
  UPDATE public."User" SET "activeProgramId" = created.id FROM created
  WHERE "User".id = owner_id
  RETURNING "User"."activeProgramId"
)
SELECT created.id FROM created JOIN activated ON activated."activeProgramId" = created.id
$function$;

REVOKE ALL ON FUNCTION public.forma_save_program(text, jsonb, text) FROM PUBLIC;
DO $permissions$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.forma_save_program(text, jsonb, text) FROM %I', client_role);
  END LOOP;
END
$permissions$;
