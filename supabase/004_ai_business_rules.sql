-- Orbit Retail — Migration 004: AI Business Rules & Effective Priority Engine
-- Non-destructive, additive, idempotent SQL migration.
-- Prerequisites: supabase/schema.sql, supabase/002_ai_classification.sql, and supabase/003_ai_hardening.sql.
-- Preserves existing ai_category and ai_priority as the original Gemini prediction.
-- Enforces independent field-level admin overrides, mandatory concurrency guards,
-- effective_priority, reason code, rules version, minimal non-PII context snapshot, and review flag.
-- Zero service role key dependency; retains admin-only RLS and zero direct client writes.
-- Do NOT execute automatically; review and run in Supabase SQL Editor.

begin;

-- 1. Add V2 business-rule decision columns to public.ticket_classifications
alter table public.ticket_classifications
  add column if not exists effective_priority text null check (
    effective_priority is null or effective_priority in ('P0', 'P1', 'P2', 'P3')
  );

alter table public.ticket_classifications
  add column if not exists priority_reason_code text null;

alter table public.ticket_classifications
  add column if not exists rules_version text null;

alter table public.ticket_classifications
  add column if not exists context_snapshot jsonb null;

alter table public.ticket_classifications
  add column if not exists review_required boolean not null default false;

alter table public.ticket_classifications
  add column if not exists evaluated_at timestamptz null;

-- 2. Add matching decision audit columns to public.ticket_classification_history
alter table public.ticket_classification_history
  add column if not exists effective_priority text null check (
    effective_priority is null or effective_priority in ('P0', 'P1', 'P2', 'P3')
  );

alter table public.ticket_classification_history
  add column if not exists priority_reason_code text null;

alter table public.ticket_classification_history
  add column if not exists rules_version text null;

alter table public.ticket_classification_history
  add column if not exists decision_reason text null;

alter table public.ticket_classification_history
  add column if not exists review_required boolean not null default false;

-- Widen history event_type constraint to support zero-Gemini reevaluation events
alter table public.ticket_classification_history
  drop constraint if exists ticket_classification_history_event_type_check;

alter table public.ticket_classification_history
  add constraint ticket_classification_history_event_type_check check (
    event_type in (
      'classified',
      'retried',
      'reevaluated',
      'fallback',
      'failed',
      'overridden',
      'override_preserved',
      'stale_ignored'
    )
  );

-- Widen history disposition constraint to record independent field-level override preservation
alter table public.ticket_classification_history
  drop constraint if exists ticket_classification_history_disposition_check;

alter table public.ticket_classification_history
  add constraint ticket_classification_history_disposition_check check (
    disposition is null or disposition in (
      'applied',
      'override_preserved',
      'category_override_preserved',
      'priority_override_preserved',
      'stale_ignored'
    )
  );

-- 3. Backfill effective_priority safely for existing records without altering ai_priority
update public.ticket_classifications
set effective_priority = coalesce(admin_override_priority, ai_priority),
    priority_reason_code = case
      when admin_override_priority is not null then 'ADMIN_OVERRIDE'
      when ai_priority is not null then 'GEMINI_PREDICTION_RETAINED'
      else null
    end
where effective_priority is null
  and (admin_override_priority is not null or ai_priority is not null);

-- 4. Partial indexes for admin triage and escalation review queues
create index if not exists idx_ticket_classifications_effective_priority
  on public.ticket_classifications (effective_priority)
  where effective_priority is not null;

create index if not exists idx_ticket_classifications_review_required
  on public.ticket_classifications (updated_at desc)
  where review_required = true;

