-- Orbit Retail — Supabase PostgreSQL Schema, RLS Policies, Triggers & Atomic RPCs
-- Phase: Hardened Multi-User Security & Data Isolation
-- Run this script in: Supabase Dashboard -> SQL Editor
-- Execution order:
--   1. supabase/schema.sql
--   2. supabase/admin_bootstrap.sql  (promote a verified user UUID to admin)
--   3. supabase/seed.sql             (seed 11 agents, 30 orders, 10 refunds; assign test owners optionally)
--   4. supabase/validation.sql       (read-only metadata, integrity, and RLS test scenarios)
--
-- Non-destructive: uses CREATE IF NOT EXISTS / ALTER ADD COLUMN IF NOT EXISTS;
-- does NOT execute DROP TABLE, TRUNCATE, or DELETE on customer data.
-- Compatible with future Gemini ticket classification tables (not added in this phase).

-- =============================================================================
-- 1. Extensions, Scalable Ticket ID Sequence & Generator
-- =============================================================================
create extension if not exists pgcrypto;

-- Bigint sequence supports >9 quintillion tickets without wraparound or collisions.
create sequence if not exists public.ticket_id_seq
  as bigint
  start with 1
  increment by 1
  no cycle;

-- Format: ORB-YYYY-NNNNN (minimum 5 digits, expands naturally past 99,999 with zero truncation).
-- Examples: 1 -> ORB-2026-00001, 99999 -> ORB-2026-99999, 1000000 -> ORB-2026-1000000.
create or replace function public.generate_ticket_id()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_seq_val bigint;
  v_seq_text text;
begin
  v_seq_val := pg_catalog.nextval('public.ticket_id_seq');
  v_seq_text := v_seq_val::text;

  if pg_catalog.char_length(v_seq_text) < 5 then
    v_seq_text := pg_catalog.lpad(v_seq_text, 5, '0');
  end if;

  return 'ORB-' || pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY') || '-' || v_seq_text;
end;
$$;

-- =============================================================================
-- 2. Tables
-- =============================================================================

-- User profiles linked 1:1 to auth.users.
-- Strictly two roles: 'customer' (default for all signups) and 'admin' (DBA bootstrap only).
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null check (pg_catalog.char_length(pg_catalog.btrim(full_name)) between 1 and 80),
  role text not null default 'customer' check (role in ('customer', 'admin')),
  created_at timestamptz not null default pg_catalog.now()
);

-- 11 reference agent records (retained per configuration; hidden from single-admin UI)
create table if not exists public.agents (
  id text primary key,
  name text not null,
  role_title text not null,
  specialty text not null,
  initials text not null
);

