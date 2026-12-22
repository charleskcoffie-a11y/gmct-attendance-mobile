-- Keep the shared first-time password out of the code.
--
-- The password lives only in Supabase Vault, in a secret named
-- member_starter_password. An owner types it there; it is never written in SQL,
-- in the app, or in GitHub.
--
-- Running this file does NOT change any existing member's password.
-- Moving members off the old default is a separate step:
-- sql/2026-12-22_move_members_to_private_starter_password.sql

BEGIN;

CREATE SCHEMA IF NOT EXISTS gmct_private;
REVOKE ALL ON SCHEMA gmct_private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION gmct_private.starter_password_hash()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  starter TEXT;
BEGIN
  SELECT decrypted_secret INTO starter
  FROM vault.decrypted_secrets
  WHERE name = 'member_starter_password';

  -- Never echo the value in an error message.
  IF starter IS NULL OR starter = '' THEN
    RAISE EXCEPTION 'The starter password has not been set in Supabase Vault yet';
  END IF;
  IF starter <> btrim(starter) THEN
    RAISE EXCEPTION 'The starter password in Supabase Vault starts or ends with a space';
  END IF;
  IF length(starter) < 8 THEN
    RAISE EXCEPTION 'The starter password in Supabase Vault is too short (use at least 8 characters)';
  END IF;
  -- gmct2026 is the retired default that was published in this repository.
  IF lower(starter) = 'gmct2026' THEN
    RAISE EXCEPTION 'The starter password in Supabase Vault is the old published one. Choose a new one';
  END IF;

  RETURN extensions.crypt(starter, extensions.gen_salt('bf', 10));
END;
$$;

REVOKE ALL ON FUNCTION gmct_private.starter_password_hash() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reset_member_password_to_default(
  p_member_id UUID,
  p_admin_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  configured_admin_code TEXT;
  starter_hash TEXT;
  v_member_name TEXT;
  v_member_email TEXT;
  v_member_class_number TEXT;
  v_member_number TEXT;
  v_auth_user_id UUID;
  v_auth_user_created BOOLEAN := false;
  has_app_settings_table BOOLEAN := false;
  has_attendance_admin_password_column BOOLEAN := false;
  has_admin_password_column BOOLEAN := false;
  has_admin_code_column BOOLEAN := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'app_settings'
  )
  INTO has_app_settings_table;

  IF has_app_settings_table THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'app_settings'
        AND column_name = 'attendance_admin_password'
    ) INTO has_attendance_admin_password_column;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'app_settings'
        AND column_name = 'admin_password'
    ) INTO has_admin_password_column;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'app_settings'
        AND column_name = 'admin_code'
    ) INTO has_admin_code_column;

    IF has_attendance_admin_password_column THEN
      EXECUTE
        'SELECT COALESCE(NULLIF(TRIM(attendance_admin_password), ''''), NULLIF(TRIM(admin_password), ''''))
         FROM public.app_settings WHERE id = ''app_settings'' LIMIT 1'
      INTO configured_admin_code;
    ELSIF has_admin_password_column THEN
      EXECUTE
        'SELECT COALESCE(NULLIF(TRIM(admin_password), ''''))
         FROM public.app_settings WHERE id = ''app_settings'' LIMIT 1'
      INTO configured_admin_code;
    ELSIF has_admin_code_column THEN
      EXECUTE
        'SELECT COALESCE(NULLIF(TRIM(admin_code), ''''))
         FROM public.app_settings WHERE id = ''app_settings'' LIMIT 1'
      INTO configured_admin_code;
    END IF;
  END IF;

  IF configured_admin_code IS NULL THEN
    RAISE EXCEPTION 'No admin password is set';
  END IF;

  IF COALESCE(LOWER(TRIM(p_admin_code)), '') <> LOWER(TRIM(configured_admin_code)) THEN
    RAISE EXCEPTION 'Invalid admin password';
  END IF;

  SELECT name, email, class_number, member_number
  INTO v_member_name, v_member_email, v_member_class_number, v_member_number
  FROM public.members
  WHERE id = p_member_id;

  IF v_member_name IS NULL THEN
    RAISE EXCEPTION 'Member not found';
  END IF;

  v_member_email := COALESCE(
    NULLIF(LOWER(BTRIM(v_member_email)), ''),
    public.member_login_email(v_member_class_number, v_member_number)
  );

  IF v_member_email IS NULL THEN
    RAISE EXCEPTION 'Member is missing both member number and class number, so auth email cannot be generated';
  END IF;

  -- Raises a clear error if the starter password has not been set yet.
  starter_hash := gmct_private.starter_password_hash();

  -- Login resolves the account by this email. Prefer the linked member UUID,
  -- then fall back to the email account used by older sign-up flows.
  SELECT id
  INTO v_auth_user_id
  FROM auth.users
  WHERE id = p_member_id
     OR LOWER(BTRIM(email)) = v_member_email
  ORDER BY (id = p_member_id) DESC
  LIMIT 1;

  IF v_auth_user_id IS NULL THEN
    v_auth_user_id := p_member_id;
    v_auth_user_created := true;

    INSERT INTO auth.users (
      id,
      instance_id,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      aud,
      role,
      -- Supabase sign-in fails when these are NULL.
      confirmation_token,
      recovery_token,
      email_change,
      email_change_token_new
    )
    VALUES (
      v_auth_user_id,
      '00000000-0000-0000-0000-000000000000',
      v_member_email,
      starter_hash,
      NOW(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
      jsonb_build_object('password_changed', false),
      NOW(),
      NOW(),
      'authenticated',
      'authenticated',
      '', '', '', ''
    );
  ELSE
    UPDATE auth.users
    SET
      email = v_member_email,
      aud = 'authenticated',
      role = 'authenticated',
      encrypted_password = starter_hash,
      raw_app_meta_data = COALESCE(raw_app_meta_data, '{"provider":"email","providers":["email"]}'::jsonb),
      raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('password_changed', false),
      email_confirmed_at = NOW(),
      updated_at = NOW()
    WHERE id = v_auth_user_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'member_id', p_member_id,
    'member_name', v_member_name,
    'email', v_member_email,
    'auth_user_id', v_auth_user_id,
    'auth_user_created', v_auth_user_created
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reset_member_password_to_default(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_member_password_to_default(UUID, TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.reset_member_password_to_default(UUID, TEXT) TO authenticated;

-- This bulk tool still carries the old default, depends on a helper that does
-- not exist in the live database, and is already closed to the app.
DROP FUNCTION IF EXISTS public.repair_member_auth_accounts(TEXT);

-- An early script created logins with the old default whenever a member was
-- added. It is not in the live database; remove it anywhere it still exists.
-- Reset Password is the one way to create a member login.
DROP TRIGGER IF EXISTS create_auth_user_on_member_insert ON public.members;
DROP FUNCTION IF EXISTS public.create_member_auth_user();

COMMIT;
