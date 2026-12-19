create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  email text,
  avatar_url text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own"
  on public.profiles
  for select
  using (auth.uid() = id);

create policy "profiles_insert_own"
  on public.profiles
  for insert
  with check (auth.uid() = id);

create policy "profiles_update_own"
  on public.profiles
  for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, email, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    new.email,
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table if not exists public.trusted_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  device_name text not null,
  device_type text not null check (device_type in ('laptop', 'desktop')),
  device_fingerprint text not null,
  last_ip text,
  last_seen timestamptz not null default now(),
  unique (user_id, device_fingerprint)
);

create index if not exists trusted_devices_user_id_idx
  on public.trusted_devices (user_id);

alter table public.trusted_devices enable row level security;

create policy "trusted_devices_select_own"
  on public.trusted_devices
  for select
  using (auth.uid() = user_id);

create policy "trusted_devices_insert_own"
  on public.trusted_devices
  for insert
  with check (auth.uid() = user_id);

create policy "trusted_devices_update_own"
  on public.trusted_devices
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "trusted_devices_delete_own"
  on public.trusted_devices
  for delete
  using (auth.uid() = user_id);
