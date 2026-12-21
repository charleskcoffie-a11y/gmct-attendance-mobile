-- Let a signed-in member read their own contributions again.
--
-- On 2026-12-20 the management system added restrictive row-level security to
-- public.entries (sql/2026-12-20_ledger_cutover.sql in gmct-management-system).
-- GMCT ledger rows are now readable only by finance roles, so the member app's
-- direct `entries` query returns no rows and every member sees zero.
--
-- This function returns only the entries of a member profile that belongs to
-- the caller's own login. It does not loosen the ledger policies.
-- A login owns a member profile when one of these matches the caller:
--   * members.id = auth.uid()
--   * members.email = the login email
--   * {members.member_number}@gmct.member = the login email (legacy logins)
-- This is the same matching the app already uses to load the member profile.

BEGIN;

CREATE SCHEMA IF NOT EXISTS gmct_member_private;
REVOKE ALL ON SCHEMA gmct_member_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA gmct_member_private TO authenticated;

CREATE OR REPLACE FUNCTION gmct_member_private.own_contributions(p_member_id text)
RETURNS TABLE (
  id text,
  member_id text,
  date date,
  type text,
  amount numeric,
  note text,
  created_at text,
  last_updated text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid text := auth.uid()::text;
  v_email text := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to view contributions';
  END IF;

  IF p_member_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.members m
    WHERE m.id::text = p_member_id
      AND (
        m.id::text = v_uid
        OR (v_email <> '' AND LOWER(TRIM(m.email)) = v_email)
        OR (
          v_email <> ''
          AND NULLIF(TRIM(m.member_number::text), '') IS NOT NULL
          AND LOWER(TRIM(m.member_number::text)) || '@gmct.member' = v_email
        )
      )
  ) THEN
    RAISE EXCEPTION 'You can only view your own contributions';
  END IF;

  RETURN QUERY
  SELECT
    e.id::text,
    e.member_id::text,
    e.date::date,
    e.type::text,
    e.amount::numeric,
    e.note::text,
    e.created_at::text,
    e.last_updated::text
  FROM public.entries e
  WHERE e.member_id::text = p_member_id
    AND e.deleted IS NOT TRUE
  ORDER BY e.date DESC, e.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION gmct_member_private.own_contributions(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gmct_member_private.own_contributions(text) TO authenticated;

-- Thin public wrapper so the app can call it with supabase.rpc().
CREATE OR REPLACE FUNCTION public.gmct_member_own_contributions(p_member_id text)
RETURNS TABLE (
  id text,
  member_id text,
  date date,
  type text,
  amount numeric,
  note text,
  created_at text,
  last_updated text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT * FROM gmct_member_private.own_contributions(p_member_id)
$$;

REVOKE ALL ON FUNCTION public.gmct_member_own_contributions(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gmct_member_own_contributions(text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Check after running (signed in as a member in the app, or in SQL editor):
--   SELECT * FROM public.gmct_member_own_contributions('<member uuid>');
-- In the SQL editor there is no signed-in user, so expect
-- "You must be signed in to view contributions". That is correct.
