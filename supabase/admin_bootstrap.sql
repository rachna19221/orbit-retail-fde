-- Orbit Retail — Idempotent Admin Bootstrap Script (DBA / SQL Editor Only)
-- Purpose: Safely promote a single VERIFIED auth.users account to role = 'admin'.
-- Security:
--   - Must be executed by a trusted database role (Supabase SQL Editor / postgres / service_role).
--   - Never exposed as a client RPC.
--   - Never assigns admin based on email matching inside signup triggers or backfills.
--   - Never creates fake auth.users records or modifies passwords.
--
-- Instructions:
--   1. Have the intended administrator sign up normally in the app (or create their account in Auth).
--   2. Find their UUID in Supabase Dashboard -> Authentication -> Users.
--   3. Replace v_target_user_id below with that exact UUID.
--   4. Optionally set v_expected_email to double-check against typos/copy-paste mistakes.
--   5. Run this script in Supabase Dashboard -> SQL Editor.

do $$
declare
  v_target_user_id uuid := '00000000-0000-0000-0000-000000000000'::uuid; -- <-- REPLACE WITH REAL UUID
  v_expected_email text := ''; -- <-- OPTIONAL: e.g. 'admin@gmail.com' (leave '' to skip email check)
  v_actual_email text;
  v_email_confirmed_at timestamptz;
  v_meta_full_name text;
begin
  -- Refuse execution from untrusted API roles
  if current_user in ('authenticated', 'anon')
     or coalesce(pg_catalog.current_setting('role', true), '') in ('authenticated', 'anon') then
    raise exception 'Permission denied: admin_bootstrap.sql must be executed by a trusted database administrator.'
      using errcode = '42501';
  end if;

  -- Guard against running with the placeholder UUID
  if v_target_user_id is null
     or v_target_user_id = '00000000-0000-0000-0000-000000000000'::uuid then
    raise exception 'Replace v_target_user_id with the target user''s real UUID from Authentication -> Users before running.';
  end if;

  -- Verify user exists in auth.users
  select
    pg_catalog.lower(pg_catalog.btrim(u.email)),
    u.email_confirmed_at,
    nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), '')
    into v_actual_email, v_email_confirmed_at, v_meta_full_name
  from auth.users u
  where u.id = v_target_user_id;

  if not found then
    raise exception 'No auth.users record found for UUID %.', v_target_user_id;
  end if;

  if v_actual_email is null or v_actual_email = '' then
    raise exception 'Target account % does not have a valid email address.', v_target_user_id;
  end if;

  -- Require a verified email address before granting admin privileges
  if v_email_confirmed_at is null then
    raise exception 'Target account % (%) is not email-verified (email_confirmed_at is NULL). Verify the account before promoting to admin.',
      v_target_user_id, v_actual_email;
  end if;

  -- Optional email confirmation guard against accidental UUID copy-paste
  if pg_catalog.btrim(v_expected_email) <> ''
     and v_actual_email is distinct from pg_catalog.lower(pg_catalog.btrim(v_expected_email)) then
    raise exception 'Email mismatch for UUID %: expected "%", found "%". Aborting promotion.',
      v_target_user_id, pg_catalog.lower(pg_catalog.btrim(v_expected_email)), v_actual_email;
  end if;

  -- Insert or promote profile row (idempotent; preserves existing full_name if present)
  insert into public.profiles (id, email, full_name, role)
  values (
    v_target_user_id,
    v_actual_email,
    pg_catalog.left(coalesce(v_meta_full_name, 'Orbit Retail Admin'), 80),
    'admin'
  )
  on conflict (id) do update
    set email = excluded.email,
        role = 'admin';

  raise notice 'Promoted user % (%) to role = admin.', v_target_user_id, v_actual_email;
end $$;

-- Read-only verification: list current admin accounts
select id, email, full_name, role, created_at
from public.profiles
where role = 'admin'
order by created_at asc;

-- Optional rollback template (uncomment and set UUID only if revoking admin access):
-- update public.profiles
-- set role = 'customer'
-- where id = '00000000-0000-0000-0000-000000000000'::uuid;
