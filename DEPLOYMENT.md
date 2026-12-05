# Deploying Structura: GitHub → Render (backend) → Vercel (frontend)

```
structura/
├── backend/     Node.js API        → Render   (Root Directory: backend)
├── frontend/    React website      → Vercel   (Root Directory: frontend)
├── DEPLOYMENT.md
└── README.md
```

**How the two connect:** the website calls `/api/...` on its own Vercel address, and Vercel forwards those calls to Render (`frontend/vercel.json`). To the browser it is one website, so login cookies and security tokens work without any extra configuration.

---

## Step 0: Accounts and tools (one time)

| What | Where |
|---|---|
| Git | git-scm.com/downloads (on Windows, install with the default options) |
| GitHub account | github.com |
| Render account | render.com → **Get Started** → **Sign up with GitHub** |
| Vercel account | vercel.com → **Sign Up** → **Continue with GitHub** |
| Supabase project | already created (your database) |

Check that Git works: open a terminal and run `git --version`.

## Step 1: Put the demo data in Supabase (if not done already)

Your Supabase connection is already set in `backend/.env`. Put your database password between the quotes on the `DB_PASSWORD=""` line, then:

```
cd structura/backend
npm install
npm run db:demo
```

You should see `✔ demo data loaded: 8 companies, 12 users`. This only needs doing once. Render uses the same database, so the live site will have this data.

## Step 2: Create the GitHub repository and push the code

1. Go to **github.com/new**.
   - Repository name: `structura`
   - Choose **Private**
   - Do **not** tick "Add a README", ".gitignore" or "license" (the project already has them)
   - Click **Create repository**
2. In a terminal, go to the `structura` folder (the one that contains `backend` and `frontend`) and run:

   ```
   git init
   git add .
   git status
   ```

   Check the `git status` list: it must **not** contain `backend/.env` (that file holds your password). It is excluded by `.gitignore`, so it should not appear.

3. Commit and push. Replace `YOUR-USERNAME` with your GitHub username:

   ```
   git commit -m "Initial commit: Structura"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/structura.git
   git push -u origin main
   ```

   The first push opens a browser window asking you to sign in to GitHub; approve it.

4. Refresh the GitHub page. You should see `backend`, `frontend`, `README.md` and `DEPLOYMENT.md`.

## Step 3: Storage bucket for uploaded files (recommended, 2 minutes)

Render's free plan deletes files saved on the server whenever it restarts. Logos, site photos and receipts should therefore be kept in Supabase Storage. The demo company's logo is recreated automatically, but files your users upload would be lost without this step.

1. Supabase → your project → **Storage** → **New bucket**
   - Name: `structura-private`
   - **Public bucket: OFF** (files are shared through short-lived signed links)
   - Click **Create**
2. Supabase → **Project Settings → API** (in newer dashboards: **Project Settings → API Keys**). Copy:
   - **Project URL**, e.g. `https://jrmiyknqqajhrrlgymju.supabase.co`
   - the **service_role** secret key (click Reveal). Keep it secret and never put it in the frontend.

You will paste these into Render in the next step.

## Step 4: Deploy the backend on Render

1. render.com → **Dashboard** → **New +** → **Web Service**.
2. Choose **Git Provider → GitHub**, allow Render to access the `structura` repository, then select it.
3. Fill in the form:

   | Field | Value |
   |---|---|
   | Name | `structura-api` (this becomes `https://structura-api.onrender.com`; if the name is taken, Render adds letters, so note the exact URL) |
   | Region | **Singapore** (closest to India and to your Supabase region) |
   | Branch | `main` |
   | Root Directory | `backend` |
   | Runtime / Language | `Node` |
   | Build Command | `npm install --include=dev && npm run build` |
   | Start Command | `npm start` |
   | Instance Type | **Free** |

4. Under **Environment Variables**, add each of these. Type values **without quotes** on Render:

   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | `postgresql://postgres.jrmiyknqqajhrrlgymju:[YOUR-PASSWORD]@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true` |
   | `DB_PASSWORD` | your Supabase database password (no quotes) |
   | `APP_URL` | `https://example.vercel.app` for now; you will change it in Step 7 |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY` | `3` |
   | `FILE_SIGNING_SECRET` | click **Generate** |
   | `DUMMY_GATEWAY_SECRET` | click **Generate** |
   | `MFA_ENCRYPTION_KEY` | click **Generate** |
   | `STORAGE_DRIVER` | `supabase` (or `local` if you skipped Step 3) |
   | `SUPABASE_URL` | the Project URL from Step 3 |
   | `SUPABASE_SERVICE_ROLE_KEY` | the service_role key from Step 3 |
   | `SUPABASE_BUCKET` | `structura-private` |

   Node.js 22.12 or newer is required and pinned by `backend/.nvmrc`; nothing to set.

5. Open **Advanced**, set **Health Check Path** to `/api/health`.
6. Click **Create Web Service** (or **Deploy Web Service**). Watch the log. After the build you should see:

   ```
   Structura API listening on http://localhost:10000 (production)
   Database: supabase · PostgreSQL … · role "postgres…"
   ```

   A warning about **BYPASSRLS** is expected for this demo setup. When the status at the top shows **Live**, the backend is running.

7. Test it: open `https://structura-api.onrender.com/api/health` (use your exact Render URL). You should see `{"status":"ok"}`.