-- Orders catalog (customer-owned via user_id -> public.profiles.id).
-- Nullable user_id allows fictional seed rows to exist safely in a fail-closed state
-- until explicitly assigned to test customer profile UUIDs (unassigned rows are admin-only).
create table if not exists public.orders (
  order_id text primary key,
  user_id uuid null references public.profiles (id) on delete set null,
  order_date timestamptz not null,
  delivery_status text not null check (
    delivery_status in ('Processing', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled', 'Delayed')
  ),
  delivery_date timestamptz null,
  payment_status text not null check (
    payment_status in ('Paid', 'Pending', 'Refunded', 'Partially Refunded', 'Failed')
  ),
  payment_method text not null,
  total_amount numeric(10, 2) not null check (total_amount >= 0),
  currency text not null default 'USD',
  shipping_city text not null,
  tracking_number text null,
  items jsonb not null default '[]'::jsonb
);

-- Ensure non-destructive upgrade if public.orders already existed without user_id
alter table public.orders
  add column if not exists user_id uuid null references public.profiles (id) on delete set null;

-- Refunds linked 1:1 to orders (ownership inherited from public.orders.user_id)
create table if not exists public.refunds (
  id text primary key,
  order_id text not null unique references public.orders (order_id) on delete cascade,
  status text not null check (status in ('Not Initiated', 'Processing', 'Completed', 'Rejected')),
  amount numeric(10, 2) not null check (amount >= 0),
  method text not null,
  initiated_at timestamptz null,
  updated_at timestamptz not null,
  expected_by timestamptz null,
  reason text not null
);

-- Customer support tickets.
-- Idempotency is strictly scoped per authenticated customer: unique (user_id, submission_id).
create table if not exists public.tickets (
  id text primary key default public.generate_ticket_id(),
  submission_id text not null check (pg_catalog.char_length(pg_catalog.btrim(submission_id)) between 4 and 128),
  user_id uuid not null references auth.users (id) on delete cascade,
  customer_name text not null check (pg_catalog.char_length(pg_catalog.btrim(customer_name)) between 2 and 80),
  customer_email text not null check (pg_catalog.char_length(pg_catalog.btrim(customer_email)) between 5 and 120),
  category text not null check (
    category in (
      'Order Issues',
      'Delivery Issues',
      'Login Issues',
      'Payment Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  order_ref_id text null references public.orders (order_id) on delete restrict,
  order_id text not null,
  order_details jsonb null,
  refund_status text null check (
    refund_status is null or refund_status in ('Not Initiated', 'Processing', 'Completed', 'Rejected')
  ),
  subject text not null check (pg_catalog.char_length(pg_catalog.btrim(subject)) between 5 and 120),
  description text not null check (pg_catalog.char_length(pg_catalog.btrim(description)) between 10 and 2000),
  status text not null default 'Open' check (status in ('Open', 'In Progress', 'Resolved')),
  admin_owner_id uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  first_response_at timestamptz null,
  resolved_at timestamptz null,
  version integer not null default 1 check (version >= 1),
  constraint tickets_id_format_check check (id ~ '^ORB-[0-9]{4}-[0-9]{5,}$'),
  constraint tickets_user_submission_unique unique (user_id, submission_id),
  constraint tickets_order_category_check check (
    (category in ('Login Issues', 'Others'))
    or (order_ref_id is not null and order_id <> 'Not Applicable')
  )
);

-- Normalized conversation messages
create table if not exists public.ticket_messages (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id text not null references public.tickets (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  author_role text not null check (author_role in ('customer', 'admin', 'system')),
  author_name text not null,
  body text not null check (pg_catalog.char_length(pg_catalog.btrim(body)) between 1 and 2000),
  created_at timestamptz not null default pg_catalog.now()
);

-- Append-only ticket lifecycle audit history
create table if not exists public.ticket_activity (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id text not null references public.tickets (id) on delete cascade,
  type text not null check (type in ('created', 'claimed', 'customer_replied', 'admin_replied', 'resolved')),
  actor_name text not null,
  actor_role text not null check (actor_role in ('customer', 'admin', 'system')),
  summary text not null,
  from_status text null,
  to_status text null,
  created_at timestamptz not null default pg_catalog.now()
);

-- Performance & foreign-key indexes
create index if not exists idx_orders_user_id on public.orders (user_id) where user_id is not null;
create index if not exists idx_tickets_user_id on public.tickets (user_id, created_at desc);
create index if not exists idx_tickets_status on public.tickets (status, created_at desc);
create index if not exists idx_tickets_category on public.tickets (category);
create index if not exists idx_tickets_created_at on public.tickets (created_at desc);
create index if not exists idx_tickets_order_ref_id on public.tickets (order_ref_id) where order_ref_id is not null;
create index if not exists idx_tickets_admin_owner_id on public.tickets (admin_owner_id) where admin_owner_id is not null;
create index if not exists idx_ticket_messages_ticket_id on public.ticket_messages (ticket_id, created_at asc);
create index if not exists idx_ticket_activity_ticket_id on public.ticket_activity (ticket_id, created_at asc);

-- =============================================================================
-- 3. Role Enforcement, User Backfill & Internal Helpers
-- =============================================================================

-- Automatically create a profile row when a user signs up via Supabase Auth.
-- ALL newly registered users strictly receive 'customer'.
-- Admin promotion is ONLY performed out-of-band via supabase/admin_bootstrap.sql.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_normalized_email text;
  v_derived_name text;
begin
  v_normalized_email := pg_catalog.lower(pg_catalog.btrim(coalesce(new.email, '')));
  if v_normalized_email = '' then
    return new;
  end if;

  v_derived_name := coalesce(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(pg_catalog.split_part(v_normalized_email, '@', 1), ''),
    'Customer'
  );

  insert into public.profiles (id, email, full_name, role)
  values (new.id, v_normalized_email, pg_catalog.left(v_derived_name, 80), 'customer')
  on conflict (id) do update
    set email = excluded.email,
        role = public.profiles.role;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Idempotent backfill for users who signed up before schema installation.
-- Never elevates roles based on email; preserves any existing legitimate roles.
insert into public.profiles (id, email, full_name, role)
select
  u.id,
  pg_catalog.lower(pg_catalog.btrim(u.email)),
  pg_catalog.left(
    coalesce(
      nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), ''),
      nullif(pg_catalog.split_part(pg_catalog.lower(pg_catalog.btrim(u.email)), '@', 1), ''),
      'Customer'
    ),
    80
  ),
  'customer'
from auth.users u
where u.email is not null
  and pg_catalog.btrim(u.email) <> ''
on conflict (id) do update
  set email = excluded.email,
      role = public.profiles.role;

-- Prevent clients from escalating their own role or modifying id/email/created_at.
-- SECURITY INVOKER ensures current_user reflects the calling role ('authenticated' / 'anon').
create or replace function public.prevent_profile_role_change()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('authenticated', 'anon')
     or coalesce(pg_catalog.current_setting('role', true), '') in ('authenticated', 'anon') then
    if new.role is distinct from old.role
       or new.email is distinct from old.email
       or new.id is distinct from old.id
       or new.created_at is distinct from old.created_at then
      raise exception 'Permission denied: role, email, id, and created_at cannot be modified.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_profile_role_change on public.profiles;
create trigger trg_prevent_profile_role_change
  before update on public.profiles
  for each row execute function public.prevent_profile_role_change();

-- Trusted role check used inside RLS policies and privileged RPCs.
-- Explicitly verifies auth.uid() is non-null and checks public.profiles.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'admin'
    );
$$;

-- Internal helper: build a full ticket JSON object matching the frontend model.
-- Private (revoked from PUBLIC, anon, authenticated); only invoked by authorized RPCs.
create or replace function public.build_ticket_json(p_ticket_id text)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select pg_catalog.jsonb_build_object(
    'id', t.id,
    'submissionId', t.submission_id,
    'customerId', t.user_id::text,
    'customerName', t.customer_name,
    'customerEmail', t.customer_email,
    'category', t.category,
    'orderId', t.order_id,
    'orderDetails', t.order_details,
    'refundStatus', t.refund_status,
    'subject', t.subject,
    'description', t.description,
    'status', t.status,
    'assignedAgentId', null,
    'adminOwnerId', t.admin_owner_id::text,
    'createdAt', t.created_at,
    'updatedAt', t.updated_at,
    'firstResponseAt', t.first_response_at,
    'resolvedAt', t.resolved_at,
    'version', t.version,
    'messages', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', m.id::text,
          'authorRole', case when m.author_role = 'admin' then 'agent' else m.author_role end,
          'authorId', m.author_id::text,
          'authorName', m.author_name,
          'body', m.body,
          'createdAt', m.created_at
        )
        order by m.created_at asc
      )
      from public.ticket_messages m
      where m.ticket_id = t.id
    ), '[]'::jsonb),
    'activityHistory', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', a.id::text,
          'type', case
            when a.type in ('customer_replied', 'admin_replied') then 'replied'
            else a.type
          end,
          'actorName', a.actor_name,
          'actorRole', case when a.actor_role = 'admin' then 'agent' else a.actor_role end,
          'summary', a.summary,
          'fromStatus', a.from_status,
          'toStatus', a.to_status,
          'timestamp', a.created_at
        )
        order by a.created_at asc
      )
      from public.ticket_activity a
      where a.ticket_id = t.id
    ), '[]'::jsonb)
  )
  from public.tickets t
  where t.id = p_ticket_id;
