-- ============================================================================
-- VN Excel/CSV Cleaner — Supabase Schema, RLS & Atomic RPCs
-- Paste this entire file into Supabase SQL Editor and click "Run".
-- Safe to re-run (idempotent).
-- ============================================================================

-- 1. Subscriptions table (1 row per user)
create table if not exists public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'FREE' check (plan in ('FREE', 'PRO', 'MAX')),
  expires_at timestamptz,
  pro_used_rows integer not null default 0 check (pro_used_rows >= 0),
  pro_quota integer not null default 10000 check (pro_quota > 0),
  updated_at timestamptz not null default now()
);

-- 2. Payment orders table (created before showing VietQR, completed by SePay webhook)
create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_code text not null unique,
  plan text not null check (plan in ('PRO', 'MAX')),
  expected_amount integer not null check (expected_amount > 0),
  paid_amount integer,
  status text not null default 'pending' check (status in ('pending', 'paid', 'underpaid', 'expired')),
  sepay_tx_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index if not exists idx_payment_orders_user_status
  on public.payment_orders (user_id, status, created_at desc);

-- 3. Strict Row Level Security (clients can only READ their own rows; all writes go through RPCs)
alter table public.subscriptions enable row level security;
alter table public.payment_orders enable row level security;

drop policy if exists "Users read own subscription" on public.subscriptions;
create policy "Users read own subscription"
  on public.subscriptions for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users read own orders" on public.payment_orders;
create policy "Users read own orders"
  on public.payment_orders for select
  to authenticated
  using (auth.uid() = user_id);

-- 4. RPC: Get current authenticated user's effective subscription
create or replace function public.get_my_subscription()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub public.subscriptions%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('plan', 'FREE', 'active', false, 'pro_used_rows', 0, 'pro_quota', 10000, 'expires_at', null);
  end if;

  select * into v_sub from public.subscriptions where user_id = v_uid;

  if not found or v_sub.plan = 'FREE' or v_sub.expires_at is null or v_sub.expires_at <= now() then
    return jsonb_build_object(
      'plan', 'FREE',
      'active', false,
      'pro_used_rows', coalesce(v_sub.pro_used_rows, 0),
      'pro_quota', coalesce(v_sub.pro_quota, 10000),
      'expires_at', v_sub.expires_at
    );
  end if;

  return jsonb_build_object(
    'plan', v_sub.plan,
    'active', true,
    'pro_used_rows', v_sub.pro_used_rows,
    'pro_quota', v_sub.pro_quota,
    'expires_at', v_sub.expires_at
  );
end;
$$;

-- 5. RPC: Create a pending VietQR payment order (server enforces exact price)
create or replace function public.create_payment_order(p_plan text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_plan text := upper(trim(coalesce(p_plan, '')));
  v_amount integer;
  v_code text;
  v_existing public.payment_orders%rowtype;
  v_try integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_plan = 'PRO' then
    v_amount := 49000;
  elsif v_plan = 'MAX' then
    v_amount := 79000;
  else
    raise exception 'Invalid plan: %', p_plan;
  end if;

  -- Reuse recent pending order (< 30 min) for the same user & plan to avoid table spam
  select * into v_existing
  from public.payment_orders
  where user_id = v_uid
    and plan = v_plan
    and status = 'pending'
    and created_at > now() - interval '30 minutes'
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'order_code', v_existing.order_code,
      'plan', v_existing.plan,
      'expected_amount', v_existing.expected_amount,
      'status', v_existing.status
    );
  end if;

  -- Generate unique bank-safe 9-char memo: VNX + 6 uppercase hex chars
  loop
    v_try := v_try + 1;
    v_code := 'VNX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    begin
      insert into public.payment_orders (user_id, order_code, plan, expected_amount, status)
      values (v_uid, v_code, v_plan, v_amount, 'pending');
      exit;
    exception when unique_violation then
      if v_try >= 5 then
        raise exception 'Could not allocate unique order code';
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'order_code', v_code,
    'plan', v_plan,
    'expected_amount', v_amount,
    'status', 'pending'
  );
end;
$$;

