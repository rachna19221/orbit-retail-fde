-- Orbit Retail — AI-Assisted Customer Reply Suggestions & Audit Trail
-- Migration: supabase/005_ai_reply_suggestions.sql
--
-- Prerequisites:
--   1. supabase/schema.sql
--   2. supabase/002_ai_classification.sql
--   3. supabase/003_ai_hardening.sql
--   4. supabase/004_ai_business_rules.sql
--
-- Security Architecture:
--   - Retains zero SUPABASE_SERVICE_ROLE_KEY architecture.
--   - Admin-only Row Level Security via public.is_admin().
--   - Customers have ZERO SELECT/INSERT/UPDATE/DELETE access to AI reply suggestions or audit logs.
--   - AI reply suggestions NEVER mutate public.tickets.first_response_at or ticket status.
--   - Idempotent and non-destructive: safe to re-run without dropping existing data.

begin;

-- =============================================================================
-- 1. Latest cached AI reply suggestion per ticket
-- =============================================================================

create table if not exists public.ticket_reply_suggestions (
  ticket_id text primary key references public.tickets (id) on delete cascade,
  context_hash text not null,
  suggested_reply text not null check (pg_catalog.char_length(pg_catalog.btrim(suggested_reply)) between 1 and 2000),
  requires_human_review boolean not null default false,
  missing_information jsonb not null default '[]'::jsonb,
  recommended_next_action text not null default '',
  status text not null default 'active' check (
    status in ('active', 'accepted', 'edited', 'dismissed', 'invalidated')
  ),
  model_name text not null,
  response_model text null,
  prompt_version text not null,
  latency_ms integer null check (latency_ms is null or latency_ms >= 0),
  input_tokens integer null check (input_tokens is null or input_tokens >= 0),
  output_tokens integer null check (output_tokens is null or output_tokens >= 0),
  retry_count integer not null default 0 check (retry_count >= 0),
  error_code text null,
  suggestion_version integer not null default 1 check (suggestion_version >= 1),
  generated_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create index if not exists idx_ticket_reply_suggestions_status
  on public.ticket_reply_suggestions (status, updated_at desc);

create index if not exists idx_ticket_reply_suggestions_context_hash
  on public.ticket_reply_suggestions (ticket_id, context_hash);

-- =============================================================================
-- 2. Immutable audit history for AI reply suggestion lifecycle events
-- =============================================================================

create table if not exists public.ticket_reply_suggestion_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id text not null references public.tickets (id) on delete cascade,
  event_type text not null check (
    event_type in ('generated', 'regenerated', 'accepted', 'edited', 'dismissed')
  ),
  context_hash text not null,
  suggestion_version integer null check (suggestion_version is null or suggestion_version >= 1),
  requires_human_review boolean not null default false,
  model_name text null,
  response_model text null,
  prompt_version text null,
  latency_ms integer null check (latency_ms is null or latency_ms >= 0),
  input_tokens integer null check (input_tokens is null or input_tokens >= 0),
  output_tokens integer null check (output_tokens is null or output_tokens >= 0),
  retry_count integer not null default 0 check (retry_count >= 0),
  error_code text null,
  actor_user_id uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists idx_ticket_reply_suggestion_events_ticket
  on public.ticket_reply_suggestion_events (ticket_id, created_at desc);

-- =============================================================================
-- 3. Row Level Security (Admin-only) & Least-Privilege Grants
-- =============================================================================

alter table public.ticket_reply_suggestions enable row level security;
alter table public.ticket_reply_suggestion_events enable row level security;

drop policy if exists "reply_suggestions_admin_select" on public.ticket_reply_suggestions;
create policy "reply_suggestions_admin_select" on public.ticket_reply_suggestions
  for select to authenticated
  using (public.is_admin());

drop policy if exists "reply_suggestion_events_admin_select" on public.ticket_reply_suggestion_events;
create policy "reply_suggestion_events_admin_select" on public.ticket_reply_suggestion_events
  for select to authenticated
  using (public.is_admin());

revoke all on table public.ticket_reply_suggestions from public, anon, authenticated;
revoke all on table public.ticket_reply_suggestion_events from public, anon, authenticated;

grant select on table public.ticket_reply_suggestions to authenticated;
grant select on table public.ticket_reply_suggestion_events to authenticated;

-- =============================================================================
-- 4. Admin SECURITY DEFINER RPC: Persist generated/regenerated suggestion
-- =============================================================================

create or replace function public.admin_record_reply_suggestion(
  p_ticket_id text,
  p_context_hash text,
  p_suggested_reply text,
  p_requires_human_review boolean,
  p_missing_information jsonb,
  p_recommended_next_action text,
  p_model_name text,
  p_response_model text,
  p_prompt_version text,
  p_latency_ms integer,
  p_input_tokens integer,
  p_output_tokens integer,
  p_retry_count integer,
  p_error_code text,
  p_event_type text,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.ticket_reply_suggestions%rowtype;
  v_ticket_status text;
  v_new_version integer;
  v_now timestamptz := pg_catalog.now();
  v_event_type text := coalesce(nullif(pg_catalog.btrim(p_event_type), ''), 'generated');
  v_saved public.ticket_reply_suggestions%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Permission denied: admin access required.' using errcode = '42501';
  end if;

  if v_event_type not in ('generated', 'regenerated') then
    raise exception 'Invalid suggestion write event type: %', v_event_type using errcode = '22023';
  end if;

  if pg_catalog.btrim(coalesce(p_context_hash, '')) = '' then
    raise exception 'context_hash is required.' using errcode = '22023';
  end if;

  select status into v_ticket_status
  from public.tickets
  where id = p_ticket_id;

  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'disposition', 'ticket_not_found');
  end if;

  if v_ticket_status = 'Resolved' then
    return pg_catalog.jsonb_build_object('ok', false, 'disposition', 'ticket_resolved');
  end if;

  select * into v_existing
  from public.ticket_reply_suggestions
  where ticket_id = p_ticket_id
  for update;

  if found then
    if p_expected_version is not null and v_existing.suggestion_version is distinct from p_expected_version then
      return pg_catalog.jsonb_build_object(
        'ok', true,
        'disposition', 'stale_ignored',
        'suggestion_version', v_existing.suggestion_version
      );
    end if;

    v_new_version := v_existing.suggestion_version + 1;

    update public.ticket_reply_suggestions
    set context_hash = p_context_hash,
        suggested_reply = pg_catalog.btrim(p_suggested_reply),
        requires_human_review = coalesce(p_requires_human_review, false),
        missing_information = coalesce(p_missing_information, '[]'::jsonb),
        recommended_next_action = coalesce(p_recommended_next_action, ''),
        status = 'active',
        model_name = p_model_name,
        response_model = p_response_model,
        prompt_version = p_prompt_version,
        latency_ms = p_latency_ms,
        input_tokens = p_input_tokens,
        output_tokens = p_output_tokens,
        retry_count = coalesce(p_retry_count, 0),
        error_code = p_error_code,
        suggestion_version = v_new_version,
        generated_at = v_now,
        updated_at = v_now
    where ticket_id = p_ticket_id
    returning * into v_saved;
  else
    v_new_version := 1;

    insert into public.ticket_reply_suggestions (
      ticket_id,
      context_hash,
      suggested_reply,
      requires_human_review,
      missing_information,
      recommended_next_action,
      status,
      model_name,
      response_model,
      prompt_version,
      latency_ms,
      input_tokens,
      output_tokens,
      retry_count,
      error_code,
      suggestion_version,
      generated_at,
      updated_at
    )
    values (
      p_ticket_id,
      p_context_hash,
      pg_catalog.btrim(p_suggested_reply),
      coalesce(p_requires_human_review, false),
      coalesce(p_missing_information, '[]'::jsonb),
      coalesce(p_recommended_next_action, ''),
      'active',
      p_model_name,
      p_response_model,
      p_prompt_version,
      p_latency_ms,
      p_input_tokens,
      p_output_tokens,
      coalesce(p_retry_count, 0),
      p_error_code,
      v_new_version,
      v_now,
      v_now
    )
    returning * into v_saved;
  end if;

  insert into public.ticket_reply_suggestion_events (
    ticket_id,
    event_type,
    context_hash,
    suggestion_version,
    requires_human_review,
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
    v_event_type,
    p_context_hash,
    v_new_version,
    coalesce(p_requires_human_review, false),
    p_model_name,
    p_response_model,
    p_prompt_version,
    p_latency_ms,
    p_input_tokens,
    p_output_tokens,
    coalesce(p_retry_count, 0),
    p_error_code,
    v_user_id,
    v_now
  );

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'disposition', 'applied',
    'suggestion_version', v_saved.suggestion_version,
    'generated_at', v_saved.generated_at,
    'updated_at', v_saved.updated_at
  );
