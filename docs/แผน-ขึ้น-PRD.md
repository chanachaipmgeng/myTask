# แผนเตรียมขึ้น Production ครั้งแรก (UX/UI + คู่มือ)

ตรวจเมื่อ 13 ธ.ค. 2026 จากโค้ดสาขา `main` (ถึง `7a95e53`) · ตรวจแบบอ่านโค้ด + เทียบเอกสาร ยังไม่ได้เปิดหน้าจอจริงรอบนี้
ต่อจาก [ตรวจ-UX-2026-12.md](./ตรวจ-UX-2026-12.md) (รอบหน้าจอจริงล่าสุด 9 ธ.ค.)

## คำตัดสิน: ยังไม่ดีครบทุกจุด

- **ไม่พบบั๊กที่บล็อกการใช้งาน** — กฎหลักของโปรเจกต์ผ่านเกือบทั้งหมด (OnPush ครบทุก component, ไม่มี `[(value)]`, ไม่มี `<input type="date">`, ไม่มี `console.log`/TODO, ไม่มีสี lime/sage, รูปมี alt ครบ, ปุ่มไอคอนมี aria-label ครบ)
- **แต่ยังไม่พร้อมขึ้น** เพราะ 3 เรื่อง:
  1. **ของเหลือจากโหมดทดสอบที่ผู้ใช้จริงจะเห็น** — คำว่า「โหมดจำลอง」「โหมดไฟล์ตัวอย่าง」ใน 8 จุด และปุ่ม Dev login ภาษาอังกฤษในหน้าแอดมิน
  2. **งานหลัง 9 ธ.ค. ยังไม่ผ่านการตรวจหน้าจอจริง** (Entra-only login, ปฏิทินวันหยุด, ข้อมูล HR/วันลา, ภาพรวมโปรเจกต์ myProject, chart drill-down, ปุ่ม wrapper, รวมคิวเข้างานรอจัด)
  3. **คู่มือไม่มีงานหลัง 9 ธ.ค. เลย** ภาพหน้าจอ/HTML/PDF ยังโชว์ปุ่ม GitLab SSO และหน้า `/work/queue` ที่ไม่มีแล้ว และ**ยังไม่มีคู่มือขั้นตอนขึ้น production (runbook)**

---

## 1. ผลตรวจ UX/UI

### 1.1 ต้องแก้ก่อนขึ้น (P1)

| # | เรื่อง | จุด |
|---|---|---|
| U1 | ข้อความ「โหมดจำลอง」ที่ผู้ใช้เห็น | `my-privacy.html:50`, `my-privacy.ts:75`, `snapshot-check.ts:197`, `admin.html:859`, `teams.html:31`, `ticket-detail-dialog.ts:631`, `scorecard.service.ts:1436` |
| U2 | `/mygit` ยังมี「โหมดไฟล์ตัวอย่าง」และปุ่ม「ซิงก์จากไฟล์ตัวอย่าง」(ตกหล่นจากการถอด sample mode `5857473`) | `mygit.html:6, 41, 269, 291, 296` |
| U3 | การ์ด「สลับสิทธิ์ทดสอบ」ปุ่ม `Dev login` / `Logout` ภาษาอังกฤษ — ต้องซ่อนเมื่อ `AUTH_DEV_LOGIN=false` (ตรวจยืนยัน) และแปลเป็นไทย | `admin.html:767-786` |
| U4 | ป้าย「Staging R&D」บน AppBar — ยืนยันว่าไม่โผล่บน production (`OPENPROJECT_TEAM_STAGING` ปิด) | `app.html:443-445` |
| U5 | `app.scss` 35,333 B ห่างเพดาน error 36 kB แค่ 0.7 kB — ย้ายคลาสร่วมไป `src/styles.scss` ก่อนมีใครเพิ่มสไตล์แล้ว build พัง | `app.scss` |
| U6 | คำต้องห้ามตาม AGENTS.md | 「คอขวด」`teams.html:76` · 「DoD Gate」`login.html:149` · 「งานรอจัด (Backlog)」`navigation.ts:96`, `my-workspace.ts:538`, `tickets.ts:582` |
| U7 | `:hover transform` บนปุ่ม AppBar (ผิดกฎชัด) | `app.scss:1060-1066` · `styles.scss:362` (`.e-badge:hover`) |

### 1.2 ควรแก้ก่อนขึ้นถ้าทัน (P2)

