# HydroRover dashboard (Next.js + Supabase)

The online dashboard for HydroRover. Each account gets its own farm: its own map, settings, rover key, photos,
detections, missions and alerts. Nobody can see another farm's data (Supabase row-level security).

The dashboard starts **empty**. Data only appears when a real rover sends it.

| Part | What it uses |
|---|---|
| Pages and API | Next.js 16 (App Router), React 19, TypeScript |
| Login, database, photos, live updates | Supabase (Auth, Postgres, Storage, Realtime) |
| Hosting | Vercel (or any Node host) |

## 1. Create the Supabase project

1. Sign in at https://supabase.com and create a project (any region close to the farm).
2. Open **SQL Editor → New query**, paste each file from [`supabase/migrations/`](supabase/migrations/) in order
   (oldest first: `20261229000000_init.sql`, then `20261230000000_detection_boxes.sql`) and press **Run** for each.
   This makes the tables, the security rules, the private `rover-photos` bucket and the live-update feed.
   A new farm is created automatically for every new account.
3. **Authentication → URL Configuration**
   - Site URL: your dashboard address (`http://localhost:3000` while testing, later the Vercel address).
   - Redirect URLs: add `http://localhost:3000/auth/confirm` and `https://<your-site>/auth/confirm`.
4. **Authentication → Sign In / Providers → Email**: keep "Confirm email" on. New users get a link, which
   lands on `/auth/confirm` and signs them in.
5. **Project Settings → API**: copy the Project URL, the `anon` public key and the `service_role` key.

## 2. Run it on your computer

Create `dashboard/.env.local` (git ignores it; never commit it):

```
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
SUPABASE_SERVICE_ROLE_KEY=<service_role key>
ROVER_OFFLINE_AFTER_SECONDS=10
NEXT_PUBLIC_ROVER_OFFLINE_AFTER_SECONDS=10
```

```
cd dashboard
npm install
npm run dev
```

Open http://localhost:3000, register, confirm the email, and sign in.

The `service_role` key bypasses the security rules. It is only used on the server (rover endpoints, saving farm
settings) and must never be put in a `NEXT_PUBLIC_` variable or sent to anyone.

## 3. Put it online (Vercel)

1. Sign in at https://vercel.com with GitHub and **Add New → Project** → pick this repository.
2. **Root Directory**: `dashboard`. Framework: Next.js (found automatically).
3. **Environment Variables**: add the five lines from `.env.local` above.
4. **Deploy**. Then put the Vercel address in Supabase (step 1.3: Site URL and Redirect URLs).

Every push to `main` deploys again.

## 4. Connect the rover

1. Sign in, open **Settings → Rover key** and press **Create rover key**. The key is shown once; copy it.
   Making a new key turns the old one off.
2. On the Raspberry Pi:

   ```
   export HYDROROVER_API_KEY=<the key>
   python hydrorover_ai.py --camera --send https://<your-site> --plant L-A01-03 --station S03
   ```

The rover sends the key in the `X-Api-Key` header. The key tells the dashboard which farm the rover belongs to.
The dashboard stores only a hash of it. Endpoints are listed in [`../docs/ROVER-PROTOCOL.md`](../docs/ROVER-PROTOCOL.md).

## Folders

| Path | What is in it |
|---|---|
| `src/app/(auth)` | Login and register pages |
| `src/app/(app)` | Dashboard pages: overview, control, location and setup, detections, history, datasets, alerts, settings |
| `src/app/api/rover/*` | Endpoints the rover calls: telemetry, backlog, commands, state |
| `src/app/api/detections*` | Rover detection results and photo upload |
| `src/app/api/farm/*` | Dashboard buttons and saving (actions, settings, map, rover key) |
| `src/app/api/reports/*` | CSV downloads |
| `src/lib/rover.ts` | Rover link rules: commands, E-stop and manual guards, missions, alerts, GPS trail |
| `src/components` | Menu, top bar, live data provider, icons |
| `supabase/migrations` | Database schema and security rules |
| `public/js/farm.js` | Map, globe and route drawing for the location page |

## Checks

```
npx tsc --noEmit
npm run lint
npm run build
```
