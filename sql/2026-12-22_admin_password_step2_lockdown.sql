-- Admin password lockdown, STEP 2 of 2
-- Run ONLY AFTER both of these are live:
--   * gmct-attendance-mobile with get_app_settings / verify_attendance_admin_password
--   * gmct-management-system with get_app_settings
-- Hides the admin password columns from the apps' public keys. Every other
-- column stays readable/writable exactly as before. Server functions
-- (SECURITY DEFINER) and edge functions (service role) are not affected.
--
-- NOTE: columns added to app_settings later must be granted explicitly, e.g.
--   GRANT SELECT (new_col), INSERT (new_col), UPDATE (new_col) ON public.app_settings TO anon, authenticated;

BEGIN;

REVOKE SELECT, INSERT, UPDATE ON public.app_settings FROM anon, authenticated;

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO v_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'app_settings'
    AND column_name NOT IN ('admin_password', 'attendance_admin_password', 'admin_code');

  EXECUTE format('GRANT SELECT (%s), INSERT (%s), UPDATE (%s) ON public.app_settings TO anon, authenticated',
                 v_cols, v_cols, v_cols);
END;
$$;

COMMIT;

-- Check (should fail with "permission denied" when run as anon):
--   set role anon; select attendance_admin_password from public.app_settings; reset role;

-- UNDO (restores previous behaviour):
--   GRANT SELECT, INSERT, UPDATE ON public.app_settings TO anon, authenticated;
