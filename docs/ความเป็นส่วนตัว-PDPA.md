# ความเป็นส่วนตัว (PDPA) และการกำกับข้อมูลคะแนน

เอกสารนี้อธิบายมาตรการ Enterprise P0 ข้อ 1, 3 และ 4 ที่อยู่ในโค้ด ได้แก่ คะแนนที่เซิร์ฟเวอร์เป็นผู้บันทึก การคุ้มครองข้อมูลส่วนบุคคล และ audit log ที่แก้ไขไม่ได้  
ส่วนการล็อกอินองค์กรดูที่ [คู่มือ.md § Login](คู่มือ.md) และการสำรองข้อมูลดูที่ [คู่มือ-สำรองและกู้คืน.md](คู่มือ-สำรองและกู้คืน.md)

---

## 1. ข้อมูลส่วนบุคคลที่ระบบเก็บ

| ชุดข้อมูล | ตาราง | ระดับ | ใครเห็น | ระยะเก็บ (ค่าเริ่ม) |
|---|---|---|---|---|
| ตัวตนพนักงาน (ชื่อ อีเมล แผนก ตำแหน่ง รูป) | `people` | ส่วนบุคคล | ทุกคนในขอบเขตทีม | ตลอดการจ้างงาน (ปิด `active` แทนการลบ) |
| คะแนนรายใบงาน | `ticket_scores`, `ticket_score_history` | **ประเมินผลงาน (อ่อนไหว)** | ตัวเอง · lead/manager ในขอบเขต · admin | 5 ปี (`RETENTION_SCORE_HISTORY_DAYS=1825`) |
| คะแนนแช่แข็งรายเดือน/ไตรมาส | `kpi_snapshots` | **ประเมินผลงาน (อ่อนไหว)** | เหมือนข้างบน | ตามนโยบาย HR |
| คำขอทบทวนคะแนน | `ticket_disputes` | ประเมินผลงาน | ผู้ขอ · lead · admin | ตามนโยบาย HR |
| วันลา | `employee_leaves` | ส่วนบุคคล | ตัวเอง · lead · admin | ตามนโยบาย HR |
| Audit log | `audit_log` | บันทึกการใช้งาน | admin | 5 ปี (ขั้นต่ำ 365 วัน) |
| ความเห็นผู้ใช้ | `user_feedback` | ส่วนบุคคล | admin | 2 ปีหลังปิดเรื่อง |
| ประวัติซิงก์ | `sync_runs` | ปฏิบัติการ | admin | 180 วัน |

---

## 2. คะแนนที่เซิร์ฟเวอร์เป็นผู้บันทึก (Score Ledger)

- เซิร์ฟเวอร์คำนวณคะแนนทุกใบด้วย `shared/domain/scoring.ts` ชุดเดียวกับหน้าเว็บ แล้วเก็บใน `ticket_scores` พร้อม
  - `formula_version` (ค่าคงที่ `FORMULA_VERSION` ใน `shared/domain/score-ledger.ts`)
  - `rubric_version` (ลายนิ้วมือของ rubric ทั้งชุด เปลี่ยนเองเมื่อแก้พารามิเตอร์ใดก็ตาม)
- ทุกครั้งที่คะแนนของใบงานเปลี่ยน หรือสูตร/rubric เปลี่ยน จะเพิ่มแถวใน `ticket_score_history` (แก้หรือลบไม่ได้ ยกเว้นงาน retention)
- รอบคำนวณ: ตอนเปิดเซิร์ฟเวอร์ และทุก 5 นาทีเมื่อใบงานหรือ rubric เปลี่ยน (`ScoreLedgerService`, ใช้ advisory lock กันหลายเครื่องคำนวณซ้อน)
- KPI snapshot ใช้ rubric ชุดเดียวกับหน้าเว็บแล้ว และบันทึก `formula_version` / `rubric_version` ไว้ในแต่ละแถว
- **เมื่อแก้สูตรใน `scoring.ts`**: รัน `npm run verify` และเพิ่มเลข `FORMULA_VERSION` ระบบจะคำนวณใหม่ทั้งหมดและบันทึกประวัติเหตุผล `:version`

| API | สิทธิ์ | ใช้ทำอะไร |
|---|---|---|
| `GET /api/scores/meta` | ทุกคน | เวอร์ชันสูตร/rubric ปัจจุบัน จำนวนใบ เวลาคำนวณล่าสุด |
| `GET /api/scores/tickets?personId=` | ตัวเอง · lead ในขอบเขต · admin | คะแนนทางการรายใบ (ดูของคนอื่นจะถูกบันทึกใน audit) |
| `GET /api/scores/history/:ticketId` | ผู้ที่เห็นใบงานนั้น | ประวัติคะแนนของใบงาน |
| `POST /api/scores/recompute` | admin | สั่งคำนวณใหม่ทันที |