| # | เรื่อง | จุด |
|---|---|---|
| U8 | หัวข้อ/ป้ายภาษาอังกฤษ ~45 จุด — เช่น "Alert Rules", "MASTER REGISTRY", "Root Cause", "AI Radar", "Contribution", "PAUSED", "Story points", "MD MANDATE", "Target Score / Base MD / Focus Hours", "Senior/Junior", placeholder "Songkran Festival Day" | `admin.html:637-655`, `admin-master-data.html:6`, `analytics.html:192`, `cockpit.html:362`, `work-board.html:67,202`, `work-summary.html:45`, `admin-rubrics.html:599-751`, `admin-holidays.html:197` ฯลฯ |
| U9 | หน้าไม่มีสถานะโหลด/ว่าง/ผิดพลาด | `ai-tracking`, `time-audit`, `work-list`, `work-backlog`, `people-board`, `schedule`, `work-summary`, `my-workspace` · ไม่มี error state: `cockpit`, `snapshot-check`, `disputes` · `@for` ไม่มี `@empty`: `integrations.html` (16 ลูป), `project-detail.html` (18 ลูป) |
| U10 | แท็บ Workspace ทีมเป็นปุ่ม segmented (สลับ `e-primary`/`e-flat`) แทน `.hub-underline-tab` | `team-workspace-shell.html:20-30`, `work-list.html:70` |
| U11 | ปุ่มจริงที่แต่งเองไม่ใช่ `app-sf-button` | `login.html:287`「ซิงค์รายชื่อพนักงานจาก myProject」 |
| U12 | แถวคลิกได้แต่ใช้คีย์บอร์ดไม่ได้ | `my-workspace.html:362` (`.me-insight-row`) |

### 1.3 แก้หลังขึ้นได้ (P3 — หนี้ทางเทคนิค)

- `admin-rubrics.html` ฟอร์มทำมือทั้งหน้า: `<select>` 3, `<textarea>` 1, `<input>` ~40, drawer เป็น `<div>` fixed เอง, กล่อง `rounded-xl border` 47 จุด → ย้ายเป็น `app-sf-*` + `app-sf-dialog` + `app-section-card`
- `<ejs-sidebar>` ใน `ticket-detail-dialog.html:4` และ `ejs-speechtotext` 3 จุด ไม่ผ่าน wrapper
- checkbox ดิบ `admin.html:452-512`, `person-dashboard.html:628,655`
- สี hex ฝังตรง ~450 จุด (มากสุด `login.scss`, `cockpit.scss`, `ecosystem-hub`, `app.scss`) → ย้ายเป็นโทเคน
- ป้ายฟิลด์ myProject ภาษาอังกฤษใน drawer (Receipt, Reply, Policy, Test Failed…) — **ต้องตัดสินใจ**: คงไว้ให้ตรง myProject หรือแปลพร้อม tooltip ชื่อเดิม

---

## 2. ผลตรวจคู่มือ

### 2.1 งานหลัง 9 ธ.ค. ที่ไม่มีในคู่มือใดเลย

| ฟีเจอร์ | commit |
|---|---|
| ล็อกอิน Entra ID อย่างเดียว · ถอด GitLab SSO · หน้า login production | `9f039a2`, `3b7be13` |
| ปฏิทินวันหยุดจาก HRPlus (`/admin/holidays`) + วันทำการข้ามวันหยุดบริษัท | `d2f3f22`, `8095fed` |
| เชื่อมต่อข้อมูล HR + ซิงก์วันลา (`/admin/data-integration`) | `86e401e` |
| การ์ดภาพรวมโปรเจกต์จาก myProject + แก้ไขจากการ์ด | `d97d2af`, `1d65efb` |
| กดกราฟทุกตัว → รายการใบงาน (drill-down) · กราฟประเภทใบงาน | `1a35b96`, `5bb0fc0` |
| เปลี่ยน Programmer / ผู้รับผิดชอบจาก drawer | `9ef33b9` |
| รวมคิวจ่ายงานเข้างานรอจัด (`/work/queue` → `/work/backlog?assign=unassigned`) · สลับของฉัน/ทีมในปฏิทินและ Git | `5a014cc` |
| ตารางเริ่ม 15 แถว · dialog เต็มจอบนมือถือ | `e597e39` |

### 2.2 ของเก่าที่ผิดแล้ว (ต้องลบ/แก้)