$$;

-- Internal helper: build authoritative order_details JSON snapshot while enforcing ownership.
-- Returns NULL if the requesting user does not own the order and is not an admin.
-- Private (revoked from PUBLIC, anon, authenticated).
create or replace function public.build_order_snapshot_json(
  p_order_id text,
  p_requesting_user_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select pg_catalog.jsonb_build_object(
    'orderId', o.order_id,
    'orderDate', o.order_date,
    'deliveryStatus', o.delivery_status,
    'deliveryDate', o.delivery_date,
    'paymentStatus', o.payment_status,
    'totalAmount', o.total_amount::float8,
    'currency', o.currency,
    'itemCount', coalesce((
      select pg_catalog.sum((item ->> 'quantity')::int)
      from pg_catalog.jsonb_array_elements(o.items) item
    ), 0),
    'itemsSummary', coalesce((
      select pg_catalog.string_agg(
        case
          when (item ->> 'quantity')::int > 1 then (item ->> 'name') || ' ×' || (item ->> 'quantity')
          else (item ->> 'name')
        end,
        ', '
      )
      from pg_catalog.jsonb_array_elements(o.items) item
    ), ''),
    'shippingCity', o.shipping_city,
    'trackingNumber', o.tracking_number,
    'refund', case
      when r.id is null then null
      else pg_catalog.jsonb_build_object(
        'id', r.id,
        'orderId', r.order_id,
        'status', r.status,
        'amount', r.amount::float8,
        'method', r.method,
        'initiatedAt', r.initiated_at,
        'updatedAt', r.updated_at,
        'expectedBy', r.expected_by,
        'reason', r.reason
      )
    end
  )
  from public.orders o
  left join public.refunds r on r.order_id = o.order_id
  where o.order_id = p_order_id
    and p_requesting_user_id is not null
    and (
      o.user_id = p_requesting_user_id
      or exists (
        select 1
        from public.profiles p
        where p.id = p_requesting_user_id
          and p.role = 'admin'
      )
    );
$$;

-- =============================================================================
-- 4. Row Level Security (RLS) & Table Privileges
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.agents enable row level security;
alter table public.orders enable row level security;
alter table public.refunds enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.ticket_activity enable row level security;

-- profiles policies
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_own_name" on public.profiles;
create policy "profiles_update_own_name" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- agents policies (admin read-only)
drop policy if exists "agents_admin_select" on public.agents;
create policy "agents_admin_select" on public.agents
  for select to authenticated
  using (public.is_admin());

-- orders policies (strict owner isolation; unassigned orders visible to admin only)
drop policy if exists "orders_authenticated_select" on public.orders;
drop policy if exists "orders_select_own_or_admin" on public.orders;
create policy "orders_select_own_or_admin" on public.orders
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- refunds policies (strict owner isolation inherited through parent order)
drop policy if exists "refunds_authenticated_select" on public.refunds;
drop policy if exists "refunds_select_own_or_admin" on public.refunds;
create policy "refunds_select_own_or_admin" on public.refunds
  for select to authenticated
  using (
    exists (
      select 1
      from public.orders o
      where o.order_id = refunds.order_id
        and (o.user_id = auth.uid() or public.is_admin())
    )
  );

-- tickets policies (strict multi-user isolation; mutations strictly via RPCs)
drop policy if exists "tickets_select_own_or_admin" on public.tickets;
create policy "tickets_select_own_or_admin" on public.tickets
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ticket_messages policies
drop policy if exists "messages_select_own_or_admin" on public.ticket_messages;
create policy "messages_select_own_or_admin" on public.ticket_messages
  for select to authenticated
  using (
    exists (
      select 1
      from public.tickets t
      where t.id = ticket_messages.ticket_id
        and (t.user_id = auth.uid() or public.is_admin())
    )
  );

-- ticket_activity policies
drop policy if exists "activity_select_own_or_admin" on public.ticket_activity;
create policy "activity_select_own_or_admin" on public.ticket_activity
  for select to authenticated
  using (
    exists (
      select 1
      from public.tickets t
      where t.id = ticket_activity.ticket_id
        and (t.user_id = auth.uid() or public.is_admin())
    )
  );

-- Least-privilege table grants: no anon access; no direct client writes on ticket/catalog tables.
revoke all on table public.profiles from public, anon, authenticated;
revoke all on table public.agents from public, anon, authenticated;
revoke all on table public.orders from public, anon, authenticated;
revoke all on table public.refunds from public, anon, authenticated;
revoke all on table public.tickets from public, anon, authenticated;
revoke all on table public.ticket_messages from public, anon, authenticated;
revoke all on table public.ticket_activity from public, anon, authenticated;

grant select on table public.profiles to authenticated;
grant update (full_name) on table public.profiles to authenticated;
grant select on table public.agents to authenticated;
grant select on table public.orders to authenticated;
grant select on table public.refunds to authenticated;
grant select on table public.tickets to authenticated;
grant select on table public.ticket_messages to authenticated;
grant select on table public.ticket_activity to authenticated;

-- =============================================================================
-- 5. Atomic RPC Functions (All Ticket Mutations)
-- =============================================================================

-- 5a. Customer creates a ticket
-- - Enforces auth.uid() authentication
-- - Enforces per-customer idempotency via UNIQUE (user_id, submission_id) + ON CONFLICT DO NOTHING
-- - Enforces order ownership without disclosing existence of other customers' orders
create or replace function public.create_ticket(
  p_submission_id text,
  p_customer_name text,
  p_customer_email text,
  p_category text,
  p_order_id text,
  p_subject text,
  p_description text,
  p_allow_near_duplicate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean;
  v_sub_id text := pg_catalog.btrim(coalesce(p_submission_id, ''));
  v_name text := pg_catalog.btrim(coalesce(p_customer_name, ''));
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_customer_email, '')));
  v_cat text := pg_catalog.btrim(coalesce(p_category, ''));
  v_raw_order text := pg_catalog.btrim(coalesce(p_order_id, ''));
  v_subject text := pg_catalog.btrim(coalesce(p_subject, ''));
  v_desc text := pg_catalog.btrim(coalesce(p_description, ''));
  v_order_required boolean;
  v_order_ref_id text := null;
  v_norm_order_id text := 'Not Applicable';
  v_order_details jsonb := null;
  v_refund_status text := null;
  v_existing public.tickets%rowtype;
  v_near_dup public.tickets%rowtype;
  v_new_id text;
  v_inserted_id text;
  v_now timestamptz := pg_catalog.now();
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if pg_catalog.char_length(v_sub_id) < 4 or pg_catalog.char_length(v_sub_id) > 128 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'A valid submission reference (4 to 128 characters) is required.'
    );
  end if;

  -- Fast idempotency check strictly scoped to the authenticated user
  select * into v_existing
  from public.tickets t
  where t.user_id = v_user_id
    and t.submission_id = v_sub_id;

  if found then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'ticket', public.build_ticket_json(v_existing.id)
    );
  end if;

  -- Field validation
  if pg_catalog.char_length(v_name) < 2 or pg_catalog.char_length(v_name) > 80 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Enter a name between 2 and 80 characters.',
      'field_errors', pg_catalog.jsonb_build_object('customerName', 'Enter a name between 2 and 80 characters.')
    );
  end if;

  if pg_catalog.char_length(v_email) < 5
     or pg_catalog.char_length(v_email) > 120
     or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Enter a valid email address.',
      'field_errors', pg_catalog.jsonb_build_object('customerEmail', 'Enter a valid email address.')
    );
  end if;

  if v_cat not in (
    'Order Issues', 'Delivery Issues', 'Login Issues', 'Payment Issues',
    'Refund Status', 'Cancellation', 'Return and Replacement', 'Product Issues', 'Others'
  ) then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Please select a valid ticket category.',
      'field_errors', pg_catalog.jsonb_build_object('category', 'Please select a valid ticket category.')
    );
  end if;

  if pg_catalog.char_length(v_subject) < 5 or pg_catalog.char_length(v_subject) > 120 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Subject must be between 5 and 120 characters.',
      'field_errors', pg_catalog.jsonb_build_object('subject', 'Subject must be between 5 and 120 characters.')
    );
  end if;

  if pg_catalog.char_length(v_desc) < 10 or pg_catalog.char_length(v_desc) > 2000 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Describe your issue in 10 to 2000 characters.',
      'field_errors', pg_catalog.jsonb_build_object('description', 'Describe your issue in 10 to 2000 characters.')
    );
  end if;

  v_is_admin := public.is_admin();

  -- Conditional Order ID validation & ownership-enforced lookup.
  -- Identical error message is returned for missing, unassigned, or another customer's order
  -- so callers cannot enumerate whether another customer's order exists.
  v_order_required := v_cat not in ('Login Issues', 'Others');

  if v_order_required then
    if v_raw_order = '' or pg_catalog.lower(v_raw_order) = 'not applicable' then
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'error_code', 'INVALID_ORDER_ID',
        'message', 'Order ID is required for ' || v_cat || ' tickets.',
        'field_errors', pg_catalog.jsonb_build_object('orderId', 'Order ID is required for ' || v_cat || ' tickets.')
      );
    end if;

    select o.order_id into v_order_ref_id
    from public.orders o
    where o.order_id = pg_catalog.upper(v_raw_order)
      and (o.user_id = v_user_id or v_is_admin);

    if v_order_ref_id is null then
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'error_code', 'INVALID_ORDER_ID',
        'message', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account.',
        'field_errors', pg_catalog.jsonb_build_object('orderId', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account.')
      );
    end if;

    v_norm_order_id := v_order_ref_id;
  else
    if v_raw_order <> ''
       and pg_catalog.lower(v_raw_order) <> 'not applicable'
       and pg_catalog.upper(v_raw_order) <> 'N/A' then
      select o.order_id into v_order_ref_id
      from public.orders o
      where o.order_id = pg_catalog.upper(v_raw_order)
        and (o.user_id = v_user_id or v_is_admin);

      if v_order_ref_id is null then
        return pg_catalog.jsonb_build_object(
          'ok', false,
          'error_code', 'INVALID_ORDER_ID',
          'message', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account. Leave blank for Not Applicable.',
          'field_errors', pg_catalog.jsonb_build_object('orderId', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account. Leave blank for Not Applicable.')
        );
      end if;

      v_norm_order_id := v_order_ref_id;
    end if;
  end if;

  -- Authoritative order snapshot strictly scoped to caller ownership
  if v_order_ref_id is not null then
    v_order_details := public.build_order_snapshot_json(v_order_ref_id, v_user_id);
    if v_order_details is null then
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'error_code', 'INVALID_ORDER_ID',
        'message', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account.',
        'field_errors', pg_catalog.jsonb_build_object('orderId', 'Order ID "' || pg_catalog.upper(v_raw_order) || '" was not found for your account.')
      );
    end if;
    select r.status into v_refund_status
    from public.refunds r
    join public.orders o on o.order_id = r.order_id
    where r.order_id = v_order_ref_id
      and (o.user_id = v_user_id or v_is_admin);
  end if;

  -- Near-duplicate check (10-second window for same signed-in user, category & subject)
  if not coalesce(p_allow_near_duplicate, false) then
    select * into v_near_dup
    from public.tickets t
    where t.user_id = v_user_id
      and t.category = v_cat
      and pg_catalog.lower(t.subject) = pg_catalog.lower(v_subject)
      and t.created_at >= (v_now - interval '10 seconds')
    order by t.created_at desc
    limit 1;

    if found then
      return pg_catalog.jsonb_build_object(
        'ok', false,
        'error_code', 'DUPLICATE_SUBMISSION',
        'message', 'A very similar ticket (' || v_near_dup.id || ') was just submitted.',
        'conflict_ticket', public.build_ticket_json(v_near_dup.id)
      );
    end if;
  end if;

  v_new_id := public.generate_ticket_id();

  -- Race-safe insert: concurrent requests sharing (user_id, submission_id) resolve cleanly
  insert into public.tickets (
    id, submission_id, user_id, customer_name, customer_email, category,
    order_ref_id, order_id, order_details, refund_status,
    subject, description, status, created_at, updated_at, version
  )
  values (
    v_new_id, v_sub_id, v_user_id, v_name, v_email, v_cat,
    v_order_ref_id, v_norm_order_id, v_order_details, v_refund_status,
    v_subject, v_desc, 'Open', v_now, v_now, 1
  )
  on conflict on constraint tickets_user_submission_unique do nothing
  returning id into v_inserted_id;

  -- If a concurrent identical request inserted first, return that existing ticket idempotently
  if v_inserted_id is null then
    select * into v_existing
    from public.tickets t
    where t.user_id = v_user_id
      and t.submission_id = v_sub_id;

    if found then
      return pg_catalog.jsonb_build_object(
        'ok', true,
        'duplicate', true,
        'ticket', public.build_ticket_json(v_existing.id)
      );
    end if;

    raise exception 'Could not persist ticket submission. Please retry.' using errcode = '40001';
  end if;

  insert into public.ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
  values (v_inserted_id, v_user_id, 'customer', v_name, v_desc, v_now);

  insert into public.ticket_activity (ticket_id, type, actor_name, actor_role, summary, from_status, to_status, created_at)
  values (v_inserted_id, 'created', v_name, 'customer', 'Ticket submitted by ' || v_name, null, 'Open', v_now);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'ticket', public.build_ticket_json(v_inserted_id)
  );
