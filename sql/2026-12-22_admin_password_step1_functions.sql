-- Admin password lockdown, STEP 1 of 2 (safe to run any time; changes nothing for current apps)
-- Adds server-side functions so the apps no longer need to read the admin password.
-- Run this in the GMCT Supabase SQL editor BEFORE merging the app code changes.

BEGIN;

-- 1) Settings without secrets. Replaces client-side `select('*')` on app_settings.
CREATE OR REPLACE FUNCTION public.get_app_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT to_jsonb(s) - 'admin_password' - 'attendance_admin_password' - 'admin_code'
  FROM public.app_settings s
  WHERE s.id = 'app_settings';
$$;

-- 2) Check an admin password on the server. No built-in fallback password:
--    if none is configured, every attempt fails.
CREATE OR REPLACE FUNCTION public.verify_attendance_admin_password(p_password text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row  jsonb;
  v_code text;
BEGIN
  -- Read through jsonb so this works whether or not the optional
  -- attendance_admin_password column exists (the live table only has admin_password).
  SELECT to_jsonb(s) INTO v_row FROM public.app_settings s WHERE s.id = 'app_settings';
  v_code := COALESCE(NULLIF(BTRIM(v_row ->> 'attendance_admin_password'), ''),
                     NULLIF(BTRIM(v_row ->> 'admin_password'), ''));

  IF v_code IS NULL OR p_password IS NULL THEN
    RETURN false;
  END IF;

  RETURN lower(BTRIM(p_password)) = lower(v_code);
END;
$$;

-- 3) Change the admin password; requires the current one.
CREATE OR REPLACE FUNCTION public.change_attendance_admin_password(p_current text, p_new text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.verify_attendance_admin_password(p_current) THEN
    RAISE EXCEPTION 'Current admin password is incorrect';
  END IF;
  IF p_new IS NULL OR length(BTRIM(p_new)) < 6 THEN
    RAISE EXCEPTION 'New password must be at least 6 characters';
  END IF;

  -- Update whichever admin password column the table has.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'app_settings'
               AND column_name = 'attendance_admin_password') THEN
    UPDATE public.app_settings SET attendance_admin_password = BTRIM(p_new) WHERE id = 'app_settings';
  ELSE
    UPDATE public.app_settings SET admin_password = BTRIM(p_new) WHERE id = 'app_settings';
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.get_app_settings() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verify_attendance_admin_password(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.change_attendance_admin_password(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_settings() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_attendance_admin_password(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_attendance_admin_password(text, text) TO anon, authenticated;

COMMIT;

-- Checks (both should return the values shown):
--   select public.get_app_settings() ? 'admin_password' as leaked;                          -- false
--   select public.verify_attendance_admin_password(
--            (select admin_password from public.app_settings where id = 'app_settings')) as ok; -- true
