create table if not exists fly_profiles (
  user_id text primary key,
  username text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists fly_profiles_username_uidx on fly_profiles (username);

create table if not exists fly_state (
  user_id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
