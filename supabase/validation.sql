-- Orbit Retail — Comprehensive Database Validation & Functional RLS Test Suite
-- Run AFTER schema.sql, admin_bootstrap.sql, and seed.sql in Supabase Dashboard -> SQL Editor.
-- Part 1 (Queries 1–12): Strictly read-only metadata, privilege, and data-integrity checks.
-- Part 2 (Commented block): Functional RLS & RPC security test scenarios (runs inside
--   a transaction ending with ROLLBACK so zero test records persist).

-- =============================================================================
-- PART 1: READ-ONLY METADATA, SECURITY & INTEGRITY VALIDATION
-- =============================================================================

-- 1. Table existence & RLS enabled (expect 7 rows, all rls_enabled = true)
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  (
    select count(*)
    from information_schema.columns ic
    where ic.table_schema = 'public' and ic.table_name = c.relname
  ) as column_count
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in (
    'profiles', 'agents', 'orders', 'refunds',
    'tickets', 'ticket_messages', 'ticket_activity'
  )
order by c.relname;

-- 2. Column definitions & data types (verify orders.user_id is uuid, tickets.id is text, etc.)
select
  table_name,
  ordinal_position,
  column_name,
  data_type,
  udt_name,
  is_nullable,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'profiles', 'agents', 'orders', 'refunds',
    'tickets', 'ticket_messages', 'ticket_activity'
  )
order by table_name, ordinal_position;

-- 3. Primary keys, foreign keys, unique constraints, and check constraints
select
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  pg_catalog.pg_get_constraintdef(c.oid) as definition
from information_schema.table_constraints tc
join pg_catalog.pg_constraint c
  on c.conname = tc.constraint_name
 and c.connamespace = 'public'::regnamespace
where tc.table_schema = 'public'
  and tc.table_name in (
    'profiles', 'agents', 'orders', 'refunds',
    'tickets', 'ticket_messages', 'ticket_activity'
  )
order by tc.table_name, tc.constraint_type, tc.constraint_name;

-- 4. Indexes (verify idx_orders_user_id, idx_tickets_user_id, idx_tickets_order_ref_id, etc.)
select
  tablename as table_name,
  indexname as index_name,
  indexdef as definition
from pg_catalog.pg_indexes
where schemaname = 'public'
  and tablename in (
    'profiles', 'agents', 'orders', 'refunds',
    'tickets', 'ticket_messages', 'ticket_activity'
  )
order by tablename, indexname;

-- 5. Triggers (verify on_auth_user_created and trg_prevent_profile_role_change)
select
  event_object_schema as schema_name,
  event_object_table as table_name,
  trigger_name,
  event_manipulation as event,
  action_timing as timing,
  action_statement
from information_schema.triggers
where (event_object_schema = 'auth' and trigger_name = 'on_auth_user_created')
   or (event_object_schema = 'public' and event_object_table = 'profiles')
order by event_object_schema, event_object_table, trigger_name;

-- 6. RLS policies (verify orders & refunds do NOT use USING (true))
select
  tablename as table_name,
  policyname as policy_name,
  cmd as command,
  roles,
  qual as using_expr,
  with_check as with_check_expr
from pg_catalog.pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 7. Functions: security mode, search_path config, signatures, and execute privileges
select
  p.proname as function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
  case when p.prosecdef then 'SECURITY DEFINER' else 'SECURITY INVOKER' end as security_mode,
  p.proconfig as function_settings,
  exists (
    select 1
    from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    where a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ) as public_can_execute,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_can_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'generate_ticket_id',
    'handle_new_user',
    'prevent_profile_role_change',
    'is_admin',
    'build_ticket_json',
    'build_order_snapshot_json',
    'create_ticket',
    'add_customer_reply',
    'admin_claim_ticket',
    'admin_reply_ticket',
    'admin_resolve_ticket'
  )
order by p.proname;

-- 8. Table- and column-level privileges for anon & authenticated
select
  table_name,
  grantee,
  string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated')
  and table_name in (
    'profiles', 'agents', 'orders', 'refunds',
    'tickets', 'ticket_messages', 'ticket_activity'
  )