หน้าเว็บยังคำนวณคะแนนสดเพื่อแสดงผลเหมือนเดิม และใช้ rubric map ชุดเดียวกับเซิร์ฟเวอร์ (`rubricMap`) ตัวเลขจึงตรงกัน ส่วนตัวเลขที่ใช้อ้างอิงอย่างเป็นทางการคือข้อมูลใน `ticket_scores` และ `kpi_snapshots`

---

## 3. มาตรการ PDPA

### 3.1 ข้อมูลที่ส่งให้ AI

| ตัวแปร | ค่าเริ่ม | ผล |
|---|---|---|
| `AI_MASK_PERSONAL_DATA` | `true` | ก่อนส่งข้อความให้ AI ทุกเส้นทาง (ai-core และ Gemini) ระบบแทนชื่อเล่น ชื่อจริง อีเมล และ GitLab username ด้วยรหัส `บุคคล-NN` แล้วแปลงกลับในคำตอบ ส่วน AI Coach 1-on-1 ใช้รหัส `พนักงาน-A` |
| `AI_ALLOW_EXTERNAL_PROVIDER` | dev `true` · **production `false`** | production เรียก Gemini สาธารณะโดยตรงไม่ได้ ต้องผ่าน ai-core ขององค์กร (`AI_CORE_*`) หรือใช้คำตอบแบบ rule-based |

ข้อจำกัด: การ mask ทำได้เฉพาะชื่อที่อยู่ในตาราง `people` ถ้าผู้ใช้พิมพ์ชื่อคนนอกระบบลงในช่องแชตเอง ข้อความนั้นจะถูกส่งออกไปตามที่พิมพ์

### 3.2 บันทึกการเข้าถึงคะแนน

- เมื่อมีคนดูคะแนนของคนอื่นผ่าน `/api/scores/*` หรือ `/api/kpi-snapshots` ระบบเขียน `privacy.score_view` ลง audit log พร้อมรายชื่อคนที่ถูกดู (`detail.personIds`)
- หน้าเว็บโหลดคะแนนทางการจาก `GET /api/scores/totals` ทุกครั้งที่โหลดใบงาน การเปิดตารางคะแนนทีมจึงถูกบันทึกด้วย
- พนักงานดูได้ว่าใครเปิดดูคะแนนของตนที่หน้า **พื้นที่ของฉัน → ความเป็นส่วนตัวของฉัน** (`/me/privacy`) หรือ `GET /api/privacy/access-log` (admin ระบุ `?personId=` ได้)
- ข้อจำกัด: ข้อมูลใบงานดิบใน `/api/bootstrap/tickets` (ไม่ใช่คะแนน) ยังไม่ถูกบันทึกรายคน

### 3.3 สิทธิ์ของเจ้าของข้อมูล

- ปุ่ม **ดาวน์โหลดข้อมูลของฉัน** ในหน้า `/me/privacy` (หรือ `GET /api/privacy/me/export`) ส่งออกข้อมูลทั้งหมดของผู้ใช้ที่ล็อกอินอยู่เป็น JSON (โปรไฟล์ ใบงาน คะแนน snapshot dispute วันลา และการกระทำของตนใน audit) และบันทึก `privacy.export`
- คำขอแก้ไขหรือลบข้อมูล: ให้ admin ปิด `active` ของพนักงาน ระบบจะตัด session ทันที ข้อมูลคะแนนเก็บต่อตามระยะในตารางข้อ 1

### 3.4 ระยะเวลาเก็บ (Retention)

`RetentionService` รันทุกวัน 04:15 (หรือสั่งเองที่ `POST /api/privacy/retention/run`, admin)

| ตัวแปร | ค่าเริ่ม (วัน) | หมายเหตุ |
|---|---|---|
| `RETENTION_AUDIT_DAYS` | 1825 | ต่ำกว่า 365 จะถูกปฏิเสธ · `0` = ไม่ลบ |
| `RETENTION_SCORE_HISTORY_DAYS` | 1825 | |
| `RETENTION_SYNC_RUNS_DAYS` | 180 | ไม่ลบรอบที่กำลังรัน |
| `RETENTION_FEEDBACK_DAYS` | 730 | ลบเฉพาะเรื่องที่ปิดแล้ว |

### 3.5 ข้อความแจ้งพนักงาน (ตัวอย่างให้ HR/DPO ปรับใช้)

> ระบบ Man-day Scorecard เก็บข้อมูลใบงานจาก myProject และ GitLab เพื่อคำนวณคะแนนผลงานรายใบและดัชนีรายเดือนของท่าน ผู้ที่เห็นคะแนนของท่านคือตัวท่าน หัวหน้าทีมในสายบังคับบัญชา และผู้ดูแลระบบ ทุกการเปิดดูคะแนนของผู้อื่นถูกบันทึกและท่านตรวจสอบได้ ระบบไม่ส่งชื่อของท่านให้ผู้ให้บริการ AI ภายนอก ท่านขอสำเนาข้อมูลของตนได้จากเมนูโปรไฟล์ หรือติดต่อ DPO ขององค์กร

---

## 4. Audit log ที่แก้ไขไม่ได้

Migration `019_audit_append_only.sql` และ `028_audit_chain_order.sql`

