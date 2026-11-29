-- Return the saved workouts in the same database call, with their final IDs.
CREATE OR REPLACE FUNCTION public.forma_save_program_details(owner_id text, program_data jsonb, program_source text)
RETURNS TABLE (id text, created_at timestamp without time zone, workouts jsonb)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  saved_id text;
BEGIN
  SELECT saved.program_id INTO STRICT saved_id
  FROM public.forma_save_program(owner_id, program_data, program_source) AS saved;

  RETURN QUERY
  SELECT p.id, p."createdAt",
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', w.id, 'title', w.title, 'day', w."dayOfWeek", 'focus', w.focus,
        'exercises', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', e.id, 'planExerciseId', pe.id, 'name', e.name, 'equipment', e.equipment,
            'muscleGroup', COALESCE(NULLIF(pe."muscleGroup", ''), e."muscleGroup"),
            'sets', pe."targetSets", 'reps', pe."targetReps",
            'restSeconds', pe."restSeconds", 'metric', pe.metric, 'notes', pe.notes
          ) ORDER BY pe."order")
          FROM public."PlanExercise" AS pe
          JOIN public."Exercise" AS e ON e.id = pe."exerciseId"
          WHERE pe."planWorkoutId" = w.id
        ), '[]'::jsonb)
      ) ORDER BY w."dayOfWeek")
      FROM public."PlanWorkout" AS w WHERE w."programId" = p.id
    ), '[]'::jsonb)
  FROM public."Program" AS p WHERE p.id = saved_id AND p."userId" = owner_id;
END
$function$;

REVOKE ALL ON FUNCTION public.forma_save_program_details(text, jsonb, text) FROM PUBLIC;
DO $permissions$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.forma_save_program_details(text, jsonb, text) FROM %I', client_role);
  END LOOP;
END
$permissions$;