end;
$$;

-- 5b. Customer posts a follow-up reply on their own unresolved ticket
create or replace function public.add_customer_reply(
  p_ticket_id text,
  p_body text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_ticket_id text := pg_catalog.btrim(coalesce(p_ticket_id, ''));
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_ticket public.tickets%rowtype;
  v_author_name text;
  v_now timestamptz := pg_catalog.now();
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if v_ticket_id = '' then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'Ticket ID is required.');
  end if;

  if p_expected_version is null or p_expected_version < 1 then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'A valid ticket version is required.');
  end if;

  select * into v_ticket from public.tickets t where t.id = v_ticket_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'NOT_FOUND', 'message', 'Ticket not found.');
  end if;

  if v_ticket.user_id is distinct from v_user_id then
    raise exception 'Permission denied: you can only reply to your own tickets.' using errcode = '42501';
  end if;

  if v_ticket.status = 'Resolved' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'ALREADY_RESOLVED',
      'message', 'This ticket is already resolved and no longer accepts replies.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.version is distinct from p_expected_version then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated in another tab or device. Reload latest updates before replying.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 2000 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Reply must be between 1 and 2000 characters.'
    );
  end if;

  select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), v_ticket.customer_name)
    into v_author_name
  from public.profiles p
  where p.id = v_user_id;

  v_author_name := coalesce(v_author_name, v_ticket.customer_name);

  update public.tickets
  set updated_at = v_now,
      version = version + 1
  where id = v_ticket.id
    and version = p_expected_version;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated in another tab or device. Reload latest updates before replying.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  insert into public.ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
  values (v_ticket.id, v_user_id, 'customer', v_author_name, v_body, v_now);

  insert into public.ticket_activity (ticket_id, type, actor_name, actor_role, summary, from_status, to_status, created_at)
  values (v_ticket.id, 'customer_replied', v_author_name, 'customer', 'Customer replied', v_ticket.status, v_ticket.status, v_now);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'ticket', public.build_ticket_json(v_ticket.id)
  );
