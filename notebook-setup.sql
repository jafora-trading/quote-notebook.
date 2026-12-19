-- Run in the Supabase SQL Editor as the project owner.
create table if not exists public.notebook_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  is_admin boolean not null default false
);
alter table public.notebook_profiles enable row level security;
revoke all on public.notebook_profiles from anon, authenticated;
grant select on public.notebook_profiles to authenticated;

create or replace function public.create_notebook_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notebook_profiles(id,email)
  values (new.id,coalesce(new.email,''));
  return new;
end;
$$;
revoke all on function public.create_notebook_profile() from public;
drop trigger if exists notebook_profile_created on auth.users;
create trigger notebook_profile_created after insert on auth.users
for each row execute function public.create_notebook_profile();

create or replace function public.is_notebook_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.notebook_profiles
    where id = auth.uid() and is_admin and status = 'approved');
$$;
revoke all on function public.is_notebook_admin() from public;
grant execute on function public.is_notebook_admin() to authenticated;
drop policy if exists notebook_profile_read on public.notebook_profiles;
create policy notebook_profile_read on public.notebook_profiles for select
to authenticated using (id = auth.uid() or public.is_notebook_admin());

create or replace function public.decide_notebook_request(target_id uuid,new_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_notebook_admin() then
    raise exception 'Administrator access required';
  end if;
  if new_status not in ('approved','rejected') or new_status is null then
    raise exception 'Invalid status';
  end if;
  update public.notebook_profiles set status = new_status
    where id = target_id and not is_admin;
end;
$$;
revoke all on function public.decide_notebook_request(uuid,text) from public;
grant execute on function public.decide_notebook_request(uuid,text) to authenticated;
