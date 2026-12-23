# คู่มือจัดการ Secrets

Enterprise P2 #14 · ใช้คู่กับ [คู่มือ-สำรองและกู้คืน.md](คู่มือ-สำรองและกู้คืน.md) และ [ความเป็นส่วนตัว-PDPA.md](ความเป็นส่วนตัว-PDPA.md)

---

## หลักการ

secret ทุกตัวรับได้ 2 แบบ: ตัวแปรตรง (`TOKEN_ENC_KEY=...`) หรือ **ไฟล์** (`TOKEN_ENC_KEY_FILE=/run/secrets/token_enc_key`) ถ้าตั้งทั้งสองแบบ ระบบใช้ไฟล์ ถ้าอ่านไฟล์ไม่ได้ ระบบจะไม่ยอมเริ่มและแจ้งชื่อตัวแปรที่มีปัญหา

แบบไฟล์ใช้ได้กับทุกที่เก็บโดยไม่ผูกกับผู้ให้บริการใด:

| ที่เก็บ | วิธีส่งไฟล์เข้า container |
|---|---|
| Docker Compose | `docker-compose.secrets.yml` (ไฟล์ใน `./secrets/`) |
| Kubernetes | Secret mount เป็น volume |
| HashiCorp Vault | Vault Agent template เขียนไฟล์ |
| Azure Key Vault | Secrets Store CSI Driver mount เป็นไฟล์ |

ตัวแปรที่รองรับ `_FILE`: `TOKEN_ENC_KEY`, `TOKEN_ENC_KEY_PREV`, `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `REDIS_URL`, `OIDC_CLIENT_SECRET`, `GITLAB_API_TOKEN`, `GITLAB_WEBHOOK_SECRET`, `OPENPROJECT_API_TOKEN`, `TEAMS_WEBHOOK_URL`, `GEMINI_API_KEY`, `AI_CORE_API_KEY`, `METRICS_TOKEN`, `HRPLUS_TOKEN` (รายการเต็มอยู่ที่ `SECRET_ENV_NAMES` ใน `server/src/config.ts`)

## บนเครื่อง UAT/PRD

`scripts/mytask.sh init` สุ่มรหัสฐานข้อมูลและคีย์ให้ แล้วเก็บใน `/opt/mytask/<prd|uat>.env` (อ่านได้เฉพาะเจ้าของ อยู่นอก git) เก็บสำเนา `prd.env` ไว้นอกเครื่องด้วย · ใบรับรอง HTTPS อยู่ที่ `/opt/mytask/certs/`

## ใช้ไฟล์ secret กับ Docker Compose (ทางเลือก)

```powershell
New-Item -ItemType Directory -Force secrets
# เขียน secret ละ 1 ไฟล์ (ห้าม commit — secrets/ อยู่ใน .gitignore)
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.secrets.yml up -d
```

ลบตัวแปรตรงของ secret ที่ย้ายไปเป็นไฟล์แล้วออกจาก `.env` เพื่อไม่ให้ค่าค้างอยู่ใน environment ของ container

## การเชื่อมต่อฐานข้อมูลแบบ TLS

| ตัวแปร | ค่าเริ่ม | ผล |
|---|---|---|
| `DATABASE_SSL` | `false` | เปิด TLS |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | production `true` · dev `false` | ตรวจใบรับรองของเซิร์ฟเวอร์ |
| `DATABASE_SSL_CA_FILE` | — | CA ขององค์กร (PEM) เมื่อตั้งค่านี้ ระบบจะตรวจใบรับรองเสมอ |

Managed PostgreSQL (Azure, AWS RDS, Cloud SQL) ใช้ CA สาธารณะหรือมีไฟล์ CA ให้ดาวน์โหลด ให้ตั้ง `DATABASE_SSL_CA_FILE` เป็นไฟล์นั้น

## หมุนคีย์ `TOKEN_ENC_KEY`

`TOKEN_ENC_KEY` ใช้เข้ารหัส token ที่บันทึกผ่านหน้าเว็บ: OpenProject/GitLab/Teams จากหน้า Integrations (ตาราง `connections`) · API token ของแหล่งข้อมูล HR จากหน้า `/admin/data-integration` (ตาราง `data_sources`) · webhook รายทีมจากหน้า `/teams` (ตาราง `teams`) — `rotate-keys` เข้ารหัสใหม่ครบทั้งสามตาราง

`HRPLUS_TOKEN` (token ดึงวันหยุดจาก HRPlus ใน `.env`) ก็เป็น secret: เก็บใน `.env` หรือ `HRPLUS_TOKEN_FILE` ห้าม commit

1. สร้างคีย์ใหม่ (32 ตัวอักษรขึ้นไป) แล้วตั้งเป็น `TOKEN_ENC_KEY` และย้ายคีย์เดิมไปไว้ที่ `TOKEN_ENC_KEY_PREV`
2. รีสตาร์ต API/worker ระหว่างนี้ระบบยังอ่านค่าเดิมได้ด้วยคีย์เก่า
3. เข้ารหัสใหม่ทั้งหมดด้วยคีย์ใหม่:
   ```powershell
   npm --prefix server run rotate-keys
   ```
   บนเครื่อง UAT/PRD ใช้ `sh scripts/mytask.sh rotate-keys <prd|uat>` ซึ่งรีสตาร์ตให้ด้วย
4. เมื่อผลขึ้น `failed 0` ให้ลบ `TOKEN_ENC_KEY_PREV` แล้วรีสตาร์ต

ทุกแถวถูกเข้ารหัสใหม่ใน transaction เดียว ถ้ามีแถวใดถอดรหัสไม่ได้ จะไม่มีอะไรถูกเปลี่ยนเลย ทุกการหมุนคีย์ที่สำเร็จบันทึก `security.key_rotation` ใน audit log

แนะนำให้หมุนคีย์ปีละครั้ง และทันทีเมื่อสงสัยว่าคีย์รั่ว