group by table_name, grantee
order by table_name, grantee;

select
  table_name,
  column_name,
  grantee,
  privilege_type
from information_schema.role_column_grants
where table_schema = 'public'
  and table_name = 'profiles'
  and grantee in ('anon', 'authenticated')
  and privilege_type = 'UPDATE'
order by grantee, column_name;

-- 9. Ticket ID sequence configuration & non-mutating scalability format check
select
  sequencename,
  data_type,
  start_value,
  increment_by,
  max_value,
  cycle
from pg_catalog.pg_sequences
where schemaname = 'public'
  and sequencename = 'ticket_id_seq';

select
  sample_val,
  'ORB-' || pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY') || '-' ||
    case when pg_catalog.char_length(sample_val::text) < 5
         then pg_catalog.lpad(sample_val::text, 5, '0')
         else sample_val::text
    end as formatted_id,
  (
    'ORB-' || pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY') || '-' ||
    case when pg_catalog.char_length(sample_val::text) < 5
         then pg_catalog.lpad(sample_val::text, 5, '0')
         else sample_val::text
    end
  ) ~ '^ORB-[0-9]{4}-[0-9]{5,}$' as matches_constraint
from (values (1::bigint), (99999::bigint), (100000::bigint), (1000000::bigint), (12345678::bigint)) as t(sample_val);

-- 10. Realtime publication membership
select
  pubname,
  schemaname,
  tablename
from pg_catalog.pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
order by tablename;

-- 11. Data integrity & anomaly report
select 'agents_count' as check_name, count(*) as value, '11 expected' as expected
from public.agents
union all
select 'orders_count', count(*), '30 expected'
from public.orders
union all
select 'refunds_count', count(*), '10 expected'
from public.refunds
union all
select 'tickets_count', count(*), '0 expected initially'
from public.tickets
union all
select 'admin_profiles_count', count(*), '1 expected after admin_bootstrap.sql'
from public.profiles
where role = 'admin'
union all
select 'missing_customer_profiles', count(*), '0 expected'
from auth.users u
left join public.profiles p on p.id = u.id
where u.email is not null and pg_catalog.btrim(u.email) <> '' and p.id is null
union all
select 'unassigned_sample_orders', count(*), '0 after test assignment (30 before assignment; hidden from customers)'
from public.orders
where user_id is null
union all
select 'orphan_refunds', count(*), '0 expected'
from public.refunds r
left join public.orders o on o.order_id = r.order_id
where o.order_id is null
union all
select 'duplicate_ticket_ids', count(*), '0 expected'
from (
  select id from public.tickets group by id having count(*) > 1
) dup_ids
union all
select 'duplicate_user_submission_ids', count(*), '0 expected'
from (
  select user_id, submission_id from public.tickets group by user_id, submission_id having count(*) > 1
) dup_subs
union all
select 'invalid_ticket_order_ownership', count(*), '0 expected'
from public.tickets t
join public.orders o on o.order_id = t.order_ref_id
join public.profiles p on p.id = t.user_id
where t.order_ref_id is not null
  and p.role <> 'admin'
  and o.user_id is distinct from t.user_id
union all
select 'orders_with_invalid_profile_owner', count(*), '0 expected'
from public.orders o
left join public.profiles p on p.id = o.user_id
where o.user_id is not null and p.id is null;

-- 12. Flag any overly permissive USING (true) policy in public schema (expect 0 rows)
select tablename, policyname, cmd, qual
from pg_catalog.pg_policies
where schemaname = 'public'
  and pg_catalog.btrim(coalesce(qual, '')) in ('true', '(true)');