end;
$$;

-- 5c. Admin claims an Open ticket (Open -> In Progress)
create or replace function public.admin_claim_ticket(
  p_ticket_id text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_ticket_id text := pg_catalog.btrim(coalesce(p_ticket_id, ''));
  v_ticket public.tickets%rowtype;
  v_now timestamptz := pg_catalog.now();
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Permission denied: admin access required.' using errcode = '42501';
  end if;

  if v_ticket_id = '' then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'Ticket ID is required.');
  end if;

  if p_expected_version is null or p_expected_version < 1 then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'A valid ticket version is required.');
  end if;

  select * into v_ticket from public.tickets t where t.id = v_ticket_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'NOT_FOUND', 'message', 'Ticket not found.');
  end if;

  if v_ticket.status = 'Resolved' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'ALREADY_RESOLVED',
      'message', 'This ticket is already resolved and cannot be claimed.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.version is distinct from p_expected_version then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.status <> 'Open' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_TRANSITION',
      'message', 'This ticket is already in progress.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  update public.tickets
  set status = 'In Progress',
      admin_owner_id = v_user_id,
      updated_at = v_now,
      version = version + 1
  where id = v_ticket.id
    and version = p_expected_version;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  insert into public.ticket_activity (ticket_id, type, actor_name, actor_role, summary, from_status, to_status, created_at)
  values (v_ticket.id, 'claimed', 'Orbit Retail Support', 'admin', 'Moved to In Progress by Support', 'Open', 'In Progress', v_now);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'ticket', public.build_ticket_json(v_ticket.id)
  );