- **GitLab SSO / Dev Quick Login / Persona card**: `คู่มือ.md` L44, L156-167, L264 · `user-manual-screens.html` (3 จุด), `user-manual.html` (1) · `คู่มือหน้าจอ-ฉบับละเอียด.md` L125 · `คู่มือโฟลว์…` L39 · `checklist-ทดสอบมือ.md` L7, L32, L244 · README L32 · `คู่มือ-สำรองและกู้คืน.md` L25
- **`/work/queue` เป็นหน้าแยก**: ~25 จุดใน 5 ไฟล์ + ภาพ `work-queue.webp`, `work-backlog-assign.webp`
- **ตารางเส้นทาง/สิทธิ์ 3 ระดับ**: `คู่มือ.md` L329-364, L474-488 (ปัจจุบัน 5 ระดับ ทุกสิทธิ์เข้า `/me`) · `คู่มือการใช้งานหน้าจอ.md` L138-153
- **「เปลี่ยนผู้รับทำที่ myProject」**: `คู่มือ.md` L651, `คู่มือการใช้งานหน้าจอ.md` L446, L475 (ตอนนี้ทำจาก drawer ได้)
- **「วันทำการข้ามเสาร์-อาทิตย์」** (ตอนนี้ข้ามวันหยุดบริษัทด้วย): `คู่มือ.md` L755, `คู่มือโฟลว์…` L107, L279, `คู่มือการให้คะแนน…ฉบับย่อ` L125
- **โหมดจำลอง / `/quality/mockup`**: `คู่มือ.md` L889, `คู่มือโฟลว์…` L65-66, ฉบับละเอียด D8 (L975-979)
- **`walkthrough.md` ล้าสมัยทั้งไฟล์** (ลบแล้ว 13 ธ.ค.) (seed, persona, ไฟล์ตัวอย่าง, `/queue`, GitLab OAuth)
- **รูปเสีย**: `คู่มือการให้คะแนน…ฉบับย่อ.md` อ้าง `images/diagrams/06-scoring-and-6track-formula.png` ที่ไม่มีไฟล์
- **README** ยังเขียน「7-Hub」(ปัจจุบัน 8) · **CHANGELOG** หยุดที่ v2.2.0 (24 พ.ย.) และยังพูดถึงปุ่ม「ดูในมุม Member」ที่เอาออกแล้ว

### 2.3 env ที่ไม่มีในคู่มือ

- `HRPLUS_URL`, `HRPLUS_TOKEN`, `HRPLUS_HOLIDAY_SYNC_CRON`, `HRPLUS_LEAVE_SYNC_CRON`
- `OIDC_SCOPES`, `OIDC_CALLBACK_URL`, `OIDC_DISPLAY_NAME`, `SESSION_DAYS`, `PORT`, `DB_POOL_MAX`, `RUN_MIGRATIONS_ON_BOOT`
- `คู่มือ-secrets.md`: รายการ `_FILE` ขาด `HRPLUS_TOKEN` · การหมุนคีย์ต้องเข้ารหัส token ใน `data_sources` ใหม่ด้วย
- `OAUTH_CALLBACK_URL` ใน `.env.example` ไม่มีโค้ดอ่านแล้ว (ของเหลือ GitLab OAuth) → ลบ

### 2.4 ปัญหาโครงสร้างเอกสาร

เมนู/hub ถูกเขียนซ้ำ 4 ที่ (`คู่มือ.md`, คู่มือการใช้งานหน้าจอ, ฉบับละเอียด, checklist) · 「มีอะไรใหม่」ซ้ำ 3 ที่ · สูตร 100 คะแนนซ้ำ 4 ที่ — เริ่มไม่ตรงกันแล้ว

---

## 3. แผนงาน

ลำดับ: แก้โค้ดก่อน → ตรวจหน้าจอจริง → แคปจอใหม่ → อัปเดตคู่มือ → ซ้อมขึ้น → ขึ้นจริง
(แคปจอต้องหลังแก้ UI ไม่งั้นต้องแคปซ้ำ)

### Phase A — แก้ UI ก่อนขึ้น ✅ ทำแล้ว 13 ธ.ค. 2026

