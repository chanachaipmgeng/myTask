# Man-day Scorecard

Angular + Syncfusion scoreboard for closed tickets in man-days, with separate Implement / R&D indexes.

NestJS API, PostgreSQL 16, Microsoft Entra ID sign-in, OpenProject (myProject) + GitLab (`mygitplus`) + HRPlus (holidays, leave) sync, MS Teams Webhook/Briefing, AI Copilot, and a menu grouped by purpose with 5 roles. Domain scoring lives in `shared/` so web and server reuse the same rules. Release notes: [CHANGELOG.md](CHANGELOG.md).

เอกสาร:

- คู่มือติดตั้ง · Docker · ซิงก์ · แก้ปัญหา: [docs/คู่มือ.md](docs/คู่มือ.md)
- คู่มือหน้าจอตามบทบาท + ตารางเมนู/สิทธิ์ (§2.1): [docs/คู่มือการใช้งานหน้าจอ.md](docs/คู่มือการใช้งานหน้าจอ.md) · [docs/user-manual.html](docs/user-manual.html)
- ขึ้นระบบจริง: [docs/คู่มือ-ขึ้น-production.md](docs/คู่มือ-ขึ้น-production.md) · Secrets: [docs/คู่มือ-secrets.md](docs/คู่มือ-secrets.md) · สำรองและกู้คืน: [docs/คู่มือ-สำรองและกู้คืน.md](docs/คู่มือ-สำรองและกู้คืน.md)
- เอกสารระบบ (สถาปัตยกรรม · ข้อมูลที่เก็บและที่ดึงสด): [docs/ระบบ.md](docs/ระบบ.md)
- แผนงานต่อ: [docs/แผนงาน.md](docs/แผนงาน.md)
- สำหรับ agent: [AGENTS.md](AGENTS.md)

## Quick start (Docker)

Put the Syncfusion license in `.env` (see `.env.example`), then build and run the full stack:

```powershell
Copy-Item .env.example .env
# set SYNCFUSION_LICENSE=... in .env
npm run docker:up
npm run docker:ps
```

Open **http://localhost:8080**

- Web (nginx) serves the Angular app and proxies `/api` to Nest
- API listens on port 3000 inside the network (also published for debugging)
- Postgres is on host port **5433** · Adminer GUI on **8088**

On **`/login`** everyone signs in with their Microsoft (Entra ID) account (`OIDC_*` in `.env`; first admin via `OIDC_BOOTSTRAP_ADMIN_EMAILS`). On a developer machine `AUTH_DEV_LOGIN=true` adds a small dev sign-in form with role chips; production forces it off. Then open **Integrations (`/integrations`)** to set the OpenProject URL/token and **Sync now**. Setup details: [docs/คู่มือ.md](docs/คู่มือ.md).

`OPENPROJECT_WRITEBACK` defaults to `false`, so nothing is written back to myProject until you turn it on. Tickets are synced every 15 minutes, and opening a ticket reads its latest values from myProject right away.

## Local development (without Docker web/API)

```powershell
npm install
npm --prefix server install
Copy-Item .env.example .env
docker compose up -d db
npm --prefix server run seed
```

Two terminals:

```powershell
npm --prefix server run start   # API http://127.0.0.1:3000
npm start                       # Web  http://127.0.0.1:4200  (proxies /api)
```

## Checks

```powershell
npm run verify                  # scoring rules (IMP-100 / RD-SPIKE = 100)
npm --prefix server run test    # server unit tests
npm run build
npm --prefix server run build
```

## Layout

| Path | Role |
|---|---|
| `shared/domain/` | Pure scoring, capacity, workflow |
| `server/` | NestJS + PostgreSQL + OpenProject sync |
| `src/app/` | Angular 22 UI (Syncfusion Tailwind 3 Dual Theme · Obsidian Dark default) |
| `docker/` | Dockerfiles and nginx for the full stack |
| `docs/คู่มือ.md` | Setup, login, sync, troubleshooting |

Put `SYNCFUSION_LICENSE` in the gitignored `.env` (see `.env.example`). Without it the Syncfusion trial banner stays.