-- =============================================================================
-- PART 2: FUNCTIONAL SECURITY TEST SCENARIOS (RLS & RPC ENFORCEMENT)
-- Metadata inspection alone does NOT prove RLS works at runtime.
-- Run this template AFTER:
--   1. Promoting 1 verified account to admin via admin_bootstrap.sql
--   2. Creating 2 real customer accounts (role = 'customer')
--   3. Assigning ORD-10001..ORD-10015 to Customer 1 and ORD-10016..ORD-10030 to Customer 2
--   4. Replacing the 3 UUID placeholders below.
-- Everything executes inside a transaction ending in ROLLBACK (no data persists).
-- =============================================================================
/*
begin;

do $$
declare
  v_admin_id uuid := '<ADMIN_UUID>'::uuid;
  v_cust1_id uuid := '<CUSTOMER_1_UUID>'::uuid;
  v_cust2_id uuid := '<CUSTOMER_2_UUID>'::uuid;
  v_cust1_email text;
  v_cust2_email text;
  v_count bigint;
  v_res jsonb;
  v_ticket_id text;
  v_ticket_ver integer;
  v_blocked boolean;
begin
  select email into v_cust1_email from public.profiles where id = v_cust1_id and role = 'customer';
  select email into v_cust2_email from public.profiles where id = v_cust2_id and role = 'customer';
  assert v_cust1_email is not null, 'Customer 1 UUID must belong to a customer profile';
  assert v_cust2_email is not null, 'Customer 2 UUID must belong to a customer profile';
  assert exists (select 1 from public.profiles where id = v_admin_id and role = 'admin'),
    'Admin UUID must belong to an admin profile';

  -- --- Test A: Customer 1 sees only their own orders & refunds ---
  perform pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', v_cust1_id::text, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_count from public.orders where user_id is distinct from v_cust1_id;
  assert v_count = 0, 'FAIL: Customer 1 saw orders belonging to another user or unassigned';

  select count(*) into v_count from public.orders where order_id = 'ORD-10016';
  assert v_count = 0, 'FAIL: Customer 1 saw Customer 2 order ORD-10016';

  select count(*) into v_count
  from public.refunds r
  join public.orders o on o.order_id = r.order_id
  where o.user_id is distinct from v_cust1_id;
  assert v_count = 0, 'FAIL: Customer 1 saw refunds belonging to another user';

  -- --- Test B: Customer 1 cannot create a ticket referencing Customer 2's order ---
  select public.create_ticket(
    'rls-test-cross-order-001', 'Customer One', v_cust1_email,
    'Order Issues', 'ORD-10016', 'Unauthorized order test',
    'Attempting to reference another customer order ID.', false
  ) into v_res;
  assert (v_res ->> 'ok')::boolean = false and (v_res ->> 'error_code') = 'INVALID_ORDER_ID',
    'FAIL: Customer 1 was allowed to reference Customer 2 order';
  assert (v_res ->> 'message') not ilike '%another%' and (v_res ->> 'message') not ilike '%other customer%',
    'FAIL: Error message disclosed existence of another customer order';

  -- --- Test C: Customer 1 creates a valid ticket on their own order + idempotent retry ---
  select public.create_ticket(
    'rls-test-idem-001', 'Customer One', v_cust1_email,
    'Delivery Issues', 'ORD-10002', 'Delayed delivery test',
    'My order ORD-10002 appears delayed in transit.', false
  ) into v_res;
  assert (v_res ->> 'ok')::boolean = true and (v_res ->> 'duplicate')::boolean = false,
    'FAIL: Customer 1 could not create a valid ticket';
  v_ticket_id := v_res -> 'ticket' ->> 'id';
  v_ticket_ver := (v_res -> 'ticket' ->> 'version')::integer;

  select public.create_ticket(
    'rls-test-idem-001', 'Customer One', v_cust1_email,
    'Delivery Issues', 'ORD-10002', 'Delayed delivery test',
    'My order ORD-10002 appears delayed in transit.', false
  ) into v_res;
  assert (v_res ->> 'ok')::boolean = true
     and (v_res ->> 'duplicate')::boolean = true
     and (v_res -> 'ticket' ->> 'id') = v_ticket_id,
    'FAIL: Idempotent retry did not return the original ticket';

  -- --- Test D: Customer 1 cannot self-escalate role ---
  v_blocked := false;
  begin
    update public.profiles set role = 'admin' where id = v_cust1_id;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL: Customer 1 was able to update profiles.role';

  -- --- Test E: Customer 1 cannot execute admin RPCs ---
  v_blocked := false;
  begin
    perform public.admin_claim_ticket(v_ticket_id, v_ticket_ver);
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL: Customer 1 was able to call admin_claim_ticket';

  -- --- Test F: NULL or stale expected_version rejected cleanly ---
  select public.add_customer_reply(v_ticket_id, 'Null version check', null) into v_res;
  assert (v_res ->> 'ok')::boolean = false and (v_res ->> 'error_code') = 'VALIDATION_ERROR',
    'FAIL: NULL expected_version was not rejected';

  select public.add_customer_reply(v_ticket_id, 'Stale version check', v_ticket_ver + 99) into v_res;
  assert (v_res ->> 'ok')::boolean = false and (v_res ->> 'error_code') = 'VERSION_CONFLICT',
    'FAIL: Stale expected_version did not trigger VERSION_CONFLICT';

  -- --- Test G: Customer 2 isolation (cannot see Customer 1 ticket, orders, or reply) ---
  reset role;
  perform pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', v_cust2_id::text, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_count from public.tickets where id = v_ticket_id;
  assert v_count = 0, 'FAIL: Customer 2 saw Customer 1 ticket';

  select count(*) into v_count from public.orders where order_id = 'ORD-10002';
  assert v_count = 0, 'FAIL: Customer 2 saw Customer 1 order ORD-10002';

  -- Same submission_id string used by Customer 2 stays isolated (creates Customer 2's own ticket)
  select public.create_ticket(
    'rls-test-idem-001', 'Customer Two', v_cust2_email,
    'Login Issues', '', 'Cannot reset password',
    'Reset link did not arrive in my inbox.', false
  ) into v_res;
  assert (v_res ->> 'ok')::boolean = true
     and (v_res ->> 'duplicate')::boolean = false
     and (v_res -> 'ticket' ->> 'id') <> v_ticket_id,
    'FAIL: Idempotency was not scoped per authenticated customer';

  v_blocked := false;
  begin
    perform public.add_customer_reply(v_ticket_id, 'Unauthorized reply', v_ticket_ver);
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL: Customer 2 was able to reply to Customer 1 ticket';

  -- --- Test H: Admin can view all orders/refunds/tickets and claim, reply, resolve ---
  reset role;
  perform pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);
  set local role authenticated;

  select count(*) into v_count from public.orders;
  assert v_count = 30, 'FAIL: Admin did not see all 30 orders';

  select count(*) into v_count from public.tickets where id = v_ticket_id;
  assert v_count = 1, 'FAIL: Admin could not see Customer 1 ticket';

  select public.admin_claim_ticket(v_ticket_id, v_ticket_ver) into v_res;
  assert (v_res ->> 'ok')::boolean = true, 'FAIL: Admin could not claim ticket';
  v_ticket_ver := (v_res -> 'ticket' ->> 'version')::integer;

  select public.admin_reply_ticket(v_ticket_id, 'Checking with courier now.', v_ticket_ver) into v_res;
  assert (v_res ->> 'ok')::boolean = true, 'FAIL: Admin could not reply to ticket';
  v_ticket_ver := (v_res -> 'ticket' ->> 'version')::integer;

  select public.admin_resolve_ticket(v_ticket_id, 'Package delivered and confirmed.', v_ticket_ver) into v_res;
  assert (v_res ->> 'ok')::boolean = true and (v_res -> 'ticket' ->> 'status') = 'Resolved',
    'FAIL: Admin could not resolve ticket';

  -- --- Test I: Anonymous role is denied table access ---
  reset role;
  perform pg_catalog.set_config('request.jwt.claims',
    pg_catalog.json_build_object('role', 'anon')::text, true);
  set local role anon;

  v_blocked := false;
  begin
    perform count(*) from public.tickets;
  exception when sqlstate '42501' then
    v_blocked := true;
  end;
  assert v_blocked, 'FAIL: anon role was able to query public.tickets';

  reset role;
  raise notice 'ALL FUNCTIONAL RLS & RPC SECURITY TESTS PASSED (rolling back).';
end $$;

rollback;
*/