1. ~~U1–U2~~ ข้อความ「โหมดจำลอง」เปลี่ยนเป็น「เชื่อมต่อเซิร์ฟเวอร์ไม่ได้」/「ยังไม่ได้ตั้งค่า」· ลบปุ่มซิงก์จากไฟล์ตัวอย่างใน `/mygit`
   - **บั๊กที่พบเพิ่ม**: ซิงก์ myProject ใน `/quality/tickets` ถ้า API ล้มจะกลืน error แล้วนำเข้า**ใบงานตัวอย่าง**จาก `/fixtures/myproject-tickets.json` แทน → ตอนนี้แสดง error จริง
   - **บั๊กที่พบเพิ่ม (server)**: สร้าง branch จากใบงานตอนยังไม่ตั้งค่า GitLab จะเขียน branch ปลอม (URL `mygitplus.example`) ลงฐานข้อมูล → ตอนนี้ตอบ error
   - Ping SLA / แช่แข็ง snapshot ตอนเชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ไม่แจ้ง「สำเร็จ」ปลอมแล้ว
2. ~~U3~~ การ์ด Dev login ซ่อนตาม `AUTH_DEV_LOGIN` อยู่แล้ว — แปลปุ่มเป็นไทย · ~~U4~~ ป้าย Staging โผล่เฉพาะ `OPENPROJECT_TEAM_STAGING=rd` (ค่าเริ่ม `all`) — แปลเป็น「เฉพาะทีม R&D」
3. ~~U5~~ `app.scss` 35.3 → 31.0 kB (ลบสไตล์ที่ `app.html` ไม่ใช้แล้ว 13 คลาส) · ผล build ไม่มี budget warning · ไม่ย้ายไป `styles.scss` เพราะ specificity เปลี่ยนแล้วเสี่ยงเลย์เอาต์เพี้ยน
4. ~~U6–U7~~ แก้คำต้องห้าม (คอขวด, DoD Gate, งานรอจัด (Backlog)) · ลบ hover transform ปุ่ม AppBar และ badge
5. ~~U8~~ แปลป้ายอังกฤษ ~20 จุดที่ชัด (ยังเหลือป้ายฟิลด์ myProject ใน drawer, Senior/Mid/Junior, แท็กไลน์หน้า login — รอตัดสินใจ)
6. U9: ตรวจแล้วส่วนใหญ่เป็น false positive (`project-detail` มี `@if/@else` ครบ) → ให้ Phase B ตรวจบนหน้าจอจริง · ~~U10~~ แท็บ Workspace ทีมเปลี่ยนเป็น `.hub-underline-tab` · U11 คงไว้ (ปุ่มหน้า login แต่งตามธีมหน้า) · ~~U12~~ แถวความเสี่ยงใน `/me` กดด้วยคีย์บอร์ดได้
7. ~~ลบ `OAUTH_CALLBACK_URL`~~ · ลบ import ที่ไม่ได้ใช้ 4 จุด (คำเตือน NG8113)

### Phase B — ตรวจหน้าจอจริงรอบสุดท้าย ✅ ทำแล้ว 13 ธ.ค. 2026

ผลอยู่ใน [ตรวจ-UX-2026-12.md](./ตรวจ-UX-2026-12.md) หมวด「รอบก่อนขึ้น production」— 438 ภาพ · console error 0 · request ล้มเหลว 0 · overflow แก้แล้วเหลือ 0

1. ~~อัปเดตสคริปต์~~ `ux-audit.mjs` / `capture_all_screens.mjs` (เอา `/work/queue` ออก · เพิ่มวันหยุด, ข้อมูล HR, งานรอจัดแบบยังไม่มีผู้รับ, drill-down, ฟอร์มแก้โปรเจกต์)
2. ~~รันบน Docker~~ admin + member × 3 ขนาดจอ × 2 ธีม
3. ~~แก้ที่พบ~~: ปุ่มหัวหน้าในหน้า `/people/:id` ล้นจอบน Tablet (`hero-band__actions` ย่อไม่ได้) · แถววันหยุดเล็กเกินบนมือถือ
4. **ค้าง → ย้ายไปเรื่องที่ต้องตัดสินใจ**: ช่อง「คำอธิบายสถานะ」ในฟอร์มแก้โปรเจกต์แสดง HTML ดิบ
5. **ยังไม่ได้ตรวจ**: สิทธิ์ lead · heatmap Git โหมดมืด · วันหยุดบน `/team/schedule` · editor Programmer ใน drawer — ทำตอนซ้อมบน staging (Phase D)

### Phase C — อัปเดตคู่มือ ✅ ทำแล้ว 13 ธ.ค. 2026

