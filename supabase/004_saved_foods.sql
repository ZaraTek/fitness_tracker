-- 004: saved foods ("My foods") for quick re-logging. Safe to re-run.
create table if not exists saved_foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  calories int not null default 0,
  protein numeric not null default 0,
  carbs numeric not null default 0,
  fat numeric not null default 0,
  fiber numeric not null default 0,
  sugar numeric not null default 0,
  sodium numeric not null default 0,
  saturated_fat numeric not null default 0,
  cholesterol numeric not null default 0,
  potassium numeric not null default 0,
  calcium numeric not null default 0,
  iron numeric not null default 0,
  magnesium numeric not null default 0,
  vitamin_c numeric not null default 0,
  vitamin_d numeric not null default 0,
  use_count int not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);
alter table saved_foods enable row level security;
drop policy if exists "own saved foods" on saved_foods;
create policy "own saved foods" on saved_foods
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
