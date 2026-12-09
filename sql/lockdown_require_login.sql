-- =========================================================================
-- Crown Coffee: database lockdown (require a real login for the public key)
--
-- BEFORE: every operational table had  "FOR ALL TO anon USING (true)",
--         so anyone who copied the public key from the website could read,
--         change or delete staff, payroll, attendance, members, etc.
--
-- AFTER:  the public (anon) key only works when the browser also sends a
--         valid login token in the "x-cc-token" header (lib/supabase.js
--         does this automatically after someone logs in).
--         Only menu_items stays readable by everyone (read-only).
--         Server API routes use the service_role key and are not affected.
--
-- RUN ORDER: deploy the new app code FIRST, then run this script in
-- Supabase → SQL Editor. To undo, run sql/enable_rls_security.sql again.
-- =========================================================================

-- 1. Helper: is the request carrying a valid, unexpired login token?
CREATE OR REPLACE FUNCTION public.cc_has_session()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.token = coalesce(
            nullif(current_setting('request.headers', true), '')::json ->> 'x-cc-token',
            '')
      AND s.expires_at > now()
      AND s.role <> 'checklist'
  );
$$;

REVOKE ALL ON FUNCTION public.cc_has_session() FROM public;
GRANT EXECUTE ON FUNCTION public.cc_has_session() TO anon, authenticated;

-- 2. Every table in the public schema
DO $$
DECLARE
  tbl text;
  pol record;
  -- Credentials: server only, never the public key
  strict_tables text[] := ARRAY[
    'admin_accounts', 'sessions', 'staff_accounts', 'costing_users', 'costing_sessions'
  ];
  -- Read-only for everyone (public menu pages)
  public_read_tables text[] := ARRAY[
    'menu_items'
  ];
BEGIN
  FOR tbl IN
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);

    -- Remove every existing policy that applies to anon / public / authenticated
    FOR pol IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl
        AND (roles && ARRAY['anon','public','authenticated']::name[])
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
    END LOOP;

    -- Server (service_role) keeps full access
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', 'service_role_manage_' || tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
      'service_role_manage_' || tbl, tbl);

    IF tbl = ANY(strict_tables) THEN
      RAISE NOTICE 'locked (server only): %', tbl;
      CONTINUE;
    END IF;

    -- Logged-in users (valid x-cc-token) may use the table
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO anon USING (public.cc_has_session()) WITH CHECK (public.cc_has_session());',
      'logged_in_' || tbl, tbl);

    IF tbl = ANY(public_read_tables) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO anon USING (true);',
        'public_read_' || tbl, tbl);
      RAISE NOTICE 'login required, public read-only: %', tbl;
    ELSE
      RAISE NOTICE 'login required: %', tbl;
    END IF;
  END LOOP;
END $$;

-- Speeds up the token check
CREATE INDEX IF NOT EXISTS idx_sessions_token ON public.sessions(token);

NOTIFY pgrst, 'reload schema';
NOTIFY pgrst, 'reload config';

-- 3. Check: this should list no policy with qual = 'true' for anon,
--    except the public_read_* menu tables.
-- SELECT tablename, policyname, roles, cmd, qual FROM pg_policies
-- WHERE schemaname = 'public' ORDER BY tablename;