> ผล: ตารางเมนู/สิทธิ์อยู่ที่เดียวใน `คู่มือการใช้งานหน้าจอ.md` §2.1 · 「มีอะไรใหม่」ย้ายไป `CHANGELOG.md` (v3.0.0, v2.4.0, v2.3.0) · แก้คู่มือครบ 10 ไฟล์ + `ระบบ.md` / `flow-การทำงาน.md` · แคปจอใหม่ (ตรวจ 292 ภาพ: ล้นจอ 0 · console error 0 · คำขอล้มเหลว 0) + build HTML/PDF ใหม่ · ระหว่างทางแก้โค้ด 4 จุด: เมนู「คิวจ่ายงาน & AI Match」เปิดชิป「ยังไม่มีผู้รับ」, Manager เห็นปุ่มอนุมัติขอทบทวนคะแนน (ตรงกับ API), ป้ายแหล่งข้อมูล `/team/time` ไม่เขียนว่า「ข้อมูลตัวอย่าง」แล้ว, สคริปต์แคปจอเข้าเป็น member ผ่าน dev API · เลขเวอร์ชัน **v3.0.0** (ตัดสินใจ 13 ธ.ค. 2026)


1. **ลดการซ้ำก่อน**: ให้ `คู่มือการใช้งานหน้าจอ.md` เป็นที่เดียวของตารางเมนู/สิทธิ์ 5 ระดับ ที่อื่นลิงก์มา · 「มีอะไรใหม่」ย้ายไป `CHANGELOG.md` ที่เดียว
2. **`คู่มือ.md`** (ติดตั้ง/ผู้ดูแล): เขียนส่วนล็อกอินใหม่ (Entra เท่านั้น, dev login เฉพาะเครื่องนักพัฒนา) · ลบตารางเส้นทางเก่า L329-364 แทนด้วยลิงก์ · เพิ่มส่วน HRPlus (วันหยุด + วันลา) · เติม env ใน §2.3 · ตัวอย่าง `.env` production ให้ครบ `OIDC_*`, `HRPLUS_*`, `POSTGRES_PASSWORD`, `APP_DATABASE_URL`
3. **`คู่มือการใช้งานหน้าจอ.md`** (แยกบทบาท — แหล่งของ PDF): ลบ `/work/queue` · เพิ่ม §5 วันหยุด/ข้อมูล HR/แมปรหัสพนักงาน · §3.5 drawer เปลี่ยน Programmer/ผู้รับ · §4.5 การ์ดภาพรวม myProject · หัวข้อ drill-down และกราฟประเภทใบงาน · สลับของฉัน/ทีม
4. **`คู่มือหน้าจอ-ฉบับละเอียด.md`**: เพิ่มหน้าจอ E17 `/admin/holidays`, E18 `/admin/data-integration` · แก้ E9, C6, C7 (คิว → งานรอจัด), C9, A7/C10 · ลบ D8 · หมายเหตุ dev login ใน `/admin`
5. **คู่มือโฟลว์ / การให้คะแนนฉบับย่อ**: วันทำการข้ามวันหยุดบริษัท · HRPlus เป็นระบบที่เชื่อม · ตรรกะเสนอ Estimate (`size-suggest.ts`) · ลบ mockup/Dry-Run · แก้รูปเสีย
6. **`checklist-ทดสอบมือ.md`**: ลบ dev login/GitLab SSO · เพิ่มเคส ซิงก์วันหยุด, ซิงก์วันลา, drill-down, เปลี่ยน Programmer, แก้โปรเจกต์, member ไม่เห็นคะแนนเพื่อนใน `/team`
7. **`walkthrough.md`**: ✅ ลบแล้ว (ล้าสมัยทั้งไฟล์ · ตัดสินใจ 13 ธ.ค. 2026)
8. **`คู่มือ-secrets.md`** / **`คู่มือ-สำรองและกู้คืน.md`**: ตาม §2.3 · เพิ่มการ rollback แอป (pin image/version; migration เดินหน้าอย่างเดียว → rollback = restore DB)
9. **README** (8 hub, ไม่มี persona/GitLab OAuth) · **CHANGELOG** ลง v2.3 → v3.0.0 (ตัดสินเลขเวอร์ชัน)
10. แคปจอใหม่ทั้งชุดหลัง Phase A แล้ว build HTML/PDF ใหม่ (`scripts/build-manual-pdf.mjs`) · ตรวจว่าไม่มีคำ `GitLab SSO`, `work/queue`, `โหมดจำลอง`, `persona` เหลือใน `docs/` (`Select-String`)

### Phase D — Runbook ขึ้น production (เอกสารใหม่ `docs/คู่มือ-ขึ้น-production.md` · ~0.5 วัน + ซ้อม)

