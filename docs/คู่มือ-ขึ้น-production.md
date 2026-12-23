# คู่มือขึ้น production (Runbook)

> ใช้กับ **v3.0.0** ขึ้นไป · ขั้นตอนนี้ต้องซ้อมบน staging ให้ผ่านครบ 1 รอบก่อนขึ้นจริง (ดู [§10](#10-ซ้อมบน-staging))
> เอกสารที่เกี่ยวข้อง: [คู่มือ.md](คู่มือ.md) (ติดตั้ง/ตั้งค่า) · [คู่มือ-secrets.md](คู่มือ-secrets.md) · [คู่มือ-สำรองและกู้คืน.md](คู่มือ-สำรองและกู้คืน.md) · [CHANGELOG.md](../CHANGELOG.md)

ทุกคำสั่งในเอกสารนี้รันที่โฟลเดอร์รีโปบนเครื่อง production และใช้ compose 3 ไฟล์ซ้อนกัน ตั้ง alias ไว้ก่อน:

```sh
alias dc='docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.secrets.yml'
```

(ถ้าไม่ใช้ไฟล์ secrets ให้ตัด `-f docker-compose.secrets.yml` ออก แล้วใส่ค่าใน `.env` แทน)

---

## 1. เตรียมเครื่อง

| รายการ | ค่าที่ต้องมี |
|---|---|
| Docker Engine + Compose | Compose **≥ 2.24** (`docker compose version`) — ไฟล์ prod ใช้ `!reset` |
| เครื่อง | Linux x86_64 · RAM ≥ 4 GB · ดิสก์ว่าง ≥ 20 GB (ฐานข้อมูล + `backups/`) |
| HTTPS | ต้องมี reverse proxy ที่ทำ TLS อยู่หน้า `web` (`:8080`) — คุกกี้ session ตั้ง `Secure` เมื่อ `NODE_ENV=production` จึง **ล็อกอินผ่าน http ไม่ได้** · proxy ต้องส่ง `X-Forwarded-Proto` / `X-Forwarded-For` (API ตั้ง `trust proxy 1`) |
| DNS | ชื่อโดเมนจริง เช่น `https://scorecard.myhr.co.th` = ค่า `APP_URL` |
| พอร์ตที่เปิด | เปิดสู่ภายนอกเฉพาะ 443 ของ proxy · ไฟล์ prod ไม่เปิดพอร์ต `db` และ `api` บนเครื่องอยู่แล้ว · Prometheus/Grafana ผูก `127.0.0.1` |
| ออกอินเทอร์เน็ต | API ต้องเรียกได้: myProject (`OPENPROJECT_URL`), GitLab, HRPlus, `login.microsoftonline.com`, webhook ของ Teams |

## 2. ลงทะเบียนแอปใน Microsoft Entra ID

1. Entra admin center → **App registrations → New registration** · ชนิดบัญชี: เฉพาะองค์กรนี้ (single tenant)
2. **Redirect URI** (Web): `${APP_URL}/api/auth/oidc/callback` เช่น `https://scorecard.myhr.co.th/api/auth/oidc/callback` (ถ้าตั้ง `OIDC_CALLBACK_URL` เอง ต้องตรงกันทุกตัวอักษร)
3. **Certificates & secrets → New client secret** · จดค่าไว้ใส่ `OIDC_CLIENT_SECRET` และจดวันหมดอายุลงปฏิทินทีม (secret หมดอายุ = ทุกคนล็อกอินไม่ได้)
4. **API permissions**: Microsoft Graph แบบ delegated `openid`, `profile`, `email` (ค่าเริ่ม `OIDC_SCOPES=openid profile email`)
5. จด **Directory (tenant) ID** และ **Application (client) ID**
   - `OIDC_ISSUER_URL=https://login.microsoftonline.com/<tenant-id>/v2.0`
   - `OIDC_CLIENT_ID=<client-id>`

## 3. ตั้งค่า `.env` และ secrets

คัดลอก `.env.example` เป็น `.env` แล้วกรอก · secret ให้ใส่เป็นไฟล์ใน `./secrets/` (ไฟล์ละค่า, `chmod 600`, ห้าม commit) ตาม [คู่มือ-secrets.md](คู่มือ-secrets.md) · `docker-compose.secrets.yml` ต้องการไฟล์ครบ 4 ไฟล์: `token_enc_key`, `database_url`, `oidc_client_secret`, `metrics_token` (ไฟล์ที่มีค่าจะชนะตัวแปรชื่อเดียวกันใน `.env`) · token อื่น (`OPENPROJECT_API_TOKEN`, `HRPLUS_TOKEN`, …) ใส่ใน `.env` หรือเพิ่มเป็นไฟล์แบบเดียวกันได้

| ตัวแปร | ค่า | บังคับ |
|---|---|---|
| `MANDAY_TAG` | `3.1.0` — แท็ก image ของ api/worker/migrate/web (ใช้ย้อนเวอร์ชัน) | ✅ |
| `APP_URL` | `https://<โดเมนจริง>` (ไม่มี `/` ท้าย) | ✅ compose หยุดถ้าว่าง |
| `POSTGRES_PASSWORD` | รหัสผ่านยาวสุ่ม (owner ของ schema) | ✅ compose หยุดถ้าว่าง |
| `TOKEN_ENC_KEY` / `secrets/token_enc_key` | สุ่ม ≥ 32 ตัวอักษร เช่น `openssl rand -base64 48` · **เก็บสำรองนอกเครื่อง** — หายแล้ว token ที่เข้ารหัสในฐานข้อมูลอ่านไม่ได้ | ✅ API ไม่ขึ้นถ้าไม่มี |
| `secrets/database_url` | เริ่มด้วย owner URL `postgres://manday:<POSTGRES_PASSWORD>@db:5432/manday` แล้วเปลี่ยนเป็น `manday_app` ในขั้น 5.3 | ✅ |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `secrets/oidc_client_secret` | จากขั้น 2 | ✅ |
| `OIDC_ALLOWED_EMAIL_DOMAINS` | `myhr.co.th` | ✅ |
| `OIDC_BOOTSTRAP_ADMIN_EMAILS` | อีเมลแอดมินคนแรก 1–2 คน (คั่นด้วย `,`) | ✅ |
| `SYNCFUSION_LICENSE` | license key (ใช้ตอน build web; ว่าง = มีแถบ trial) | ✅ |
| `OPENPROJECT_URL`, `OPENPROJECT_API_TOKEN` | `https://myprojectplus.myhr.co.th` + token ของบัญชีบริการ | ✅ |
| `OPENPROJECT_WRITEBACK` | **`false`** ตอนขึ้นครั้งแรก — เปิดภายหลังเมื่อทีมตกลงแล้ว (ปุ่มเปลี่ยน Programmer, แก้ custom field, สร้างใบงาน ต้องใช้) | ✅ |
| `OPENPROJECT_TEAM_STAGING` | `rd` = เปิดเฉพาะทีม R&D ช่วงนำร่อง · `all` = ทุกทีม | ✅ ตัดสินก่อนขึ้น |
| `HRPLUS_URL`, `HRPLUS_TOKEN` | ปฏิทินวันหยุด (token ของวันลาตั้งในหน้า `/admin/data-integration` แทน) | แนะนำ |
| `GITLAB_URL`, `GITLAB_API_TOKEN`, `GITLAB_WEBHOOK_SECRET` | `read_api` token · secret ของ webhook | แนะนำ |
| `TEAMS_WEBHOOK_URL` | webhook ช่องแจ้งเตือนกลาง (webhook รายทีมตั้งใน `/teams`) | แนะนำ |
| `METRICS_TOKEN` / `secrets/metrics_token` | ถ้าจะใช้ Prometheus (production ไม่มี token = `/metrics` ตอบ 403) | ไม่บังคับ |

ไฟล์ `docker-compose.prod.yml` บังคับค่าเหล่านี้ให้เองแล้ว ไม่ต้องใส่: `NODE_ENV=production`, `AUTH_DEV_LOGIN=false` (และ API ปิด dev login เองเสมอเมื่อเป็น production), `DISABLE_AUTO_SEED=true`, `RUN_MIGRATIONS_ON_BOOT=false`, `REDIS_URL=redis://redis:6379`

ตรวจก่อนไปต่อ — ต้องไม่มี error และต้องเห็น service ครบ:

```sh
dc config --services     # db db-backup migrate redis api web worker
# ค่าใน service จริง (ย่อหน้า 6 ช่อง) — ต้องได้ false / production / false ทุกชุด (api, worker และ migrate ที่ติดมา)
dc config api worker | grep -E '^ {6}(AUTH_DEV_LOGIN|NODE_ENV|OPENPROJECT_WRITEBACK):'
```

## 4. Build image

```sh
git fetch --tags && git checkout v3.1.0
dc build            # ได้ manday-api:3.1.0 และ manday-web:3.1.0
docker image ls | grep manday
```

## 5. ขึ้นระบบครั้งแรก

### 5.1 เปิด stack

```sh
dc up -d
dc ps                # migrate = Exited (0) · api/web = healthy · worker/redis/db/db-backup = running
dc logs migrate      # ต้องจบที่ migration 034 โดยไม่มี error
```

ลำดับที่ compose ทำให้: `db` → `migrate` (รันครั้งเดียวด้วย owner) → `api` + `worker` → `web` · ถ้า `migrate` ไม่ผ่าน api จะไม่ขึ้น

### 5.2 ตรวจสุขภาพ

```sh
dc exec api node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log)"
curl -sI https://<โดเมน>/ | head -1          # 200
curl -s  https://<โดเมน>/api/health          # ผ่าน proxy
```

### 5.3 เปลี่ยน API ไปใช้ role สิทธิ์ต่ำ `manday_app`

```sh
dc exec -T db psql -U manday -d manday -v ON_ERROR_STOP=1 \
  -v app_password="<รหัสผ่านใหม่ของ manday_app>" < scripts/db-create-app-role.sql
printf 'postgres://manday_app:%s@db:5432/manday' '<รหัสผ่านเดียวกัน>' > secrets/database_url
dc up -d api worker   # migrate ยังใช้ owner ตามเดิม
```

## 6. แอดมินคนแรก (ลำดับสำคัญ)

ระบบรับเฉพาะคนที่มีอยู่ในตารางพนักงานแล้ว (ผูกด้วยอีเมล) — คนที่ไม่มีจะเห็น「บัญชีองค์กรนี้ยังไม่ได้ผูกกับพนักงานในระบบ」 ยกเว้นอีเมลใน `OIDC_BOOTSTRAP_ADMIN_EMAILS` ซึ่งระบบสร้างบัญชี **`sso-<ชื่อหน้าอีเมล>` สิทธิ์ admin** ให้ตอนล็อกอินครั้งแรก

1. **ให้แอดมินคนแรกล็อกอินด้วย Entra ก่อนซิงก์รายชื่อพนักงาน** — ถ้าซิงก์ก่อน ระบบจะพบอีเมลนั้นในรายชื่อและผูกเข้ากับพนักงานที่ซิงก์มา (สิทธิ์ตามข้อมูลที่ซิงก์ ซึ่งอาจเป็น member) แทนการสร้างแอดมิน
   - ถ้าพลาดไปแล้ว: ให้แอดมินอีกคนใน `OIDC_BOOTSTRAP_ADMIN_EMAILS` ที่ยังไม่อยู่ในรายชื่อเข้าก่อน แล้วตั้งสิทธิ์ admin ให้คนแรกที่ `/admin` แท็บ「สิทธิ์ & บทบาท」(ค่าที่แก้มือจะไม่ถูกทับตอนกด「ใช้สิทธิ์ตาม myProject」)
2. เมื่อซิงก์รายชื่อแล้ว (ขั้น 7.1) บัญชี `sso-…` จะถูกจับคู่ด้วยอีเมลเดียวกัน ไม่เกิดบัญชีซ้ำ
3. ตรวจใน audit log ว่ามี `auth.oidc_bootstrap_admin` 1 แถวต่อแอดมิน

## 7. ลำดับซิงก์ครั้งแรก

ทำตามลำดับ รอแต่ละข้อจบก่อน (ดูผลที่ `/integrations` → ประวัติการซิงก์)

| # | ทำที่ | ปุ่ม | ตรวจผล |
|---|---|---|---|
| 1 | `/integrations` | 「ซิงค์รายชื่อพนักงานจาก MyProject」 | จำนวนพนักงานใน `/workspace/people` ตรงกับ myProject |
| 2 | `/admin/master-data` แท็บบทบาท | 「ใช้สิทธิ์ตาม myProject (n คน)」 · ตั้ง role 98/00/10/11 = member | ตรวจสิทธิ์ lead/manager ของหัวหน้าแต่ละทีมให้ถูก |
| 3 | `/integrations` | 「ซิงก์ myProject」 (ใบงาน — รอบแรกนาน) | ไม่มี error ในประวัติ · `/work` มีใบงาน |
| 4 | `/admin/projects` | 「ซิงก์โปรเจกต์จาก myProject」 · เปิด/ปิดโปรเจกต์ + ผูกทีม | โปรเจกต์ที่ใช้งานเปิดครบ |
| 5 | `/admin/holidays` | 「ซิงก์จาก HRPlus」 | วันหยุดปีนี้ครบ (ราว 19 วัน) |
| 6 | `/admin/data-integration` | เพิ่มแหล่งวันลา → ทดสอบ → ซิงก์ · จับคู่รหัสพนักงานที่「รอจับคู่」 | 「รอจับคู่」เหลือ 0 หรือเฉพาะคนที่ไม่ได้ใช้ระบบ |
| 7 | `/integrations` แท็บ GitLab | 「ซิงก์ MR ตอนนี้」 · ตั้ง webhook ของ GitLab ชี้ `${APP_URL}/api/integrations/gitlab/webhook` พร้อม secret | `/mygit` มี MR |
| 8 | `/teams` | ใส่ webhook รายทีม · ทดสอบส่ง | ข้อความเข้า Teams |

หลังจากนี้ `worker` ซิงก์เองตาม cron (myProject ทุก 15 นาที, วันลาทุกวัน 05:30, วันหยุดวันที่ 1 ของเดือน 04:00, สำรองข้อมูลทุกชั่วโมง)

## 8. Smoke test หลังขึ้น

ทำด้วยบัญชีจริง (ใช้ e2e อัตโนมัติไม่ได้เพราะ production ไม่มี dev login):

- [ ] `/api/health` ตอบ ok ผ่านโดเมนจริง
- [ ] ล็อกอิน Entra ได้ 3 สิทธิ์: admin, lead, member · ทุกคนเข้า `/me` ก่อน · เมนูตรงตาราง [คู่มือการใช้งานหน้าจอ §2.1](คู่มือการใช้งานหน้าจอ.md#21-เมนูและสิทธิ์ตามบทบาท)
- [ ] อีเมลนอกโดเมน / คนที่ไม่อยู่ในรายชื่อ ถูกปฏิเสธด้วยข้อความภาษาไทย
- [ ] `/login` ไม่มีฟอร์มนักพัฒนาและชิปบทบาท
- [ ] `/work/board` แสดงการ์ด · เปิด drawer ใบงานได้ · **ห้ามลากการ์ดทดสอบบนบอร์ดจริง** (writeback ปิดอยู่ก็ไม่ควรลอง)
- [ ] member ไม่เห็นคะแนนเพื่อนบน `/team`
- [ ] `/admin/snapshot-check` ผ่าน 4/4 ด่านสำหรับงวดปัจจุบัน
- [ ] Ping SLA / แจ้งเตือนเข้า Teams ช่องทดสอบ
- [ ] `ls backups/last/` มีไฟล์สำรองรอบแรก (ภายใน 1 ชั่วโมง) แล้วรัน `sh scripts/db-restore-drill.sh` ผ่าน (exit 0, ขึ้น `DRILL PASSED`) — อ้างอิง: ข้อมูลขนาดเครื่องพัฒนา (216 คน · 23,959 ใบ · ไฟล์ 5.8 MB) กู้เสร็จใน 9 วินาที
- [ ] `dc logs --since 1h api worker | grep -i error` ไม่มี error ซ้ำ ๆ

## 9. ย้อนเวอร์ชัน (rollback)

ก่อนขึ้นทุกครั้งให้จด `MANDAY_TAG` เดิมและชื่อไฟล์สำรองล่าสุด · image เวอร์ชันก่อนต้องยังอยู่ในเครื่อง (`docker image ls | grep manday`)

- **ไม่มี migration ใหม่** (`git diff --stat <tag เดิม> <tag ใหม่> -- server/migrations` ว่าง): ตั้ง `MANDAY_TAG=<tag เดิม>` ใน `.env` แล้ว `dc up -d`
- **มี migration ใหม่**: migration รันไปข้างหน้าอย่างเดียว ต้องกู้ฐานข้อมูลจากไฟล์ที่สำรอง **ก่อนขึ้น** แล้วเปิดด้วย tag เดิม — ทำตาม [คู่มือ-สำรองและกู้คืน.md](คู่มือ-สำรองและกู้คืน.md) หัวข้อ「กู้ระบบจริง」และ「ย้อนเวอร์ชันแอป」 · ข้อมูลที่เกิดหลังเวลาสำรองหาย ยกเว้นใบงานที่ซิงก์จาก myProject ใหม่ได้

ขึ้นเวอร์ชันถัดไป: `git checkout <tag ใหม่>` → ตั้ง `MANDAY_TAG` → `dc build` → สำรองด้วยมือ `dc exec db-backup /backup.sh` → `dc up -d` → smoke test §8

## 10. ซ้อมบน staging

ทำ §1–§9 ครบบนเครื่อง staging (โดเมน staging + app registration แยก หรือ redirect URI เพิ่ม) ใช้ `OPENPROJECT_WRITEBACK=false` เสมอ แล้วจดผลลงตาราง:

| ขั้น | ผล | เวลาที่ใช้ | หมายเหตุ |
|---|---|---|---|
| §3 `dc config` ผ่าน | | | |
| §5 migrate ถึง 034 + healthy | | | |
| §5.3 สลับเป็น `manday_app` แล้ว API ยังทำงาน | | | |
| §6 แอดมินคนแรกได้ `sso-…` สิทธิ์ admin | | | |
| §7 ซิงก์ครบ 8 ขั้น | | | รอบแรกของใบงานใช้กี่นาที |
| §8 smoke ครบทุกข้อ | | | |
| §9 rollback ไป tag ก่อนหน้าแล้วกลับมา | | | |
| restore drill | | | |

ระหว่างซ้อมให้ตรวจเรื่องที่ยังไม่เคยตรวจบนจอจริงด้วย:

- [ ] มุมมอง **lead** ทุกเมนูใน §2.1 (รอบตรวจ UX ใช้แค่ admin กับ member)
- [ ] heatmap Git ในธีมมืด · วันหยุดบริษัทบน `/team/schedule`
- [ ] ตัวแก้ Programmer ใน drawer (ต้องเปิด writeback — ทดสอบเฉพาะ staging ที่ชี้ myProject ทดสอบ)
- [ ] กดชิ้นกราฟโดนัทแล้วเปิดรายการใบงาน
- [ ] ช่อง「คำอธิบายสถานะ」ในฟอร์มแก้โปรเจกต์ยังแสดง HTML ดิบ — ตัดสินว่าจะปล่อยแบบนี้ (คู่มือเตือนไว้แล้ว) หรือแก้ก่อนขึ้น
