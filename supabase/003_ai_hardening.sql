-- Orbit Retail — Migration 003: AI Classification Security & Reliability Hardening
-- Non-destructive, idempotent SQL migration.
-- Prerequisites: supabase/schema.sql and supabase/002_ai_classification.sql must already be installed.
-- Does NOT drop or recreate any existing tables or delete historical records.
-- Do NOT execute automatically; review and run in Supabase SQL Editor.

begin;

-- 1. Add monotonic concurrency/version control columns to ticket_classifications
alter table public.ticket_classifications
  add column if not exists classification_version integer not null default 1 check (classification_version >= 1);

alter table public.ticket_classifications
  add column if not exists last_requested_at timestamptz null;

-- 2. Add audit disposition column and widen event_type constraint on history table
alter table public.ticket_classification_history
  add column if not exists disposition text null check (
    disposition is null or disposition in ('applied', 'override_preserved', 'stale_ignored')
  );

alter table public.ticket_classification_history
  drop constraint if exists ticket_classification_history_event_type_check;

alter table public.ticket_classification_history
  add constraint ticket_classification_history_event_type_check check (
    event_type in (
      'classified',
      'retried',
      'fallback',
      'failed',
      'overridden',
      'override_preserved',
      'stale_ignored'
    )
  );

-- 3. Partial index for durable pending classification recovery queries
create index if not exists idx_ticket_classifications_pending_updated
  on public.ticket_classifications (updated_at asc)
  where classification_status = 'pending';

-- 4. Atomic durable pending classification trigger on ticket creation.
-- Ensures every newly created ticket has a persistent 'pending' row even if the browser
-- closes, the network drops, the Express server restarts, or multiple instances run.
create or replace function public.enqueue_ticket_classification_on_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := pg_catalog.now();
begin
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
    classification_version,
    created_at,
    updated_at
  )
  values (
    new.id,
    new.category,
    null,
    null,
    'pending',
    'manual',
    'gemini-3.5-flash-lite',
    'v1.0.0',
    '',
    1,
    v_now,
    v_now
  )
  on conflict (ticket_id) do nothing;

  return new;
end;
$$;

revoke all on function public.enqueue_ticket_classification_on_insert() from public, anon, authenticated;

drop trigger if exists trg_enqueue_ticket_classification on public.tickets;
create trigger trg_enqueue_ticket_classification
  after insert on public.tickets
  for each row execute function public.enqueue_ticket_classification_on_insert();

-- Non-destructive backfill: register durable 'pending' entries for existing tickets that
-- have no classification row yet, without modifying any existing classification rows.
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
  classification_version,
  created_at,
  updated_at
)
select
  t.id,
  t.category,
  null,
  null,
  'pending',
  'manual',
  'gemini-3.5-flash-lite',
  'v1.0.0',
  '',
  1,
  pg_catalog.now(),
  pg_catalog.now()
from public.tickets t
on conflict (ticket_id) do nothing;