- ทุกแถวมี `prev_hash` และ `row_hash` (SHA-256) ต่อกันเป็นสาย คำนวณใน trigger ของฐานข้อมูล
- trigger จอง `id` หลังได้ lock แล้วเท่านั้น (028 เอา DEFAULT ของคอลัมน์ออก) ลำดับ `id` จึงตรงกับลำดับในสายเสมอแม้มีการเขียนพร้อมกัน · ก่อน 028 การเขียนที่ชนกันพอดีทำให้สองแถวติดกันต่อสายสลับลำดับ (เช่นแถว 834/835 วันที่ 2026-12-02) ซึ่งแก้ย้อนหลังไม่ได้ `audit_log_verify()` จึงยอมรับเฉพาะรูปแบบคู่สลับนี้ ส่วนการแก้แถวหรือลบแถวกลางสายยังถูกรายงานตามเดิม
- `UPDATE`, `DELETE`, `TRUNCATE` ถูกปฏิเสธทั้งหมด ยกเว้นการลบตามระยะเก็บผ่าน `audit_log_purge_before()` ซึ่งต้องเก็บไว้อย่างน้อย 365 วัน และบันทึกการลบนั้นลงสายด้วย
- ตรวจความสมบูรณ์: หน้า **หลังบ้าน → ธรรมาภิบาลข้อมูล** (`/admin?tab=governance`) ปุ่ม "ตรวจ audit chain", `GET /api/governance/audit/verify` (admin) หรือ SQL `SELECT * FROM audit_log_verify();` (ผลว่าง = สายสมบูรณ์)
- สคริปต์ `scripts/db-restore-drill.sh` ตรวจสายนี้บนไฟล์สำรองทุกครั้งที่ซ้อมกู้

### แยก role ฐานข้อมูลใน production (migration `022_app_role_grants.sql`)

Trigger ป้องกันได้เฉพาะ role ที่ไม่ใช่เจ้าของตาราง (เจ้าของสั่ง `DROP TRIGGER` ได้) จึงใช้ 2 role

| Role | ใช้โดย | สิทธิ์ |
|---|---|---|
| เจ้าของ schema (`POSTGRES_USER` เช่น `manday`) | service `migrate` (`DATABASE_MIGRATION_URL`) และ `db-backup` | สร้าง/แก้ตาราง |
| `manday_app` | `api` และ `worker` (`APP_DATABASE_URL`) | `SELECT/INSERT/UPDATE/DELETE` ทุกตาราง **ยกเว้น** `audit_log` และ `ticket_score_history` ที่ได้แค่ `SELECT/INSERT` · ไม่มี `TRUNCATE` · ไม่ได้เป็นเจ้าของตารางใด |

- การลบตามระยะเก็บของทั้งสองตารางผ่านฟังก์ชัน `SECURITY DEFINER` เท่านั้น: `audit_log_purge_before()` (เก็บอย่างน้อย 365 วัน) และ `ticket_score_history_purge_before()` · สิทธิ์ `EXECUTE` ให้เฉพาะเจ้าของและ `manday_app`
- Migration 022 ไม่ทำอะไรกับสิทธิ์ถ้ายังไม่มี role `manday_app` (ติดตั้งเฉพาะฟังก์ชัน) และตั้ง `ALTER DEFAULT PRIVILEGES` ให้ตารางที่ migration ถัดไปสร้างได้สิทธิ์ตามนี้อัตโนมัติ
- API ไม่รัน migration เองใน production (`RUN_MIGRATIONS_ON_BOOT=false`) จึงไม่ต้องถือสิทธิ์เจ้าของ

ขั้นตอนเปิดใช้ (หลัง `migrate` รันผ่านแล้ว) — รหัสผ่านส่งตอนรัน ไม่เก็บในรีโป

```powershell
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm migrate
Get-Content scripts/db-create-app-role.sql | docker compose exec -T db psql -U manday -d manday -v ON_ERROR_STOP=1 -v app_password="<รหัสผ่านใหม่>"
```

จากนั้นตั้ง `APP_DATABASE_URL=postgres://manday_app:<รหัสผ่าน>@db:5432/manday` ใน `.env` แล้ว `up -d` ใหม่ (ถ้าไม่ตั้ง compose จะใช้ URL ของเจ้าของต่อไป) · รันสคริปต์ซ้ำได้เพื่อเปลี่ยนรหัสผ่าน/ทาสิทธิ์ใหม่ · ตรวจสิทธิ์ด้วย

```sql
SELECT has_table_privilege('manday_app', 'audit_log', 'DELETE');  -- ต้องเป็น false
```

CI (`.github/workflows/ci.yml` job `migrations`) รัน migration บนฐานว่างสองรอบ สร้าง role แล้วตรวจว่า `audit_log_verify()` ว่าง และ `manday_app` ไม่มีสิทธิ์ `UPDATE/DELETE/TRUNCATE` บนสองตารางนี้

ควรส่ง audit log ออกไปยัง SIEM ขององค์กรเพื่อเก็บสำเนานอกฐานข้อมูลด้วย