end;
$$;

-- 5d. Admin replies to a ticket (auto-claims Open -> In Progress; sets first_response_at once)
create or replace function public.admin_reply_ticket(
  p_ticket_id text,
  p_body text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_ticket_id text := pg_catalog.btrim(coalesce(p_ticket_id, ''));
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_ticket public.tickets%rowtype;
  v_next_status text;
  v_now timestamptz := pg_catalog.now();
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Permission denied: admin access required.' using errcode = '42501';
  end if;

  if v_ticket_id = '' then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'Ticket ID is required.');
  end if;

  if p_expected_version is null or p_expected_version < 1 then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'A valid ticket version is required.');
  end if;

  select * into v_ticket from public.tickets t where t.id = v_ticket_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'NOT_FOUND', 'message', 'Ticket not found.');
  end if;

  if v_ticket.status = 'Resolved' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'ALREADY_RESOLVED',
      'message', 'This ticket is already resolved. Replies cannot be added to resolved tickets.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.version is distinct from p_expected_version then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 2000 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Response must be between 1 and 2000 characters.'
    );
  end if;

  v_next_status := case when v_ticket.status = 'Open' then 'In Progress' else v_ticket.status end;

  update public.tickets
  set status = v_next_status,
      admin_owner_id = coalesce(admin_owner_id, v_user_id),
      first_response_at = coalesce(first_response_at, v_now),
      updated_at = v_now,
      version = version + 1
  where id = v_ticket.id
    and version = p_expected_version;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  insert into public.ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
  values (v_ticket.id, v_user_id, 'admin', 'Orbit Retail Support', v_body, v_now);

  insert into public.ticket_activity (ticket_id, type, actor_name, actor_role, summary, from_status, to_status, created_at)
  values (
    v_ticket.id,
    'admin_replied',
    'Orbit Retail Support',
    'admin',
    case when v_ticket.first_response_at is null then 'First response sent by Support' else 'Reply sent by Support' end,
    v_ticket.status,
    v_next_status,
    v_now
  );

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'ticket', public.build_ticket_json(v_ticket.id)
  );
