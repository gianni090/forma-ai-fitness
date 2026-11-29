CREATE OR REPLACE FUNCTION public.forma_change_program(owner_id text, target_id text, requested_action text, new_name text)
RETURNS TABLE (decision text, name text, archived_at text, active_program_id text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '5s'
AS $function$
DECLARE
  target public."Program"%ROWTYPE;
  selected_id text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(owner_id));
  SELECT p.* INTO target FROM public."Program" p WHERE p.id = target_id AND p."userId" = owner_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'missing'::text, NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;

  CASE requested_action
    WHEN 'archive' THEN
      UPDATE public."Program" p
      SET "archivedAt" = COALESCE(p."archivedAt", timezone('UTC', now()))
      WHERE p.id = target_id RETURNING p.* INTO target;
      UPDATE public."User" SET "activeProgramId" = NULL WHERE id = owner_id AND "activeProgramId" = target_id;
    WHEN 'restore' THEN
      UPDATE public."Program" p SET "archivedAt" = NULL WHERE p.id = target_id RETURNING p.* INTO target;
    WHEN 'activate' THEN
      IF target."archivedAt" IS NOT NULL THEN
        RETURN QUERY SELECT 'archived'::text, NULL::text, NULL::text, NULL::text;
        RETURN;
      END IF;
      UPDATE public."User" SET "activeProgramId" = target_id WHERE id = owner_id;
    WHEN 'rename' THEN
      UPDATE public."Program" p SET name = new_name WHERE p.id = target_id RETURNING p.* INTO target;
    ELSE
      RAISE EXCEPTION 'Unknown program action';
  END CASE;

  SELECT u."activeProgramId" INTO selected_id FROM public."User" u WHERE u.id = owner_id;
  RETURN QUERY SELECT 'ok'::text, target.name, (target."archivedAt" AT TIME ZONE 'UTC')::text, selected_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.forma_reserve_generation(
  owner_id text, request_key text, request_hash text, ai_provider text, ai_model text, daily_limit integer
)
RETURNS TABLE (decision text, run_id text, program_id text, output jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '5s'
AS $function$
DECLARE
  previous public."AiRun"%ROWTYPE;
  current_time_utc timestamp;
  recent_run_cutoff timestamp;
  quota record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(owner_id));
  current_time_utc := timezone('UTC', clock_timestamp());
  recent_run_cutoff := current_time_utc - interval '130 seconds';
  SELECT r.* INTO previous FROM public."AiRun" r WHERE r."requestKey" = request_key AND r."userId" = owner_id;
  IF FOUND THEN
    RETURN QUERY SELECT CASE
      WHEN previous.status <> 'running' THEN previous.status
      WHEN previous."createdAt" < recent_run_cutoff THEN 'expired'
      ELSE 'busy'
    END, previous.id, previous."programId", previous.output;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."AiRun" r WHERE r."userId" = owner_id
    AND r.status = 'running' AND r."createdAt" > recent_run_cutoff
  ) THEN
    RETURN QUERY SELECT 'busy'::text, NULL::text, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."RateLimit" l WHERE l."resetAt" > current_time_utc
    AND ((l.key = owner_id || ':ai:minute' AND l.count >= 5)
      OR (l.key = owner_id || ':ai:day' AND l.count >= daily_limit))
  ) THEN
    RETURN QUERY SELECT 'quota'::text, NULL::text, NULL::text, NULL::jsonb;
    RETURN;
  END IF;

  FOR quota IN SELECT * FROM (VALUES
    (owner_id || ':ai:minute', current_time_utc + interval '1 minute'),
    (owner_id || ':ai:day', date_trunc('day', current_time_utc) + interval '1 day')
  ) AS limits(key, expires_at)
  LOOP
    INSERT INTO public."RateLimit" AS l (key, count, "resetAt") VALUES (quota.key, 1, quota.expires_at)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN l."resetAt" > current_time_utc THEN l.count + 1 ELSE 1 END,
      "resetAt" = CASE WHEN l."resetAt" > current_time_utc THEN l."resetAt" ELSE EXCLUDED."resetAt" END;
  END LOOP;

  INSERT INTO public."AiRun" ("id", "userId", "requestKey", "inputHash", provider, model, status, "latencyMs", "createdAt")
  VALUES (gen_random_uuid()::text, owner_id, request_key, request_hash, ai_provider, ai_model, 'running', 0, current_time_utc)
  RETURNING * INTO previous;
  RETURN QUERY SELECT 'running'::text, previous.id, NULL::text, NULL::jsonb;
END;
$function$;

CREATE OR REPLACE FUNCTION public.forma_complete_generation(
  owner_id text, target_run_id text, program_data jsonb, program_source text, latency_ms integer
)
RETURNS TABLE (id text, created_at timestamp without time zone, workouts jsonb)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog SET lock_timeout = '5s'
AS $function$
DECLARE
  saved record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(owner_id));
  PERFORM 1 FROM public."AiRun" r WHERE r.id = target_run_id AND r."userId" = owner_id AND r.status = 'running' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT * INTO STRICT saved FROM public.forma_save_program_details(owner_id, program_data, program_source);
  UPDATE public."AiRun" r SET status = 'completed', output = program_data, "latencyMs" = latency_ms, "programId" = saved.id
  WHERE r.id = target_run_id;
  RETURN QUERY SELECT saved.id, saved.created_at, saved.workouts;
END;
$function$;

REVOKE ALL ON FUNCTION public.forma_change_program(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.forma_reserve_generation(text, text, text, text, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.forma_complete_generation(text, text, jsonb, text, integer) FROM PUBLIC;

DO $permissions$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.forma_change_program(text, text, text, text) FROM %I', client_role);
    EXECUTE format('REVOKE ALL ON FUNCTION public.forma_reserve_generation(text, text, text, text, text, integer) FROM %I', client_role);
    EXECUTE format('REVOKE ALL ON FUNCTION public.forma_complete_generation(text, text, jsonb, text, integer) FROM %I', client_role);
  END LOOP;
END;
$permissions$;