end;
$$;

-- =============================================================================
-- 5. Admin SECURITY DEFINER RPC: Record agent lifecycle event (accepted/edited/dismissed)
-- =============================================================================

create or replace function public.admin_record_reply_suggestion_event(
  p_ticket_id text,
  p_event_type text,
  p_context_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_existing public.ticket_reply_suggestions%rowtype;
  v_now timestamptz := pg_catalog.now();
  v_event_type text := pg_catalog.btrim(coalesce(p_event_type, ''));
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_admin() then
    raise exception 'Permission denied: admin access required.' using errcode = '42501';
  end if;

  if v_event_type not in ('accepted', 'edited', 'dismissed') then
    raise exception 'Invalid audit event type: %', v_event_type using errcode = '22023';
  end if;

  select * into v_existing
  from public.ticket_reply_suggestions
  where ticket_id = p_ticket_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('ok', false, 'disposition', 'suggestion_not_found');
  end if;

  update public.ticket_reply_suggestions
  set status = v_event_type,
      updated_at = v_now
  where ticket_id = p_ticket_id;

  insert into public.ticket_reply_suggestion_events (
    ticket_id,
    event_type,
    context_hash,
    suggestion_version,
    requires_human_review,
    model_name,
    response_model,
    prompt_version,
    actor_user_id,
    created_at
  )
  values (
    p_ticket_id,
    v_event_type,
    coalesce(nullif(pg_catalog.btrim(p_context_hash), ''), v_existing.context_hash),
    v_existing.suggestion_version,
    v_existing.requires_human_review,
    v_existing.model_name,
    v_existing.response_model,
    v_existing.prompt_version,
    v_user_id,
    v_now
  );

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'status', v_event_type,
    'suggestion_version', v_existing.suggestion_version
  );
end;
$$;

-- =============================================================================
-- 6. Function Privileges (Least Privilege)
-- =============================================================================

revoke all on function public.admin_record_reply_suggestion(
  text, text, text, boolean, jsonb, text, text, text, text, integer, integer, integer, integer, text, text, integer
) from public, anon, authenticated;

revoke all on function public.admin_record_reply_suggestion_event(
  text, text, text
) from public, anon, authenticated;

grant execute on function public.admin_record_reply_suggestion(
  text, text, text, boolean, jsonb, text, text, text, text, integer, integer, integer, integer, text, text, integer
) to authenticated;

grant execute on function public.admin_record_reply_suggestion_event(
  text, text, text
) to authenticated;

commit;