-- 6. RPC: Atomically deduct exported rows from an active PRO user's 10,000/month quota
-- Note: Only an integer row count is sent; the user's Excel file never leaves their browser.
create or replace function public.consume_pro_quota(p_rows integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_sub public.subscriptions%rowtype;
  v_remaining integer;
  v_allowed integer;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_rows is null or p_rows < 0 then
    raise exception 'Invalid row count';
  end if;

  select * into v_sub
  from public.subscriptions
  where user_id = v_uid
  for update;

  if not found or v_sub.expires_at is null or v_sub.expires_at <= now() then
    return jsonb_build_object('plan', 'FREE', 'allowed_rows', least(p_rows, 300), 'remaining_rows', 300, 'used_rows', 0);
  end if;

  if v_sub.plan = 'MAX' then
    return jsonb_build_object('plan', 'MAX', 'allowed_rows', p_rows, 'remaining_rows', null, 'used_rows', 0);
  end if;

  v_remaining := greatest(0, v_sub.pro_quota - v_sub.pro_used_rows);
  v_allowed := least(p_rows, v_remaining);

  if v_allowed > 0 then
    update public.subscriptions
    set pro_used_rows = pro_used_rows + v_allowed,
        updated_at = now()
    where user_id = v_uid;
  end if;

  return jsonb_build_object(
    'plan', 'PRO',
    'allowed_rows', v_allowed,
    'remaining_rows', v_remaining - v_allowed,
    'used_rows', v_sub.pro_used_rows + v_allowed
  );
end;
$$;

-- 7. RPC: Process incoming SePay bank transfer (SERVICE_ROLE ONLY — never callable by clients!)
create or replace function public.process_sepay_payment(
  p_tx_id text,
  p_order_code text,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.payment_orders%rowtype;
  v_sub public.subscriptions%rowtype;
  v_new_expiry timestamptz;
begin
  if p_tx_id is null or trim(p_tx_id) = '' then
    raise exception 'Missing transaction id';
  end if;

  -- Idempotency: ignore duplicate webhook deliveries for the same SePay transaction
  if exists (select 1 from public.payment_orders where sepay_tx_id = p_tx_id) then
    return jsonb_build_object('status', 'already_processed');
  end if;

  select * into v_order
  from public.payment_orders
  where order_code = upper(trim(p_order_code))
  for update;

  if not found then
    return jsonb_build_object('status', 'order_not_found');
  end if;

  if v_order.status = 'paid' then
    return jsonb_build_object('status', 'already_paid');
  end if;

  if p_amount < v_order.expected_amount then
    update public.payment_orders
    set status = 'underpaid',
        paid_amount = p_amount,
        sepay_tx_id = p_tx_id
    where id = v_order.id;

    return jsonb_build_object(
      'status', 'underpaid',
      'expected_amount', v_order.expected_amount,
      'paid_amount', p_amount
    );
  end if;

  -- Mark order as paid
  update public.payment_orders
  set status = 'paid',
      paid_amount = p_amount,
      sepay_tx_id = p_tx_id,
      paid_at = now()
  where id = v_order.id;

  -- Upsert subscription:
  -- * Same-plan renewal while active: extend +30 days & reset Pro monthly quota
  -- * New subscription or Pro -> Max upgrade: 30 days from now
  select * into v_sub
  from public.subscriptions
  where user_id = v_order.user_id
  for update;

  if found and v_sub.plan = v_order.plan and v_sub.expires_at is not null and v_sub.expires_at > now() then
    v_new_expiry := v_sub.expires_at + interval '30 days';
  else
    v_new_expiry := now() + interval '30 days';
  end if;

  insert into public.subscriptions (user_id, plan, expires_at, pro_used_rows, pro_quota, updated_at)
  values (v_order.user_id, v_order.plan, v_new_expiry, 0, 10000, now())
  on conflict (user_id) do update
    set plan = excluded.plan,
        expires_at = excluded.expires_at,
        pro_used_rows = 0,
        updated_at = now();

  return jsonb_build_object(
    'status', 'paid',
    'plan', v_order.plan,
    'expires_at', v_new_expiry
  );
end;
$$;

-- Lock down table & RPC privileges explicitly
grant select on public.subscriptions, public.payment_orders to authenticated;

revoke all on function public.get_my_subscription() from public;
grant execute on function public.get_my_subscription() to authenticated;

revoke all on function public.create_payment_order(text) from public;
grant execute on function public.create_payment_order(text) to authenticated;

revoke all on function public.consume_pro_quota(integer) from public;
grant execute on function public.consume_pro_quota(integer) to authenticated;

revoke all on function public.process_sepay_payment(text, text, integer) from public, anon, authenticated;
grant execute on function public.process_sepay_payment(text, text, integer) to service_role;
