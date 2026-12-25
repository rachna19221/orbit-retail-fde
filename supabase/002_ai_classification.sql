-- Orbit Retail — Migration 002: Intelligent AI Ticket Classification
-- Non-destructive, idempotent SQL migration.
-- Prerequisite: supabase/schema.sql must already be installed (requires public.tickets(id text) and public.is_admin()).
-- Do NOT execute automatically; review and run in Supabase SQL Editor.

begin;

-- 1. Current AI classification record per ticket (1:1 with public.tickets)
create table if not exists public.ticket_classifications (
  ticket_id text primary key references public.tickets(id) on delete cascade,
  original_customer_category text not null check (
    original_customer_category in (
      'Order Issues',
      'Payment Issues',
      'Delivery Issues',
      'Login Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  ai_category text null check (
    ai_category is null or ai_category in (
      'Order Issues',
      'Payment Issues',
      'Delivery Issues',
      'Login Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  ai_priority text null check (
    ai_priority is null or ai_priority in ('P0', 'P1', 'P2', 'P3')
  ),
  classification_status text not null check (
    classification_status in ('pending', 'completed', 'fallback', 'failed', 'overridden')
  ),
  classification_source text not null check (
    classification_source in ('gemini', 'fallback', 'manual')
  ),
  model_name text not null,
  response_model text null,
  prompt_version text not null,
  input_hash text not null,
  processed_at timestamptz null,
  latency_ms integer null check (latency_ms is null or latency_ms >= 0),
  input_tokens integer null check (input_tokens is null or input_tokens >= 0),
  output_tokens integer null check (output_tokens is null or output_tokens >= 0),
  retry_count integer not null default 0 check (retry_count >= 0),
  error_code text null,
  admin_override_category text null check (
    admin_override_category is null or admin_override_category in (
      'Order Issues',
      'Payment Issues',
      'Delivery Issues',
      'Login Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  admin_override_priority text null check (
    admin_override_priority is null or admin_override_priority in ('P0', 'P1', 'P2', 'P3')
  ),
  override_at timestamptz null,
  override_user_id uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

-- 2. Immutable audit history of every classification attempt, retry, fallback, failure, and admin override
create table if not exists public.ticket_classification_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id text not null references public.tickets(id) on delete cascade,
  event_type text not null check (
    event_type in ('classified', 'retried', 'fallback', 'failed', 'overridden')
  ),
  classification_source text not null check (
    classification_source in ('gemini', 'fallback', 'manual')
  ),
  ai_category text null check (
    ai_category is null or ai_category in (
      'Order Issues',
      'Payment Issues',
      'Delivery Issues',
      'Login Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  ai_priority text null check (
    ai_priority is null or ai_priority in ('P0', 'P1', 'P2', 'P3')
  ),
  override_category text null check (
    override_category is null or override_category in (
      'Order Issues',
      'Payment Issues',
      'Delivery Issues',
      'Login Issues',
      'Refund Status',
      'Cancellation',
      'Return and Replacement',
      'Product Issues',
      'Others'
    )
  ),
  override_priority text null check (
    override_priority is null or override_priority in ('P0', 'P1', 'P2', 'P3')
  ),
  model_name text null,
  response_model text null,
  prompt_version text null,
  latency_ms integer null check (latency_ms is null or latency_ms >= 0),
  input_tokens integer null check (input_tokens is null or input_tokens >= 0),
  output_tokens integer null check (output_tokens is null or output_tokens >= 0),
  retry_count integer not null default 0 check (retry_count >= 0),
  error_code text null,
  actor_user_id uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now()
);

-- 3. Indexes for admin filtering and audit lookups
create index if not exists idx_ticket_classifications_status_updated
  on public.ticket_classifications (classification_status, updated_at desc);

create index if not exists idx_ticket_classifications_priority
  on public.ticket_classifications (ai_priority)
  where ai_priority is not null;

create index if not exists idx_ticket_classification_history_ticket_created
  on public.ticket_classification_history (ticket_id, created_at desc);

-- 4. Row Level Security — strictly admin-only read; zero direct client writes.
-- Customers must NEVER read ai_priority or forge AI classification records.
alter table public.ticket_classifications enable row level security;
alter table public.ticket_classification_history enable row level security;

drop policy if exists ticket_classifications_admin_select on public.ticket_classifications;
create policy ticket_classifications_admin_select
  on public.ticket_classifications
  for select
  to authenticated
  using (public.is_admin());

drop policy if exists ticket_classification_history_admin_select on public.ticket_classification_history;
create policy ticket_classification_history_admin_select
  on public.ticket_classification_history
  for select
  to authenticated
  using (public.is_admin());

-- Revoke all direct write privileges from public, anon, and authenticated roles
revoke all on table public.ticket_classifications from public, anon, authenticated;
revoke all on table public.ticket_classification_history from public, anon, authenticated;

grant select on table public.ticket_classifications to authenticated;
grant select on table public.ticket_classification_history to authenticated;

-- 5. Internal upsert helper used strictly by privileged RPCs
create or replace function public._upsert_ticket_classification_internal(
  p_ticket_id text,
  p_original_customer_category text,
  p_ai_category text,
  p_ai_priority text,
  p_classification_status text,
  p_classification_source text,
  p_model_name text,
  p_response_model text,
  p_prompt_version text,
  p_input_hash text,
  p_latency_ms integer,
  p_input_tokens integer,
  p_output_tokens integer,
  p_retry_count integer,
  p_error_code text,
  p_event_type text,
  p_actor_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := pg_catalog.now();
begin
  if not exists (select 1 from public.tickets where id = p_ticket_id) then
    raise exception 'Ticket % not found.', p_ticket_id using errcode = 'P0002';
  end if;

  insert into public.ticket_classifications (
    ticket_id,
    original_customer_category,
    ai_category,
    ai_priority,
    classification_status,
    classification_source,
    model_name,
    response_model,
    prompt_version,
    input_hash,
    processed_at,
    latency_ms,
    input_tokens,
    output_tokens,
    retry_count,
    error_code,
    created_at,
    updated_at
  )
  values (
    p_ticket_id,
    p_original_customer_category,
    p_ai_category,
    p_ai_priority,
    p_classification_status,
    p_classification_source,
    p_model_name,
    p_response_model,
    p_prompt_version,
    p_input_hash,
    v_now,
    p_latency_ms,
    p_input_tokens,
    p_output_tokens,
    coalesce(p_retry_count, 0),
    p_error_code,
    v_now,
    v_now
  )
  on conflict (ticket_id) do update
    set original_customer_category = public.ticket_classifications.original_customer_category,
        ai_category = excluded.ai_category,
        ai_priority = excluded.ai_priority,
        -- Preserve admin override status when re-running automated classification
        classification_status = case
          when public.ticket_classifications.admin_override_category is not null
            or public.ticket_classifications.admin_override_priority is not null
          then 'overridden'
          else excluded.classification_status
        end,
        classification_source = excluded.classification_source,
        model_name = excluded.model_name,
        response_model = excluded.response_model,
        prompt_version = excluded.prompt_version,
        input_hash = excluded.input_hash,
        processed_at = excluded.processed_at,
        latency_ms = excluded.latency_ms,
        input_tokens = excluded.input_tokens,
        output_tokens = excluded.output_tokens,
        retry_count = excluded.retry_count,
        error_code = excluded.error_code,
        updated_at = v_now;

  insert into public.ticket_classification_history (
    ticket_id,
    event_type,
    classification_source,
    ai_category,
    ai_priority,
    model_name,
    response_model,
    prompt_version,
    latency_ms,
    input_tokens,
    output_tokens,
    retry_count,
    error_code,
    actor_user_id,
    created_at
  )
  values (
    p_ticket_id,
    p_event_type,
    p_classification_source,
    p_ai_category,
    p_ai_priority,
    p_model_name,
    p_response_model,
    p_prompt_version,
    p_latency_ms,
    p_input_tokens,
    p_output_tokens,
    coalesce(p_retry_count, 0),
    p_error_code,
    p_actor_user_id,
    v_now
  );
end;
$$;

revoke all on function public._upsert_ticket_classification_internal(
  text, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text, uuid
) from public, anon, authenticated;

-- 6. Least-privilege customer RPC: enqueue a ticket owned by auth.uid() for admin-side classification.
-- Accepts ONLY p_ticket_id so callers cannot forge ai_category, ai_priority, model, tokens, or overrides.
-- Idempotent (on conflict do nothing); never overwrites existing classifications or overrides.
create or replace function public.request_ticket_classification(
  p_ticket_id text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_ticket_category text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select t.category into v_ticket_category
  from public.tickets t
  where t.id = p_ticket_id
    and (t.user_id = auth.uid() or public.is_admin());

  if not found then
    raise exception 'Ticket % not found or access denied.', p_ticket_id using errcode = '42501';
  end if;

  insert into public.ticket_classifications (
    ticket_id,
    original_customer_category,
    ai_category,
    ai_priority,
    classification_status,
    classification_source,
    model_name,
    prompt_version,
    input_hash,
    created_at,
    updated_at
  )
  values (
    p_ticket_id,
    v_ticket_category,
    null,
    null,
    'pending',
    'manual',
    'gemini-3.5-flash-lite',
    'v1.0.0',
    '',
    v_now,
    v_now
  )
  on conflict (ticket_id) do nothing;
end;
$$;

revoke all on function public.request_ticket_classification(text) from public, anon;
grant execute on function public.request_ticket_classification(text) to authenticated;

-- 7. Admin RPC: record or retry AI classification
create or replace function public.admin_record_ticket_classification(
  p_ticket_id text,
  p_original_customer_category text,
  p_ai_category text,
  p_ai_priority text,
  p_classification_status text,
  p_classification_source text,
  p_model_name text,
  p_response_model text,
  p_prompt_version text,
  p_input_hash text,
  p_latency_ms integer,
  p_input_tokens integer,
  p_output_tokens integer,
  p_retry_count integer,
  p_error_code text,
  p_event_type text default 'retried'
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if not public.is_admin() then
    raise exception 'Permission denied: administrator access required.' using errcode = '42501';
  end if;

  perform public._upsert_ticket_classification_internal(
    p_ticket_id,
    p_original_customer_category,
    p_ai_category,
    p_ai_priority,
    p_classification_status,
    p_classification_source,
    p_model_name,
    p_response_model,
    p_prompt_version,
    p_input_hash,
    p_latency_ms,
    p_input_tokens,
    p_output_tokens,
    p_retry_count,
    p_error_code,
    p_event_type,
    auth.uid()
  );
end;
$$;

revoke all on function public.admin_record_ticket_classification(
  text, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text
) from public, anon;
grant execute on function public.admin_record_ticket_classification(
  text, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text
) to authenticated;

-- 8. Admin RPC: override category and/or priority with audit trail
create or replace function public.admin_override_ticket_classification(
  p_ticket_id text,
  p_override_category text default null,
  p_override_priority text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_ticket_category text;
  v_override_cat text := nullif(pg_catalog.btrim(coalesce(p_override_category, '')), '');
  v_override_pri text := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p_override_priority, ''))), '');
begin
  if not public.is_admin() then
    raise exception 'Permission denied: administrator access required.' using errcode = '42501';
  end if;

  if v_override_cat is null and v_override_pri is null then
    raise exception 'Provide at least one category or priority override.' using errcode = '22023';
  end if;

  if v_override_cat is not null and v_override_cat not in (
    'Order Issues',
    'Payment Issues',
    'Delivery Issues',
    'Login Issues',
    'Refund Status',
    'Cancellation',
    'Return and Replacement',
    'Product Issues',
    'Others'
  ) then
    raise exception 'Unsupported category override: %', v_override_cat using errcode = '22023';
  end if;

  if v_override_pri is not null and v_override_pri not in ('P0', 'P1', 'P2', 'P3') then
    raise exception 'Unsupported priority override: %', v_override_pri using errcode = '22023';
  end if;

  select t.category into v_ticket_category
  from public.tickets t
  where t.id = p_ticket_id;

  if not found then
    raise exception 'Ticket % not found.', p_ticket_id using errcode = 'P0002';
  end if;

  insert into public.ticket_classifications (
    ticket_id,
    original_customer_category,
    classification_status,
    classification_source,
    model_name,
    prompt_version,
    input_hash,
    admin_override_category,
    admin_override_priority,
    override_at,
    override_user_id,
    created_at,
    updated_at
  )
  values (
    p_ticket_id,
    v_ticket_category,
    'overridden',
    'manual',
    'manual-override',
    'v1.0.0',
    '',
    v_override_cat,
    v_override_pri,
    v_now,
    auth.uid(),
    v_now,
    v_now
  )
  on conflict (ticket_id) do update
    set classification_status = 'overridden',
        admin_override_category = coalesce(v_override_cat, public.ticket_classifications.admin_override_category),
        admin_override_priority = coalesce(v_override_pri, public.ticket_classifications.admin_override_priority),
        override_at = v_now,
        override_user_id = auth.uid(),
        updated_at = v_now;

  insert into public.ticket_classification_history (
    ticket_id,
    event_type,
    classification_source,
    override_category,
    override_priority,
    actor_user_id,
    created_at
  )
  values (
    p_ticket_id,
    'overridden',
    'manual',
    v_override_cat,
    v_override_pri,
    auth.uid(),
    v_now
  );
end;
$$;

revoke all on function public.admin_override_ticket_classification(text, text, text) from public, anon;
grant execute on function public.admin_override_ticket_classification(text, text, text) to authenticated;

commit;
