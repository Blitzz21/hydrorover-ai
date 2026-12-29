-- HydroRover dashboard database (Supabase / PostgreSQL).
-- Every user gets their own farm. Row-level security keeps each user's farm, rover and results private:
-- a signed-in user can only see rows whose farm_id is their own farm.
-- The rover itself never signs in: it sends its farm's rover key, which the server checks (service role).
-- Nothing is seeded: a new account starts with an empty farm and no data.

-- ───────── profiles: one per auth user ─────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  -- answer to the location-sharing agreement: '' (not asked yet), 'Accepted' or 'Declined'
  location_consent text not null default '' check (location_consent in ('', 'Accepted', 'Declined')),
  location_consent_at timestamptz,
  created_at timestamptz not null default now()
);

-- ───────── farms: exactly one per user ─────────
create table public.farms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 120),

  -- farm pin (only from the owner's shared location) and its address
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  country text not null default '', region text not null default '', province text not null default '',
  city text not null default '', barangay text not null default '',

  -- map plan: the rover's loop (up to 5 points) and the lettuce stops on it; sent to the rover after "Done"
  loop jsonb not null default '[]'::jsonb,
  stops jsonb not null default '[]'::jsonb,
  plan_done boolean not null default false,
  map_updated_at timestamptz,

  -- route and scanning
  station_count int not null default 24 check (station_count between 1 and 1000),
  stops_per_row int not null default 8 check (stops_per_row between 1 and 50),
  station_spacing_cm int not null default 30 check (station_spacing_cm between 5 and 100),
  scan_sides text not null default 'Both' check (scan_sides in ('Left', 'Right', 'Both')),
  scan_interval_seconds int not null default 4 check (scan_interval_seconds between 1 and 120),
  obstacle_check boolean not null default true,
  obstacle_stop_cm int not null default 25 check (obstacle_stop_cm between 5 and 200),
  obstacle_wait_seconds int not null default 10 check (obstacle_wait_seconds between 1 and 120),
  max_speed numeric(4, 2) not null default 0.6 check (max_speed between 0.1 and 2.0),
  default_mode text not null default 'Autonomous' check (default_mode in ('Autonomous', 'Manual')),

  -- dashboard preferences
  camera_stream_url text not null default '' check (char_length(camera_stream_url) <= 500),
  operator_name text not null default '' check (char_length(operator_name) <= 80),
  alert_notifications boolean not null default true,
  critical_only boolean not null default false,

  -- the rover's key: only a SHA-256 hash is stored; the key itself is shown once when generated
  rover_key_hash text unique,
  rover_key_hint text not null default '',
  rover_key_created_at timestamptz,

  created_at timestamptz not null default now()
);

-- ───────── live rover state: one row per farm, written only by the server ─────────
create table public.rover_state (
  farm_id uuid primary key references public.farms (id) on delete cascade,
  last_seen_at timestamptz,                 -- last telemetry; "online" means seen within the last few seconds
  state jsonb not null default '{}'::jsonb, -- latest readings (battery, GPS, mission progress, link …)
  next_command_id bigint not null default 0,
  estop_cmd bigint not null default 0,      -- ids of the last command that changed these, so a late report can't undo a button press
  manual_cmd bigint not null default 0,
  pause_cmd bigint not null default 0,
  low_battery_alerted boolean not null default false,
  lost_alerted boolean not null default false,
  last_stored_stops int not null default -1,
  last_gps_at timestamptz,
  updated_at timestamptz not null default now()
);