end;
$$;

-- 5e. Admin resolves an In Progress ticket (In Progress -> Resolved)
create or replace function public.admin_resolve_ticket(
  p_ticket_id text,
  p_body text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_ticket_id text := pg_catalog.btrim(coalesce(p_ticket_id, ''));
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_ticket public.tickets%rowtype;
  v_now timestamptz := pg_catalog.now();
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Permission denied: admin access required.' using errcode = '42501';
  end if;

  if v_ticket_id = '' then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'Ticket ID is required.');
  end if;

  if p_expected_version is null or p_expected_version < 1 then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'VALIDATION_ERROR', 'message', 'A valid ticket version is required.');
  end if;

  select * into v_ticket from public.tickets t where t.id = v_ticket_id for update;
  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'error_code', 'NOT_FOUND', 'message', 'Ticket not found.');
  end if;

  if v_ticket.status = 'Resolved' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'ALREADY_RESOLVED',
      'message', 'This ticket has already been resolved.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.status = 'Open' then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'INVALID_TRANSITION',
      'message', 'Claim this ticket to move it to In Progress before resolving.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if v_ticket.version is distinct from p_expected_version then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  if pg_catalog.char_length(v_body) < 1 or pg_catalog.char_length(v_body) > 2000 then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VALIDATION_ERROR',
      'message', 'Provide a resolution response (1 to 2000 characters) before resolving.'
    );
  end if;

  update public.tickets
  set status = 'Resolved',
      admin_owner_id = coalesce(admin_owner_id, v_user_id),
      first_response_at = coalesce(first_response_at, v_now),
      resolved_at = v_now,
      updated_at = v_now,
      version = version + 1
  where id = v_ticket.id
    and version = p_expected_version;

  if not found then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'error_code', 'VERSION_CONFLICT',
      'message', 'This ticket was updated elsewhere. Refresh to load the latest version.',
      'conflict_ticket', public.build_ticket_json(v_ticket.id)
    );
  end if;

  insert into public.ticket_messages (ticket_id, author_id, author_role, author_name, body, created_at)
  values (v_ticket.id, v_user_id, 'admin', 'Orbit Retail Support', v_body, v_now);

  insert into public.ticket_activity (ticket_id, type, actor_name, actor_role, summary, from_status, to_status, created_at)
  values (v_ticket.id, 'resolved', 'Orbit Retail Support', 'admin', 'Ticket marked Resolved by Support', v_ticket.status, 'Resolved', v_now);

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'ticket', public.build_ticket_json(v_ticket.id)
  );
