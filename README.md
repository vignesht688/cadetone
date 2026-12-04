# NCC OD Form Generator

Face Recognition-Based NCC Registration, Attendance and OD Form Generation System  
**Institution reference:** Sri Ramakrishna College of Arts & Science (Autonomous)

## Core Outputs
1. **Combined OD Form** (`Word .docx` & `PDF`) containing selected cadets who completed both sign-in and sign-out, following the college's form layout.
2. **Event / Session Attendance Report** (`Word .docx` & `PDF`) recording each cadet's sign-in/sign-out timestamps, duration, and verification method.

## Localhost Quick Start (Phases 1–15 Complete)
1. Install backend dependencies:
   ```powershell
   npm --prefix backend install
   ```
2. Provision the initial Super Admin (one-time setup):
   ```powershell
   npm --prefix backend run seed:super-admin -- --email your-admin@srcas.ac.in --password "YourStrongPassword123"
   ```
3. Start the server:
   ```powershell
   npm --prefix backend run dev
   ```
4. Open http://localhost:5000/login.html in Chrome/Edge.
5. Run automated tests (`21/21` passing):
   ```powershell
   npm --prefix backend test
   ```

## Phase 16 — Moving from Localhost to Cloud
When ready to deploy online:
1. **Database & Storage (Supabase):**
   - Create a Supabase project and run [database/schema.sql](database/schema.sql) in the SQL Editor (creates all 9 tables, immutability triggers, RLS policies, and the private `ncc-documents` bucket).
   - Enable email verification in Supabase Auth.
2. **Backend API (Render):**
   - Deploy `backend/` as a Node.js web service (`npm start`, health check `/health`).
   - Set environment variables from [backend/.env.example](backend/.env.example) with strong production secrets (`JWT_SECRET`, `FACE_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_ORIGIN=https://<your-vercel-domain>`).
   - Never expose `SUPABASE_SERVICE_ROLE_KEY` or `FACE_ENCRYPTION_KEY` in `frontend/`.
3. **Frontend (Vercel):**
   - Deploy `frontend/` over HTTPS (required for laptop/mobile camera `getUserMedia` outside `localhost`).
   - Update `API_BASE_URL` in [frontend/js/config.js](frontend/js/config.js) to your Render backend URL.
4. **Optional Python Face Service (`face-service/`):**
   - If switching from the bundled local `@vladmandic/face-api` models to Python/FastAPI, install Python 3.11+ and deploy `face-service/` with `FACE_SERVICE_API_KEY`.