-- ───────── commands waiting for the rover ─────────
create table public.rover_commands (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  type text not null,
  data jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
create index rover_commands_farm_id on public.rover_commands (farm_id, id);

-- ───────── navigation log (what the rover and the dashboard did) ─────────
create table public.rover_events (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  at timestamptz not null default now(),
  title text not null check (char_length(title) <= 120),
  message text not null default '' check (char_length(message) <= 400),
  severity text not null default 'Info' check (severity in ('Info', 'Warning', 'Critical'))
);
create index rover_events_farm_at on public.rover_events (farm_id, at desc);

-- ───────── missions ─────────
create table public.missions (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  name text not null default 'Lettuce scan',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  plants_scanned int not null default 0,
  healthy_count int not null default 0,
  diseased_count int not null default 0,
  status text not null default 'Running' check (status in ('Queued', 'Running', 'Paused', 'Completed', 'Stopped', 'Aborted')),
  notes text not null default ''
);
create index missions_farm_started on public.missions (farm_id, started_at desc);

-- ───────── AI results ─────────
create table public.detections (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  mission_id bigint references public.missions (id) on delete set null,
  plant_id text not null check (char_length(plant_id) <= 60),
  station text not null check (char_length(station) <= 60),
  side text not null default '' check (side in ('', 'left', 'right')),
  result text not null check (result in ('Healthy', 'VisibleSymptoms')),
  disease text not null default 'Unknown' check (disease in ('None', 'Tipburn', 'DownyMildew', 'BacterialLeafSpot', 'NutrientDeficiency', 'Unknown')),
  confidence real not null default 0 check (confidence between 0 and 1),
  healthy_confidence real not null default 0,
  symptom_confidence real not null default 0,
  condition text not null default '',
  condition_name text not null default '',
  condition_group text not null default '',
  needs_review boolean not null default false,
  model_version text not null default '',
  top jsonb,
  image_path text not null default '',      -- photo in the private "rover-photos" storage bucket
  image_url text not null default '',       -- or a photo hosted elsewhere
  notes text not null default '' check (char_length(notes) <= 1000),
  reviewed boolean not null default false,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index detections_farm_captured on public.detections (farm_id, captured_at desc);

-- ───────── alerts ─────────
create table public.alerts (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  title text not null check (char_length(title) <= 120),
  message text not null default '' check (char_length(message) <= 600),
  severity text not null default 'Info' check (severity in ('Info', 'Warning', 'Critical')),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index alerts_farm_created on public.alerts (farm_id, created_at desc);

-- ───────── GPS trail ─────────
create table public.gps_readings (
  id bigint generated always as identity primary key,
  farm_id uuid not null references public.farms (id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  recorded_at timestamptz not null default now()
);
create index gps_readings_farm_recorded on public.gps_readings (farm_id, recorded_at desc);

-- ───────── new user: profile + empty farm + rover state ─────────
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare fid uuid;
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'display_name', ''), 80));
  insert into public.farms (owner_id) values (new.id) returning id into fid;
  insert into public.rover_state (farm_id) values (fid);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- The signed-in user's farm.
create function public.my_farm_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.farms where owner_id = auth.uid()
$$;

-- ───────── row-level security ─────────
alter table public.profiles enable row level security;
alter table public.farms enable row level security;
alter table public.rover_state enable row level security;
alter table public.rover_commands enable row level security;
alter table public.rover_events enable row level security;
alter table public.missions enable row level security;
alter table public.detections enable row level security;
alter table public.alerts enable row level security;
alter table public.gps_readings enable row level security;

create policy "own profile: read" on public.profiles for select using (id = auth.uid());
create policy "own profile: update" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "own farm: read" on public.farms for select using (owner_id = auth.uid());
-- Farm changes go through the dashboard server, which checks them and sends the new settings to the rover.

-- Live state, commands, events and missions are written by the server (service role) only.
create policy "own rover state: read" on public.rover_state for select using (farm_id = public.my_farm_id());
create policy "own commands: read" on public.rover_commands for select using (farm_id = public.my_farm_id());
create policy "own events: read" on public.rover_events for select using (farm_id = public.my_farm_id());
create policy "own missions: read" on public.missions for select using (farm_id = public.my_farm_id());
create policy "own gps: read" on public.gps_readings for select using (farm_id = public.my_farm_id());

-- Detections: the owner can read, mark reviewed / add notes, and delete. New ones come from the rover.
create policy "own detections: read" on public.detections for select using (farm_id = public.my_farm_id());
create policy "own detections: update" on public.detections for update using (farm_id = public.my_farm_id()) with check (farm_id = public.my_farm_id());
create policy "own detections: delete" on public.detections for delete using (farm_id = public.my_farm_id());

create policy "own alerts: read" on public.alerts for select using (farm_id = public.my_farm_id());
create policy "own alerts: update" on public.alerts for update using (farm_id = public.my_farm_id()) with check (farm_id = public.my_farm_id());
create policy "own alerts: delete" on public.alerts for delete using (farm_id = public.my_farm_id());

-- Browser writes are limited to these columns; everything else goes through the server.
revoke insert, update, delete on public.farms from anon, authenticated;
-- Detections: only the review fields are editable from the browser.
revoke insert, update on public.detections from anon, authenticated;
grant update (reviewed, notes) on public.detections to authenticated;
revoke insert, update on public.alerts from anon, authenticated;
grant update (is_read) on public.alerts to authenticated;
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, location_consent, location_consent_at) on public.profiles to authenticated;

-- ───────── photos: private bucket, one folder per farm (farm_id/raw|healthy|defective/...) ─────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rover-photos', 'rover-photos', false, 15728640, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "own photos: read" on storage.objects for select
  using (bucket_id = 'rover-photos' and (storage.foldername(name))[1] = public.my_farm_id()::text);
create policy "own photos: upload" on storage.objects for insert
  with check (bucket_id = 'rover-photos' and (storage.foldername(name))[1] = public.my_farm_id()::text);
create policy "own photos: move" on storage.objects for update
  using (bucket_id = 'rover-photos' and (storage.foldername(name))[1] = public.my_farm_id()::text)
  with check (bucket_id = 'rover-photos' and (storage.foldername(name))[1] = public.my_farm_id()::text);
create policy "own photos: delete" on storage.objects for delete
  using (bucket_id = 'rover-photos' and (storage.foldername(name))[1] = public.my_farm_id()::text);

-- ───────── live updates in the dashboard ─────────
alter publication supabase_realtime add table public.rover_state, public.rover_events, public.missions,
  public.detections, public.alerts, public.farms, public.profiles;