end;
$$;

-- =============================================================================
-- 6. Function & Sequence Privileges (Least Privilege)
-- =============================================================================

-- Internal helpers, trigger functions, and sequence: no public, anon, or authenticated access
revoke all on function public.generate_ticket_id() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.prevent_profile_role_change() from public, anon, authenticated;
revoke all on function public.build_ticket_json(text) from public, anon, authenticated;
revoke all on function public.build_order_snapshot_json(text, uuid) from public, anon, authenticated;
revoke all on sequence public.ticket_id_seq from public, anon, authenticated;

-- RLS helper: authenticated only
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Application RPCs: authenticated only (each RPC enforces auth.uid(), ownership, or is_admin())
revoke all on function public.create_ticket(text, text, text, text, text, text, text, boolean) from public, anon;
revoke all on function public.add_customer_reply(text, text, integer) from public, anon;
revoke all on function public.admin_claim_ticket(text, integer) from public, anon;
revoke all on function public.admin_reply_ticket(text, text, integer) from public, anon;
revoke all on function public.admin_resolve_ticket(text, text, integer) from public, anon;

grant execute on function public.create_ticket(text, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.add_customer_reply(text, text, integer) to authenticated;
grant execute on function public.admin_claim_ticket(text, integer) to authenticated;
grant execute on function public.admin_reply_ticket(text, text, integer) to authenticated;
grant execute on function public.admin_resolve_ticket(text, text, integer) to authenticated;

-- =============================================================================
-- 7. Supabase Realtime Publication (RLS-enforced)
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tickets'
    ) then
      alter publication supabase_realtime add table public.tickets;
    end if;

    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ticket_messages'
    ) then
      alter publication supabase_realtime add table public.ticket_messages;
    end if;

    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ticket_activity'
    ) then
      alter publication supabase_realtime add table public.ticket_activity;
    end if;
  end if;
end $$;