> สถานะ 13 ธ.ค. 2026: **runbook เสร็จ** · web ใช้ image `manday-web:${MANDAY_TAG}` แล้ว (ย้อนเวอร์ชันด้วยตัวแปรเดียว) · ซ้อมในเครื่องแล้ว: `config` ของ prod + secrets ถูกต้อง (dev login ปิด, เปิดพอร์ตเฉพาะ web) และ restore drill ผ่าน (9 วินาที) · **ยังต้องทำ:** ซ้อมเต็มบน staging ตาราง §10 ของ runbook (Entra จริง, `manday_app`, ซิงก์ครั้งแรก, rollback) และตรวจรายการค้างข้อ 5


1. เตรียมเครื่อง: Docker Compose ≥ 2.24 · `docker-compose.yml` + `docker-compose.prod.yml` + `docker-compose.secrets.yml`
2. env บังคับ: `APP_URL` (https), `POSTGRES_PASSWORD`, `TOKEN_ENC_KEY` (หรือ `_FILE`), `APP_DATABASE_URL` (role `manday_app` จาก `scripts/db-create-app-role.sql`), `SYNCFUSION_LICENSE`, `OPENPROJECT_*`, `HRPLUS_*`, `TEAMS_WEBHOOK_URL` · ยืนยัน `AUTH_DEV_LOGIN=false`, `OPENPROJECT_WRITEBACK=false`, `DISABLE_AUTO_SEED=true`
3. ลงทะเบียนแอป Entra ID: redirect URI, scopes, `OIDC_ALLOWED_EMAIL_DOMAINS`
4. แอดมินคนแรก: `OIDC_BOOTSTRAP_ADMIN_EMAILS` — บันทึกพฤติกรรมที่ยังไม่มีในเอกสาร: ถ้าไม่พบคนที่อีเมลตรง ระบบสร้างแอดมิน `sso-<user>` ให้ (`auth.service.ts` ~L132)
5. migrate (service `migrate` รันครั้งเดียว ถึง 034) → api + worker
6. ลำดับซิงก์ครั้งแรก: ผู้ใช้ myProject → ใบงาน OpenProject → โปรเจกต์ (`/admin/projects`) → วันหยุด → ข้อมูล HR/วันลา → GitLab · ตั้ง `base_access` role 98/00/10/11 = member ที่ `/admin/master-data` (Enterprise ข้อ 6)
7. Smoke หลังขึ้น (แทน e2e ที่ใช้ dev login ไม่ได้บน prod): `/api/health` · ล็อกอิน Entra 3 สิทธิ์ · `/me` · บอร์ด · drawer · `/admin/snapshot-check` ผ่าน 4 ด่าน · backup รอบแรกสำเร็จ
8. Rollback: pin tag image · restore จาก `db-backup` · ขั้นตอนซ้อม (`scripts/db-restore-drill.sh`)
9. ซ้อมทั้งหมดบน staging 1 รอบก่อน

### Phase E — หลังขึ้น

- Pilot 1–2 ทีมแบบดูอย่างเดียวก่อนผูกคะแนนกับการประเมินจริง (Enterprise ข้อ 5)
- เก็บหนี้ P3 (admin-rubrics, สี hex, wrapper ที่เหลือ)
- งานค้างเดิม: ส่ง audit log ไป SIEM, OpenTelemetry เต็มรูป

---

## 4. เรื่องที่ต้องตัดสินใจ

1. ป้ายฟิลด์ myProject ใน drawer (Receipt, Reply, Policy, Test Failed…) — คงภาษาอังกฤษให้ตรง myProject หรือแปลไทย + tooltip ชื่อเดิม
2. ฟอร์ม dev login ในหน้า `/login` — คงไว้ (ซ่อนเมื่อปิด env, ใช้กับ e2e) หรือลบออกจาก bundle production
3. ~~เลขเวอร์ชันของการขึ้นครั้งแรก~~ → **v3.0.0** (ล็อกอินเปลี่ยนเป็น Entra-only)
4. ~~`walkthrough.md` — ลบ หรือเขียนใหม่~~ → ลบแล้ว
5. ช่อง「คำอธิบายสถานะ」ในฟอร์มแก้โปรเจกต์ myProject เป็น HTML — ใช้ตัวแก้ rich text (`app-sf-*` RichTextEditor) หรือให้แก้ที่ myProject แล้วแสดงแบบอ่านอย่างเดียว
