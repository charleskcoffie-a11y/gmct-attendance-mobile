-- STEP 2: run only after members have been told the new starter password.
-- Requires sql/2026-12-22_private_member_starter_password.sql and the
-- member_starter_password secret in Supabase Vault.
--
-- Changes only member logins that still open with the old published default.
-- Members who chose their own password are not touched. Emails, sessions and
-- profiles are not touched. Everyone moved is asked to choose their own
-- password when they next sign in.
--
-- It returns how many logins were moved.

WITH starter AS MATERIALIZED (
  SELECT gmct_private.starter_password_hash() AS hash
),
member_logins AS MATERIALIZED (
  SELECT u.id, u.encrypted_password
  FROM auth.users u
  WHERE u.encrypted_password LIKE '$2%'
    AND (
      EXISTS (SELECT 1 FROM public.members m WHERE m.id = u.id)
      OR EXISTS (SELECT 1 FROM public.members m WHERE LOWER(BTRIM(m.email)) = LOWER(BTRIM(u.email)))
    )
),
on_old_default AS MATERIALIZED (
  SELECT id, encrypted_password
  FROM member_logins
  WHERE encrypted_password = extensions.crypt('gmct2026', encrypted_password)
),
moved AS (
  UPDATE auth.users u
  SET encrypted_password = starter.hash,
      raw_user_meta_data = COALESCE(u.raw_user_meta_data, '{}'::jsonb) || '{"password_changed": false}'::jsonb,
      updated_at = NOW()
  FROM starter, on_old_default o
  WHERE u.id = o.id
    -- Skip anyone who changed their password while this was running.
    AND u.encrypted_password = o.encrypted_password
  RETURNING u.id
)
SELECT COUNT(*) AS members_moved FROM moved;
