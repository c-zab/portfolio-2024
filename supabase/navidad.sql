-- Intercambio de regalos · Familia Zabaleta · Navidad 2026 (/navidad).
-- Run once in the portfolio project SQL Editor (https://supabase.com/dashboard/project/upoemmwpwqxhqfpzqmkn).
-- Safe to re-run: tables, functions and the 34 participants are created only if missing.
--
-- The Data API cannot read or write these tables: RLS is on, there are no policies,
-- and anon/authenticated have no grants. The server reads and writes with the service role.
--
-- Each person enters with their own link: https://czab.dev/navidad/<token>.
-- `house` is only used so nobody gives to someone who lives in the same house; it is never shown.

-- ---------------------------------------------------------------------------
-- Participants
-- ---------------------------------------------------------------------------
create table if not exists public.navidad_participants (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  house smallint not null,
  token text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  wishlist text,
  visits integer not null default 0,
  first_visit_at timestamptz,
  last_visit_at timestamptz,
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  constraint navidad_participants_wishlist_len check (wishlist is null or char_length(wishlist) <= 600)
);

-- ---------------------------------------------------------------------------
-- Draw result: one closed chain. position 1 gives to position 2, …, the last gives to position 1.
-- ---------------------------------------------------------------------------
create table if not exists public.navidad_assignments (
  position smallint primary key,
  giver_id uuid not null unique references public.navidad_participants (id) on delete cascade,
  receiver_id uuid not null unique references public.navidad_participants (id) on delete cascade,
  revealed_at timestamptz,
  constraint navidad_assignments_not_self check (giver_id <> receiver_id)
);

-- ---------------------------------------------------------------------------
-- Single-row state: whether the draw happened and how far the party reveal got.
-- ---------------------------------------------------------------------------
create table if not exists public.navidad_state (
  id smallint primary key default 1,
  drawn_at timestamptz,
  revealed_count smallint not null default 0,
  updated_at timestamptz not null default now(),
  constraint navidad_state_single_row check (id = 1)
);

insert into public.navidad_state (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Save a draw atomically, only once. p_order is the chain of participant ids (giver order).
-- Returns false if a draw already exists. Same-house checks are enforced here too.
-- ---------------------------------------------------------------------------
create or replace function public.navidad_save_draw(p_order uuid[])
returns boolean
language plpgsql
set search_path = public
as $$
declare
  n integer := coalesce(array_length(p_order, 1), 0);
  total integer;
  i integer;
  giver uuid;
  receiver uuid;
begin
  perform 1 from navidad_state where id = 1 for update;
  if exists (select 1 from navidad_state where id = 1 and drawn_at is not null) then
    return false;
  end if;

  select count(*) into total from navidad_participants;
  if n <> total or n < 2 or (select count(distinct x) from unnest(p_order) as x) <> n then
    raise exception 'navidad_save_draw: the order must contain every participant exactly once';
  end if;

  for i in 1..n loop
    giver := p_order[i];
    receiver := p_order[(i % n) + 1];
    if (select house from navidad_participants where id = giver)
       = (select house from navidad_participants where id = receiver) then
      raise exception 'navidad_save_draw: same house at position %', i;
    end if;
    insert into navidad_assignments (position, giver_id, receiver_id) values (i, giver, receiver);
  end loop;

  update navidad_state set drawn_at = now(), revealed_count = 0, updated_at = now() where id = 1;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Party reveal: move one step forward. Returns the new revealed_count.
-- ---------------------------------------------------------------------------
create or replace function public.navidad_reveal_next()
returns smallint
language plpgsql
set search_path = public
as $$
declare
  next_count smallint;
begin
  update navidad_state
     set revealed_count = revealed_count + 1, updated_at = now()
   where id = 1
     and drawn_at is not null
     and revealed_count < (select count(*) from navidad_assignments)
  returning revealed_count into next_count;

  if next_count is null then
    select revealed_count into next_count from navidad_state where id = 1;
  else
    update navidad_assignments set revealed_at = now() where position = next_count;
  end if;
  return next_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reset (admin only, from /navidad/admin): deletes the draw and the reveal progress.
-- Participants, their links and their letters stay.
-- ---------------------------------------------------------------------------
create or replace function public.navidad_reset()
returns void
language plpgsql
set search_path = public
as $$
begin
  delete from navidad_assignments where true;
  update navidad_participants set opened_at = null where true;
  update navidad_state set drawn_at = null, revealed_count = 0, updated_at = now() where id = 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Lock everything down: only the server (service role) can touch it.
-- ---------------------------------------------------------------------------
alter table public.navidad_participants enable row level security;
alter table public.navidad_assignments enable row level security;
alter table public.navidad_state enable row level security;

revoke all on table public.navidad_participants from anon, authenticated;
revoke all on table public.navidad_assignments from anon, authenticated;
revoke all on table public.navidad_state from anon, authenticated;
grant select, insert, update, delete on table public.navidad_participants to service_role;
grant select, insert, update, delete on table public.navidad_assignments to service_role;
grant select, insert, update, delete on table public.navidad_state to service_role;

revoke all on function public.navidad_save_draw(uuid[]) from public, anon, authenticated;
revoke all on function public.navidad_reveal_next() from public, anon, authenticated;
revoke all on function public.navidad_reset() from public, anon, authenticated;
grant execute on function public.navidad_save_draw(uuid[]) to service_role;
grant execute on function public.navidad_reveal_next() to service_role;
grant execute on function public.navidad_reset() to service_role;

-- ---------------------------------------------------------------------------
-- The 34 participants. house = the family number (same number = same house).
-- ---------------------------------------------------------------------------
insert into public.navidad_participants (name, house) values
  ('Mami Nelly', 1), ('Ivan', 1),
  ('Juan Carlos', 3), ('Moises', 3), ('Adrian', 3), ('Indira', 3),
  ('Diego', 3), ('Dylan', 3), ('Thiago', 3), ('Megan', 3),
  ('Yamil', 4), ('Estephani', 4), ('Yamile', 4), ('Vlady', 4), ('Mirian', 4), ('Luz', 4),
  ('Luis', 5), ('Faride', 5), ('Paula', 5), ('Lucía', 5), ('Luisito', 5), ('Marina', 5), ('Wara', 5),
  ('Irvin', 6), ('Alondra', 6), ('Daniel', 6), ('Fabiola', 6), ('Rafael', 6), ('Danik', 6),
  ('Oscar', 7), ('Giovana', 7),
  ('Alexandra', 8),
  ('Xavier', 9),
  ('Sebastian', 10)
on conflict (name) do nothing;
