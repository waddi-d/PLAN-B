
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid() and is_admin = true
  );
$$;

grant execute on function public.is_admin() to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles(id, full_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;

create trigger on_auth_user_created
after insert on auth.users
for each row
execute procedure public.handle_new_user();

create table if not exists public.plans (
  id text primary key,
  name text not null,
  amount_ugx integer not null check (amount_ugx > 0),
  duration_days integer not null check (duration_days > 0),
  is_active boolean not null default true
);

insert into public.plans
  (id, name, amount_ugx, duration_days)
values
  ('two_days', '2 Days', 1000, 2),
  ('three_days', '3 Days', 1500, 3),
  ('one_week', '1 Week', 3000, 7)
on conflict (id) do update set
  name = excluded.name,
  amount_ugx = excluded.amount_ugx,
  duration_days = excluded.duration_days;

create table if not exists public.movies (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  genre text,
  description text,
  poster_url text,
  storage_path text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  amount_ugx integer not null,
  currency text not null default 'UGX',
  provider_code text not null check (
    provider_code in ('mtn_momo_ug', 'airtel_money_ug')
  ),
  phone_number text not null,
  merchant_reference text unique,
  internal_reference text unique,
  status text not null default 'pending' check (
    status in ('pending', 'completed', 'failed', 'cancelled')
  ),
  provider_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  status text not null default 'active' check (
    status in ('active', 'expired', 'cancelled')
  ),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists payments_user_idx
on public.payments(user_id, created_at desc);

create index if not exists subscriptions_expiry_idx
on public.subscriptions(expires_at);

alter table public.profiles enable row level security;
alter table public.plans enable row level security;
alter table public.movies enable row level security;
alter table public.payments enable row level security;
alter table public.subscriptions enable row level security;

create policy "users read own profile"
on public.profiles for select to authenticated
using (id = auth.uid());

create policy "admins read profiles"
on public.profiles for select to authenticated
using (public.is_admin());

create policy "plans visible"
on public.plans for select to anon, authenticated
using (is_active);

create policy "published movies visible to signed in users"
on public.movies for select to authenticated
using (is_published);

create policy "admins insert movies"
on public.movies for insert to authenticated
with check (public.is_admin());

create policy "admins update movies"
on public.movies for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy "admins delete movies"
on public.movies for delete to authenticated
using (public.is_admin());

create policy "users read own payments"
on public.payments for select to authenticated
using (user_id = auth.uid());

create policy "users read own subscription"
on public.subscriptions for select to authenticated
using (user_id = auth.uid());

-- Private movie storage bucket
insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'movie-files',
  'movie-files',
  false,
  2147483648,
  array['video/mp4', 'video/webm', 'video/quicktime']
)
on conflict (id) do update set public = false;

create policy "admins upload movie files"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'movie-files' and public.is_admin()
);

create policy "admins update movie files"
on storage.objects for update to authenticated
using (
  bucket_id = 'movie-files' and public.is_admin()
);

create policy "admins delete movie files"
on storage.objects for delete to authenticated
using (
  bucket_id = 'movie-files' and public.is_admin()
);

-- Only the verified payment webhook should call this function.
create or replace function public.apply_verified_movie_payment(
  p_merchant_reference text,
  p_internal_reference text,
  p_provider_code text,
  p_amount integer,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_days integer;
  v_expires timestamptz;
begin
  select *
  into v_payment
  from public.payments
  where merchant_reference = p_merchant_reference
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'payment_not_found');
  end if;

  if v_payment.status = 'completed' then
    return jsonb_build_object('ok', true, 'already_completed', true);
  end if;

  if v_payment.internal_reference is distinct from p_internal_reference
     or v_payment.provider_code <> p_provider_code
     or v_payment.amount_ugx <> p_amount
     or p_currency <> 'UGX' then
    return jsonb_build_object('ok', false, 'reason', 'payment_details_mismatch');
  end if;

  select duration_days
  into v_days
  from public.plans
  where id = v_payment.plan_id and is_active = true;

  if v_days is null then
    return jsonb_build_object('ok', false, 'reason', 'plan_not_found');
  end if;

  update public.payments
  set status = 'completed',
      completed_at = now(),
      provider_message = 'Verified by GovBill callback'
  where id = v_payment.id;

  select greatest(coalesce(expires_at, now()), now())
  into v_expires
  from public.subscriptions
  where user_id = v_payment.user_id;

  if v_expires is null then
    v_expires := now();
  end if;

  v_expires := v_expires + make_interval(days => v_days);

  insert into public.subscriptions (
    user_id, plan_id, status, starts_at, expires_at, updated_at
  )
  values (
    v_payment.user_id,
    v_payment.plan_id,
    'active',
    now(),
    v_expires,
    now()
  )
  on conflict (user_id) do update set
    plan_id = excluded.plan_id,
    status = 'active',
    starts_at = case
      when public.subscriptions.expires_at > now()
      then public.subscriptions.starts_at
      else now()
    end,
    expires_at = excluded.expires_at,
    updated_at = now();

  return jsonb_build_object('ok', true, 'expires_at', v_expires);
end;
$$;

revoke all on function public.apply_verified_movie_payment(
  text, text, text, integer, text
) from public, anon, authenticated;

grant execute on function public.apply_verified_movie_payment(
  text, text, text, integer, text
) to service_role;

-- After registering your account, make it an administrator.
-- Replace the email with your own account email.
-- update public.profiles
-- set is_admin = true
-- where id = (
--   select id from auth.users
--   where email = 'YOUR_ADMIN_EMAIL'
-- );