-- 5. Hardened atomic admin classification RPC (v2).
-- Enforces:
--   a) public.is_admin() caller check (least-privilege user token; zero service_role needed).
--   b) Admin override immutability: once an admin overrides category or priority, delayed AI
--      responses NEVER overwrite ai_category, ai_priority, status, model, or telemetry.
--      The superseded attempt is recorded in ticket_classification_history with
--      event_type='override_preserved' and disposition='override_preserved'.
--   c) Concurrency/staleness protection: if expected_version mismatches or requested_at is
--      older than last_requested_at/processed_at, the stale write is rejected from the active
--      row and logged in audit history with event_type='stale_ignored' and disposition='stale_ignored'.
create or replace function public.admin_record_ticket_classification_v2(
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
  p_event_type text default 'retried',
  p_expected_version integer default null,
  p_requested_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_existing public.ticket_classifications%rowtype;
  v_found boolean := false;
begin
  if not public.is_admin() then
    raise exception 'Permission denied: administrator access required.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.tickets where id = p_ticket_id) then
    raise exception 'Ticket % not found.', p_ticket_id using errcode = 'P0002';
  end if;

  -- Serialize concurrent writes for this ticket row
  select *
  into v_existing
  from public.ticket_classifications
  where ticket_id = p_ticket_id
  for update;

  v_found := found;

  if v_found then
    -- Guard 1: Preserve authoritative admin override completely untouched
    if v_existing.admin_override_category is not null
       or v_existing.admin_override_priority is not null then
      insert into public.ticket_classification_history (
        ticket_id,
        event_type,
        disposition,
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
        'override_preserved',
        'override_preserved',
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
        auth.uid(),
        v_now
      );
      return 'override_preserved';
    end if;

    -- Guard 2: Reject out-of-order stale AI responses via monotonic version or request timestamp
    if (p_expected_version is not null and v_existing.classification_version <> p_expected_version)
       or (p_requested_at is not null and v_existing.last_requested_at is not null and p_requested_at < v_existing.last_requested_at)
       or (p_requested_at is not null and v_existing.processed_at is not null and p_requested_at < v_existing.processed_at) then
      insert into public.ticket_classification_history (
        ticket_id,
        event_type,
        disposition,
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
        'stale_ignored',
        'stale_ignored',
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
        auth.uid(),
        v_now
      );
      return 'stale_ignored';
    end if;

    update public.ticket_classifications
    set ai_category = p_ai_category,
        ai_priority = p_ai_priority,
        classification_status = p_classification_status,
        classification_source = p_classification_source,
        model_name = p_model_name,
        response_model = p_response_model,
        prompt_version = p_prompt_version,
        input_hash = p_input_hash,
        last_requested_at = coalesce(p_requested_at, v_now),
        processed_at = v_now,
        latency_ms = p_latency_ms,
        input_tokens = p_input_tokens,
        output_tokens = p_output_tokens,
        retry_count = coalesce(p_retry_count, 0),
        error_code = p_error_code,
        classification_version = v_existing.classification_version + 1,
        updated_at = v_now
    where ticket_id = p_ticket_id;
  else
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
      last_requested_at,
      processed_at,
      latency_ms,
      input_tokens,
      output_tokens,
      retry_count,
      error_code,
      classification_version,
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
      coalesce(p_requested_at, v_now),
      v_now,
      p_latency_ms,
      p_input_tokens,
      p_output_tokens,
      coalesce(p_retry_count, 0),
      p_error_code,
      1,
      v_now,
      v_now
    );
  end if;

  insert into public.ticket_classification_history (
    ticket_id,
    event_type,
    disposition,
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
    'applied',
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
    auth.uid(),
    v_now
  );

  return 'applied';
end;
$$;

revoke all on function public.admin_record_ticket_classification_v2(
  text, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text, integer, timestamptz
) from public, anon;
grant execute on function public.admin_record_ticket_classification_v2(
  text, text, text, text, text, text, text, text, text, text, integer, integer, integer, integer, text, text, integer, timestamptz
) to authenticated;

-- 6. Increment classification_version atomically on admin overrides so in-flight AI
-- responses carrying pre-override versions are deterministically ignored.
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
    classification_version,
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
    1,
    v_now,
    v_now
  )
  on conflict (ticket_id) do update
    set classification_status = 'overridden',
        admin_override_category = coalesce(v_override_cat, public.ticket_classifications.admin_override_category),
        admin_override_priority = coalesce(v_override_pri, public.ticket_classifications.admin_override_priority),
        override_at = v_now,
        override_user_id = auth.uid(),
        classification_version = public.ticket_classifications.classification_version + 1,
        updated_at = v_now;

  insert into public.ticket_classification_history (
    ticket_id,
    event_type,
    disposition,
    classification_source,
    override_category,
    override_priority,
    actor_user_id,
    created_at
  )
  values (
    p_ticket_id,
    'overridden',
    'applied',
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