-- 5. Hardened atomic admin classification RPC (v3).
-- Enforces:
--   a) public.is_admin() caller check (least-privilege user token; zero service role needed).
--   b) Mandatory concurrency parameters: p_requested_at is ALWAYS required; p_expected_version
--      is REQUIRED whenever an existing classification row is updated (prevents bypassing stale checks).
--   c) Independent field-level admin overrides:
--        - Both overridden: full row preserved ('override_preserved').
--        - Category-only overridden: admin_override_category preserved; priority & rules reevaluated
--          ('category_override_preserved'). Original Gemini prediction stored separately.
--        - Priority-only overridden: admin_override_priority & effective_priority preserved;
--          ai_category/ai_priority/context reevaluated ('priority_override_preserved').
--        - Neither overridden: normal update ('applied').
--   d) Serialized row locking via SELECT ... FOR UPDATE.
create or replace function public.admin_record_ticket_classification_v3(
  p_ticket_id text,
  p_original_customer_category text,
  p_ai_category text,
  p_ai_priority text,
  p_effective_priority text,
  p_priority_reason_code text,
  p_rules_version text,
  p_context_snapshot jsonb,
  p_review_required boolean,
  p_decision_reason text,
  p_evaluated_at timestamptz,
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
  p_event_type text default 'classified',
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
  v_has_cat_override boolean := false;
  v_has_pri_override boolean := false;
  v_next_effective_priority text;
  v_next_reason_code text;
  v_next_decision_reason text;
  v_next_disposition text;
  v_next_status text;
  v_next_review_required boolean;
begin
  if not public.is_admin() then
    raise exception 'Permission denied: administrator access required.' using errcode = '42501';
  end if;

  if p_requested_at is null then
    raise exception 'p_requested_at is required for V3 classification writes.' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tickets where id = p_ticket_id) then
    raise exception 'Ticket % not found.', p_ticket_id using errcode = 'P0002';
  end if;

  if p_effective_priority is not null and p_effective_priority not in ('P0', 'P1', 'P2', 'P3') then
    raise exception 'Invalid effective_priority: %', p_effective_priority using errcode = '22023';
  end if;

  -- Serialize concurrent writes for this ticket row
  select *
  into v_existing
  from public.ticket_classifications
  where ticket_id = p_ticket_id
  for update;

  v_found := found;

  if v_found then
    if p_expected_version is null then
      raise exception 'p_expected_version is required when updating existing classification row for ticket %.', p_ticket_id
        using errcode = '22023';
    end if;

    v_has_cat_override := v_existing.admin_override_category is not null;
    v_has_pri_override := v_existing.admin_override_priority is not null;

    -- Guard 1: Both category and priority overridden — preserve entire row untouched
    if v_has_cat_override and v_has_pri_override then
      insert into public.ticket_classification_history (
        ticket_id,
        event_type,
        disposition,
        classification_source,
        ai_category,
        ai_priority,
        effective_priority,
        priority_reason_code,
        rules_version,
        decision_reason,
        review_required,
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
        v_existing.admin_override_priority,
        'ADMIN_OVERRIDE',
        p_rules_version,
        coalesce(p_decision_reason, 'Admin category and priority overrides preserved.'),
        false,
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

    -- Guard 2: Reject stale / out-of-order writes via mandatory version and timestamp checks
    if v_existing.classification_version <> p_expected_version
       or (v_existing.last_requested_at is not null and p_requested_at < v_existing.last_requested_at)
       or (v_existing.processed_at is not null and p_requested_at < v_existing.processed_at) then
      insert into public.ticket_classification_history (
        ticket_id,
        event_type,
        disposition,
        classification_source,
        ai_category,
        ai_priority,
        effective_priority,
        priority_reason_code,
        rules_version,
        decision_reason,
        review_required,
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
        p_effective_priority,
        p_priority_reason_code,
        p_rules_version,
        coalesce(p_decision_reason, 'Stale or out-of-order classification ignored.'),
        coalesce(p_review_required, false),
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

    -- Independent field-level override evaluation
    if v_has_cat_override and not v_has_pri_override then
      -- Category override preserved; priority & business rules reevaluated
      v_next_effective_priority := p_effective_priority;
      v_next_reason_code := p_priority_reason_code;
      v_next_review_required := coalesce(p_review_required, false);
      v_next_status := 'overridden';
      v_next_disposition := 'category_override_preserved';
      v_next_decision_reason := coalesce(p_decision_reason, '') ||
        case when coalesce(p_decision_reason, '') <> '' then ' ' else '' end ||
        '(Admin category override preserved; priority reevaluated.)';
    elsif v_has_pri_override and not v_has_cat_override then
      -- Priority override preserved; original AI category & context reevaluated
      v_next_effective_priority := v_existing.admin_override_priority;
      v_next_reason_code := 'ADMIN_OVERRIDE';
      v_next_review_required := false;
      v_next_status := 'overridden';
      v_next_disposition := 'priority_override_preserved';
      v_next_decision_reason := coalesce(p_decision_reason, '') ||
        case when coalesce(p_decision_reason, '') <> '' then ' ' else '' end ||
        '(Admin priority override preserved; category reevaluated.)';
    else
      -- No override present
      v_next_effective_priority := p_effective_priority;
      v_next_reason_code := p_priority_reason_code;
      v_next_review_required := coalesce(p_review_required, false);
      v_next_status := p_classification_status;
      v_next_disposition := 'applied';
      v_next_decision_reason := p_decision_reason;
    end if;

    update public.ticket_classifications
    set ai_category = p_ai_category,
        ai_priority = p_ai_priority,
        effective_priority = v_next_effective_priority,
        priority_reason_code = v_next_reason_code,
        rules_version = p_rules_version,
        context_snapshot = p_context_snapshot,
        review_required = v_next_review_required,
        evaluated_at = coalesce(p_evaluated_at, v_now),
        classification_status = v_next_status,
        classification_source = p_classification_source,
        model_name = p_model_name,
        response_model = p_response_model,
        prompt_version = p_prompt_version,
        input_hash = p_input_hash,
        last_requested_at = p_requested_at,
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
    v_next_effective_priority := p_effective_priority;
    v_next_reason_code := p_priority_reason_code;
    v_next_review_required := coalesce(p_review_required, false);
    v_next_disposition := 'applied';
    v_next_decision_reason := p_decision_reason;

    insert into public.ticket_classifications (
      ticket_id,
      original_customer_category,
      ai_category,
      ai_priority,
      effective_priority,
      priority_reason_code,
      rules_version,
      context_snapshot,
      review_required,
      evaluated_at,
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
      v_next_effective_priority,
      v_next_reason_code,
      p_rules_version,
      p_context_snapshot,
      v_next_review_required,
      coalesce(p_evaluated_at, v_now),
      p_classification_status,
      p_classification_source,
      p_model_name,
      p_response_model,
      p_prompt_version,
      p_input_hash,
      p_requested_at,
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
    effective_priority,
    priority_reason_code,
    rules_version,
    decision_reason,
    review_required,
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
    v_next_disposition,
    p_classification_source,
    p_ai_category,
    p_ai_priority,
    v_next_effective_priority,
    v_next_reason_code,
    p_rules_version,
    v_next_decision_reason,
    v_next_review_required,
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

  return v_next_disposition;
end;
$$;

revoke all on function public.admin_record_ticket_classification_v3(
  text, text, text, text, text, text, text, jsonb, boolean, text, timestamptz,
  text, text, text, text, text, text, integer, integer, integer, integer, text, text, integer, timestamptz
) from public, anon;
grant execute on function public.admin_record_ticket_classification_v3(
  text, text, text, text, text, text, text, jsonb, boolean, text, timestamptz,
  text, text, text, text, text, text, integer, integer, integer, integer, text, text, integer, timestamptz
) to authenticated;

-- 6. Update admin_override_ticket_classification with independent field-level handling:
--    - Category-only override preserves existing effective_priority, priority_reason_code, and review_required.
--    - Priority override sets effective_priority, priority_reason_code='ADMIN_OVERRIDE', and review_required=false.
--    - Both cases atomically increment classification_version so delayed AI responses cannot win races.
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
  v_saved_effective_pri text;
  v_saved_reason_code text;
  v_saved_review_required boolean;
  v_history_reason text;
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

  v_history_reason := case
    when v_override_cat is not null and v_override_pri is not null
      then 'Admin category and priority override applied'
    when v_override_pri is not null
      then 'Admin priority override applied'
    else 'Admin category override applied (priority and review state preserved)'
  end;

  insert into public.ticket_classifications (
    ticket_id,
    original_customer_category,
    effective_priority,
    priority_reason_code,
    review_required,
    evaluated_at,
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
    v_override_pri,
    case when v_override_pri is not null then 'ADMIN_OVERRIDE' else null end,
    case when v_override_pri is not null then false else true end,
    case when v_override_pri is not null then v_now else null end,
    'overridden',
    'manual',
    'manual-override',
    'v2.0.0',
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
        -- Only modify effective_priority, priority_reason_code, review_required, evaluated_at when priority is overridden
        effective_priority = case
          when v_override_pri is not null then v_override_pri
          else public.ticket_classifications.effective_priority
        end,
        priority_reason_code = case
          when v_override_pri is not null then 'ADMIN_OVERRIDE'
          else public.ticket_classifications.priority_reason_code
        end,
        review_required = case
          when v_override_pri is not null then false
          else public.ticket_classifications.review_required
        end,
        evaluated_at = case
          when v_override_pri is not null then v_now
          else public.ticket_classifications.evaluated_at
        end,
        override_at = v_now,
        override_user_id = auth.uid(),
        classification_version = public.ticket_classifications.classification_version + 1,
        updated_at = v_now
  returning effective_priority, priority_reason_code, review_required
  into v_saved_effective_pri, v_saved_reason_code, v_saved_review_required;

  insert into public.ticket_classification_history (
    ticket_id,
    event_type,
    disposition,
    classification_source,
    override_category,
    override_priority,
    effective_priority,
    priority_reason_code,
    decision_reason,
    review_required,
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
    v_saved_effective_pri,
    v_saved_reason_code,
    v_history_reason,
    v_saved_review_required,
    auth.uid(),
    v_now
  );
end;
$$;

revoke all on function public.admin_override_ticket_classification(text, text, text) from public, anon;
grant execute on function public.admin_override_ticket_classification(text, text, text) to authenticated;

commit;