## Step 5: Point the frontend at your Render URL

Replace `YOUR-RENDER-SERVICE` with your Render service name in `frontend/vercel.json`. If the Vercel Root Directory is the repository root instead of `frontend`, update the root `vercel.json` too:

```json
{ "source": "/api/:path*", "destination": "https://structura-api.onrender.com/api/:path*" },
```

Keep `/api/:path*` at the end exactly as it is. Save, then push the change:

```
git add frontend/vercel.json vercel.json
git commit -m "Point frontend to Render backend"
git push
```

## Step 6: Deploy the frontend on Vercel

1. vercel.com → **Add New…** → **Project**.
2. Next to the `structura` repository, click **Import**. If it is not listed, click **Adjust GitHub App Permissions** and allow the repository.
3. Configure:

   | Field | Value |
   |---|---|
   | Project Name | `structura` (any name) |
   | Framework Preset | **Vite** (detected automatically) |
   | Root Directory | click **Edit** → choose `frontend` → **Continue** |
   | Build / Output settings | leave as they are (`vercel.json` sets them) |
   | Environment Variables | none needed |

   Setting the Root Directory to `frontend` uses `frontend/vercel.json`. If you leave it at the repository root, the root `vercel.json` builds `frontend` and publishes `frontend/dist`.

4. Click **Deploy**. When it finishes you get an address like `https://structura-abc123.vercel.app`. Copy it; the main one is shown under **Domains** on the project page.

## Step 7: Tell the backend the website address

1. Render → `structura-api` → **Environment**.
2. Edit `APP_URL` and set it to your Vercel address, e.g. `https://structura-abc123.vercel.app` (no trailing slash).
3. Click **Save Changes**. Render redeploys automatically in about a minute.

## Step 8: Open the live site

Open your Vercel address and log in:

| Email | Password | Opens |
|---|---|---|
| owner@skyline.demo | Demo@1234 | Company owner dashboard |
| ravi@skyline.demo | Demo@1234 | Site supervisor app (try it on your phone) |
| owner@structura.app | Structura@2026 | SaaS owner console |

**The first visit after a quiet period can take up to a minute.** Render's free plan puts the backend to sleep after 15 minutes without visits. Before a demo, open `https://<your-render-url>/api/health` once to wake it up.

---

## Updating the live site later

Make your changes, then:

```
git add .
git commit -m "Describe the change"
git push
```

Render and Vercel both redeploy automatically from the `main` branch.

## Troubleshooting

| Problem | Fix |
|---|---|
| Login page loads but login fails or spins | The backend is waking up; wait 30–60 s and retry. Check Render shows **Live**. |
| Login fails with a server error | Render → **Logs**. `password authentication failed` means `DB_PASSWORD` is wrong; re-enter it on Render (no quotes) and save. |
| Every page shows errors right after deploy | `frontend/vercel.json` still says `YOUR-RENDER-SERVICE` or has a wrong URL. Fix it (Step 5) and push. |
| Render build fails with `tsc: not found` | The Build Command must be `npm install --include=dev && npm run build`. |
| Render build fails to find `package.json` | Root Directory must be `backend`. |
| Vercel shows 404 when refreshing a page | The Vercel Root Directory must be `frontend` (Project → Settings → Build and Deployment). |
| Uploaded photos/logos disappear after a while | Storage is still `local`; do Step 3 and set `STORAGE_DRIVER=supabase` on Render. |
| `Supabase storage upload failed: 404` | The bucket name on Render must match the bucket you created (`structura-private`). |
| Pages feel slow | Distance to the database adds delay. A Supabase project in **South Asia (Mumbai)** plus Render **Singapore** is fastest from India. |

## Running locally (unchanged)

```
npm run install:all     # from the structura folder: installs backend and frontend
npm run dev:backend     # terminal 1 → http://localhost:4000
npm run dev:frontend    # terminal 2 → http://localhost:5173
```
