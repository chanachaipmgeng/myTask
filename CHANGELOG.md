# บันทึกการเปลี่ยนแปลง (Changelog)

การเปลี่ยนแปลงทั้งหมดของโครงการ **myTask (Man-day Scorecard)** จะถูกบันทึกไว้ในเอกสารนี้ โดยอ้างอิงตามมาตรฐาน [Semantic Versioning](https://semver.org/).

---

## ยังไม่ออกเวอร์ชัน

### แก้ไข
- **วันที่ปิดไม่เลื่อนไปเป็นวันที่แก้ล่าสุด** — เดิมใบที่ปิดแล้วและถูกอ่านซ้ำตอนซิงก์อาจได้วันที่ปิดผิด ซึ่งกระทบเดือนที่นับคะแนน · เพิ่มคำสั่ง `fix-closed-dates` แก้ใบที่ผิดไปแล้ว (ดู `docs/คู่มือ.md`)
- **ซิงก์ myProject บันทึกเฉพาะใบที่เปลี่ยน** — เดิมเขียนซ้ำทุกใบที่อ่าน และอาจย้อนค่าที่แก้ใน myTask

### เอาออก
- หน้า ชิ้นส่วนหน้าจอ ฟังก์ชัน และสคริปต์ที่ไม่มีที่เรียก
- คู่มือ Syncfusion สำหรับ AI (`.claude/skills`, `.agents/skills`) และ `skills-lock.json` ไม่อยู่ใน git แล้ว ไฟล์ในเครื่องยังใช้ได้ · **ก่อน pull ในโฟลเดอร์อื่นให้สำรองสองโฟลเดอร์นี้ไว้ก่อน** เพราะ git จะลบไฟล์ให้

---

## [v3.0.0] - 2026-12-13 — ขึ้น production ครั้งแรก

เวอร์ชันหลัก (major) เพราะการเข้าระบบเปลี่ยนเป็น Entra ID อย่างเดียว · รวมงานหลัง v2.4.0 ตั้งแต่ 8–13 ธ.ค. 2026 (PR #77–#106 และ commit เตรียม production)

### ฟีเจอร์ใหม่
- **ปฏิทินวันหยุด `/admin/holidays`** — ซิงก์วันหยุดบริษัทจาก HRPlus (`HRPLUS_URL`, `HRPLUS_TOKEN` หรือ `HRPLUS_TOKEN_FILE`, cron `HRPLUS_HOLIDAY_SYNC_CRON`) · แอดมินเพิ่ม/แก้/ปิดวันหยุดเองได้ ติดป้าย「เพิ่มเอง」และซิงก์ไม่ทับ · วันหยุดแสดงบนปฏิทิน
- **เชื่อมต่อข้อมูล HR `/admin/data-integration`** — เพิ่มแหล่งข้อมูลวันลา (endpoint มีตัวแทน `{start}` `{end}` `{page}` `{size}` · token เก็บเข้ารหัสและไม่แสดงซ้ำ) ปุ่ม ทดสอบ / ซิงก์ตอนนี้ / แก้ไข · ซิงก์รายวัน (`HRPLUS_LEAVE_SYNC_CRON`) · จับคู่รหัสพนักงาน HR กับคน (`hr_employee_id`) รหัสที่ยังไม่ตรงรอใน「รอจับคู่」· วันลาที่กรอกเองชนะวันลาที่ซิงก์ · ประเภทลาที่ไม่รู้จักเป็น `OTHER`
- **ภาพรวมโปรเจกต์จาก myProject บน `/org/projects/:id`** — การ์ดแสดงสถานะ คำอธิบายสถานะ รายละเอียด และวันที่ · ปุ่ม「แก้ไข」บันทึกกลับ myProject เมื่อเปิด `OPENPROJECT_WRITEBACK=true` (ปิดอยู่จะมีแถบแจ้ง) · หน้าโปรเจกต์จัดเลย์เอาต์ใหม่พร้อมกราฟและ Kanban
- **เจาะดูใบงานจากกราฟ** — กดแท่ง/ชิ้น/จุดบนกราฟใดก็ได้ เปิด dialog กลางแสดงใบงานเบื้องหลังตัวเลข · เพิ่ม **กราฟประเภทใบงาน** บนหน้าโปรเจกต์ ภาพรวมงาน สรุปงาน รายคน และทีม
- **เปลี่ยน Programmer / ผู้รับผิดชอบจาก drawer ใบงาน** (lead/admin, ต้องเปิด writeback) — แทนการไปทำบน myProject
- **ระบบเสนอขนาดงาน** จากคำสำคัญ/ตัวอย่างในเกณฑ์ขนาด (ป้าย「ระบบเสนอ L」+「ใช้ขนาด L」) · ใบที่ไม่มีชั่วโมงประมาณแสดง「ยังไม่ระบุขนาด」
- **ระบบเสนอ Estimate MD** ให้ใบเปิดที่ยังไม่มีชั่วโมงประมาณ (ขนาด → `base_md` หรือค่ากลางของใบโปรเจกต์+ประเภท / ประเภท+สายเดียวกัน) · lead กด「ใช้ X MD」ยืนยัน ไม่นับคะแนนจนกว่าจะยืนยัน และไม่เขียนกลับ myProject
- **กระดิ่งแจ้งเตือนแบบใหม่** — ชิป งานของฉัน / ทีมที่ดูแล / ทั้งหมด · หมวด「ข้อความถึงฉัน」และ「ใบงานเสี่ยง」· ตัวเลข = ยังไม่อ่าน · ปุ่มอ่านทั้งหมด
- **แจ้งเตือน Teams แยกตามทีม** (webhook ของแต่ละทีม) + **สรุปใบเสี่ยงรายวัน** · หน้า **「คิวส่งข้อความ & Webhook」** ดู/ส่งซ้ำข้อความที่ส่งไม่ผ่าน
- **สิทธิ์ในแอปตาม role ใน myProject** — `/admin/master-data` ปุ่ม「ใช้สิทธิ์ตาม myProject (n คน)」(คงค่าที่แอดมินตั้งเอง)
- **แอดมินคนแรกบน production** กำหนดด้วย `OIDC_BOOTSTRAP_ADMIN_EMAILS`

### ปรับปรุง
- **วันทำการข้ามวันหยุดบริษัททุกจุด** — Auto-SLA, `addWorkingDays` (เลื่อนวันส่ง MD Mandate), วันทำการคงเหลือ, ความเสี่ยง, `/team/time`, พลังทีมบน `/cockpit` · **โควตาสัปดาห์หักเฉพาะวันลาและวันหยุดในสัปดาห์นั้น** (เดิมหักวันลาทั้งหมดที่เคยมี)
- **วันทำการคงเหลือคำนวณสดทุกครั้งที่อ่าน** — ใบที่เลยกำหนดติดลบทันทีโดยไม่ต้องรอซิงก์
- **Manager ทำได้เท่า Lead · Executive เปิดหน้า lead/member ได้แบบอ่านอย่างเดียว**
- **Member เห็นคะแนนเฉพาะของตัวเองบน `/team`** — การ์ดเพื่อนร่วมทีมไม่มีดัชนี ซ่อนแผนที่ความร้อนและแท็บภาพรวมคะแนน
- **น้ำหนักดัชนี R&D แก้ที่เดียว** (`/admin?tab=scoring`) · เกณฑ์ `RUB-IDX-RD` อ่านอย่างเดียว
- **จัดกลุ่มเมนูใหม่** — ภาพรวม & วิเคราะห์ (ภาพรวมงาน · วิเคราะห์รายคน · ตรวจข้อมูล & ความเสี่ยง · รายงาน) · ตรวจสอบเวลาทำงานย้ายเข้าคุณภาพ & คะแนน · กลุ่มใหม่「คะแนน: เกณฑ์ & รอบประเมิน」(admin) · ⌘K สร้างจากเมนูชุดเดียวกัน · URL เดิมใช้ได้ทั้งหมด
- **คิวจ่ายงานรวมเข้างานรอจัด** — `/queue` และ `/work/queue` พาไป `/work/backlog?assign=unassigned` · `/work/team-time` พาไป `/team/time`
- รายการใบงานมี 2 โหมด · ปฏิทินและหน้า Git สลับ ของฉัน / ของทีม ได้ · ตัวเลขดัชนีรายคนและจำนวน「ปิดแล้ว」(180 วันล่าสุด) ตรงกันทุกหน้า
- ตารางเริ่มต้น 15 แถว · dialog เต็มจอบนมือถือ · ปุ่มทั้งระบบผ่าน `app-sf-button`
- แท็บ workspace ทีม (`/org/teams/:id`) เป็นแท็บขีดเส้นใต้: คน · งาน · คะแนน · ภาพรวม
- ปฏิทิน/ตาราง Syncfusion เป็นภาษาไทย วันที่ `วว/ดด/ปปปป` · แปลป้ายภาษาอังกฤษที่เหลือ ~20 จุดเป็นไทย และปรับถ้อยคำตามกติกา
- หน้า `/login` พร้อม production — มีแค่ปุ่มบัญชีองค์กร · ส่วนล็อกอินแบบนักพัฒนาแสดงเฉพาะเมื่อเซิร์ฟเวอร์เปิด `AUTH_DEV_LOGIN=true`
- ซิงก์เต็มรอบไม่หลุดเมื่อ myProject ช้าชั่วคราว

### แก้บั๊ก
- เปิดจากมือถือในวง Wi-Fi เดียวกันแล้วล็อกอินได้ (เดิมติดตรวจ origin)
- ซิงก์ myProject ล้มเหลวแล้วแจ้งข้อผิดพลาดจริง ไม่นำใบงานตัวอย่างเข้ามาแทนเงียบๆ
- Ping SLA และการแช่แข็งคะแนนไม่ขึ้นว่าสำเร็จเมื่อเชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (ขึ้น「เชื่อมต่อเซิร์ฟเวอร์ไม่ได้」)
- สร้าง Git branch จากใบงานต้องตั้งค่า GitLab ก่อน ไม่สร้างกิ่งปลอมที่มี URL ตัวอย่าง
- ปุ่มบนหัวหน้า `/people/:id` และ `/quality/ols` ไม่ล้นจอบนแท็บเล็ต · แถววันหยุดบนมือถือสูงพอแตะ
- แผงรายวันใน `/schedule` ไม่ทับการ์ดวันลา · ปิดรายการตรวจ UX ธ.ค. ข้อ 4–25

### เอาออก
- **ล็อกอินผ่าน GitLab** — เข้าระบบด้วย Microsoft Entra ID เท่านั้น · ลบ env `OAUTH_CALLBACK_URL` ที่ไม่ได้ใช้แล้ว
- **สวิตช์ฐานข้อมูลทดสอบ** (`DEMO_DATABASE_URL`, `ALLOW_DB_SWITCH`, ป้าย Demo DB, `seed:demo`) และฟอร์มชื่อ/รหัสผ่านบนหน้า login
- **โหมดจำลองและหน้า `/quality/mockup`** (URL เดิมพาไปตารางคะแนน) · การ์ดเลือกแหล่งข้อมูลแบบไฟล์ตัวอย่าง · ปุ่มซิงก์จากไฟล์ตัวอย่างบน `/mygit`
- คลาส CSS ที่ไม่ใช้ใน `app.scss` 13 คลาส (35.3 kB → 31.0 kB)

---

## [v2.4.0] - 2026-12-08

ธีมหลัก: **ใช้ Scorecard แทนหน้าจอ myProject ได้** — สร้าง แก้ และเดินใบงานจาก Scorecard แล้วเขียนกลับ myProject (ต้องเปิด `OPENPROJECT_WRITEBACK=true` · ค่าเริ่ม `false` · ทุกการบันทึกจริงมี dialog ยืนยันและ audit log)

### ฟีเจอร์ใหม่
- **สร้างใบงานจาก Scorecard** — ปุ่ม「+ สร้างใบงาน」บน `/work` ดึงฟิลด์บังคับตามประเภทจากฟอร์มของ myProject · ปุ่ม Auto วันที่ SLA · ตรวจกับ myProject ก่อนสร้าง
- **แก้ใบงานจาก drawer** — หัวข้อ · Priority · รายละเอียด (Markdown) · ฟิลด์สาเหตุ/แนวทางแก้/Root cause/Immediate/Test Failed/Unit Test/วันที่ SLA/Actual Man-hours · Estimate และประเภทแก้ได้เฉพาะ lead/admin · เปลี่ยนประเภทแล้วถามฟิลด์บังคับของประเภทใหม่ · ปุ่ม「ตรวจกับ myProject」ใช้ได้แม้ writeback ปิด
- **ลากการ์ดใบ myProject บนบอร์ดเขียนสถานะกลับ** — ต้องยืนยันใน dialog「ย้ายใบงาน myProject?」ก่อน กันลากผิดใบ
- **ตัวอย่างใบงานของแต่ละขนาด** แก้ได้จากฟอร์มเกณฑ์ `/admin/rubrics` (migration 029 ใส่ค่าเริ่มต้น) · ไม่มีผลกับคะแนน
- ดูตัวอย่างไฟล์แนบได้ใน drawer

### ปรับปรุง
- **เจ้าของงานหลัก = ฟิลด์ Programmer (`customField42`)** ถ้าว่างใช้ Assignee · Assignee ปัจจุบันแสดงแยกเป็น「ผู้ถือใบตอนนี้」
- **ซิงก์ทนขึ้น** — incremental ย้อน 10 นาทีจากรอบที่สำเร็จล่าสุด เพดาน now+1 วัน · watchdog ตามรอบที่พลาด
- สร้างใบงานจากกิ่ง Git ที่ยังไม่มีใบต้องเปิด writeback
- `/work/list` ตัวเลขตรงกับชิปสถานะทุกตัวกรองทีม · `/cockpit` เลือกทีมจากแถบตัวกรองได้
- จัดโครงหน้าจอมาตรฐานด้วย `app-page-workspace` (head → kpi → tabs → main + aside) ทุกหน้า · กด `Escape` ปิด drawer/dialog ได้ทุกตัว (4–8 ธ.ค.)

### แก้บั๊ก
- dialog ยืนยันและ toast แสดงเหนือ drawer ใบงาน · drawer ไม่ปิดเองเมื่อเลือกใน dropdown/ปฏิทินที่เปิดจาก drawer

### เอาออก
- **โหมดจำลอง** ถอดจากเมนู (4 ธ.ค. · URL เดิมพาไป `/quality/tickets`)

ข้อจำกัดตอนออกรุ่น: ขั้น「ตรวจโค้ด」ไม่มีสถานะคู่บน myProject · เปลี่ยนผู้รับของใบที่มีผู้รับแล้วต้องทำบน myProject (แก้แล้วในรอบถัดไป) · การเขียนใช้ token บัญชีส่วนตัว ควรเปลี่ยนเป็น service account

---

## [v2.3.0] - 2026-11-26

ธีมหลัก: **Enterprise Readiness** 4 Waves

### ปรับปรุง
- **ความปลอดภัย & ความถูกต้องของข้อมูล** — เข้ารหัส token ด้วย `HKDF-SHA256` + หมุนคีย์ (`TOKEN_ENC_KEY_PREV`) · security headers · CSRF origin guard · SSRF / allowlist ลิงก์หลักฐาน · rate limiter · ตรวจสิทธิ์ RBAC/IDOR ด้วย `VisibilityScopeService` · กันสูตรใน CSV
- **ประสิทธิภาพ & ความทนทาน** — migration 013 (index, `pg_trgm`, sequences) · advisory locks · ซิงก์ OpenProject แบบไม่ N+1 · HTTP Circuit Breaker + retry + `TtlCache` · ตัด CSS ของ Syncfusion ไม่พึ่ง Google Fonts · drawer ใบงานโหลดแบบ `@defer`
- **UX, ธีม & การเข้าถึง (WCAG 2.1 AA)** — สลับธีม Dark/Light ไม่กะพริบ · Sidebar pill และช่องค้นหาบนมือถือ · Kanban/Grid ภาษาไทย · skip-link และ focus ชัดเจน
- **สถาปัตยกรรม & DevOps** — แยก `src/app/core/navigation.ts` และ controller ของ Teams/Time Entries · `X-Request-Id` + structured log + `GET /api/health/metrics` · คอนเทนเนอร์ api ไม่รันเป็น root · Nginx security headers · log rotation · GitHub Actions CI
- เพิ่มสร้าง branch จากใบงาน · หน้า Workspace รายบุคคลแบบ lazy route · ดึงกิจกรรม GitLab และ release ของโปรเจกต์เป็นหลักฐานซิงก์

---

## [v2.2.0] - 2026-11-24

### 🚀 ฟีเจอร์หลัก (Key Highlights)

#### 1. Single-Menu Unified Navigation & In-Place Role Scoping
- **รวมเมนูเป็นชุดเดียว (Eliminate `/me/*` duplication)**: ยุบโครงสร้างเมนูซ้ำซ้อนให้ทุกบทบาท (`member`, `lead`, `admin`) เข้าถึงชุดเมนูหลักในหมวด **« พื้นที่ทำงาน »** ชุดเดียวกัน:
  - วันนี้ (`/me`), แดชบอร์ด (`/cockpit`), งาน & ไทม์ไลน์ (`/work`), ปฏิทิน & ลา (`/schedule`), ใบงาน & DoD (`/quality`), OLS & พยากรณ์ (`/insights`)
- **Reactive Role Scoping**: หน้าต่างๆ ปรับมุมมองและคำนวณข้อมูลอัตโนมัติตามสิทธิ์ผ่าน Signal `computed(() => ... || effectiveRole() === 'member')` โดยไม่ต้องเปลี่ยน Route
- **Role Preview Switcher**: เพิ่มตัวสลับ `ดูในมุม Member` บน AppBar ให้ Lead/Admin พรีวิวมุมมองได้ทันทีแบบ In-place (URL เดิม) — *หมายเหตุ: ภายหลังถอดออกแล้ว (AppBar ไม่มีปุ่มนี้ตั้งแต่รอบปรับ Shell P29)*
- **Adaptive Global Filter Bar**:
  - สำหรับ Member: แสดงชิปสถานะ `มุมมองของฉัน` (ล็อกเฉพาะตนเอง)
  - สำหรับ Lead/Admin: แสดง Dropdown ค้นหา `ทีม`, `พนักงาน`, ปุ่ม toggle `เฉพาะฉัน` (`?person=<myId>`), และปุ่ม `ตัวกรองเพิ่ม`
  - ป้องกัน Infinite Trigger Loop ด้วย `untracked()` และ flag `writingUrl`
- **หมวดหมู่บริหาร & ตั้งค่า**: แยกหมวด **« บริหารทีม »** (`/workspace/people`, `/queue`) สำหรับ Lead/Admin และ **« โซนแอดมิน »** (`/admin`, `/admin/projects`, `/admin/rubrics`, `/admin/snapshot-check`, `/integrations`) สำหรับ Admin

#### 2. Dynamic Types, Filters & Live Avatar จาก myProject
- **Dynamic Ticket Types**: ดึงประเภทใบงาน (เช่น Bug, Task, Feature) สดจาก API v3 (`/api/v3/types`) พร้อมระบบ Lookup และแคช ไม่ฮาร์ดโค้ด
- **Live User Avatar**: ดึงรูปโปรไฟล์พนักงานโดยตรงจาก OpenProject ผ่าน `https://myprojectplus.myhr.co.th/api/v3/users/:id/avatar` พร้อมระบบ Sanitize อักษรย่อเมื่อไม่มีรูป
- **Searchable Filters**: เปิด `[allowFiltering]="true"` สำหรับตัวกรองทีม, โปรเจกต์, และประเภทใบงาน ให้พิมพ์ค้นหาได้ทันที

#### 3. Policy & SLA Dates Sync + Auto-SLA Working Days
- **Custom Field Schema Auto-Discovery**: ตรวจจับ Custom Fields อัตโนมัติจาก OpenProject schema (Receipt, Reply, Plan, CF Due, Alert, Policy)
- **Fallback Resolution Order**: ลำดับการคำนวณวันกำหนดส่งแรกเข้า `dueDate → cfDueDate → policyDate → planDate`
- **Auto-SLA Working Days**: คำนวณวันส่งมอบตามข้อตกลงระดับบริการ (SLA) โดยเว้นวันหยุดเสาร์-อาทิตย์ พร้อมติดป้าย `Auto`
- **Protection Rules**: ป้องกันการเขียนทับ `firstDueOn` และใช้ `replyDate` เป็น Fair Cutoff สำรองเมื่อไม่มี `readyForQaAt`

#### 4. MyHR Prism Multi-Accent 8-Hue Spectrum & Modern Glass UI
- **Brand Anchor**: คงสีหลัก Corporate Royal Blue (`#2746b3` → `#3154cc` → `#3b60dc`) ที่จุดยึดแบรนด์ (Sidebar, Background, Hero Band, Active Tab, Primary Button)
- **8-Hue Prism Spectrum**: สีประจำ 6 สายงาน (`IMP` Primary, `RND` Teal, `QA` Info, `UXBA` Violet, `SUP` Warning, `INFRA` Coral) และสถานะงาน
- **Soft-Tinted SaaS Pill Badges**: ป้ายสถานะโปร่งแสง 10 โทน ขอบ 1px สะอาดตา
- **Semantic Action Buttons**: ปุ่มแอ็กชันตามบริบท (`.e-primary`, `.e-success`, `.e-info`, `.e-btn-teal`, `.e-btn-violet`, `.e-warning`, `.e-danger`)
- **Prism Charts & Heatmap**: ชาร์ตแสดงผลตามธีม Light/Dark และ Heatmap 4 ช่วงสี

#### 5. Full-Stack Docker Suite & Production Hardening
- **Multi-Container Suite**:
  - `web` (พอร์ต 8080): Nginx SPA Server + Reverse Proxy `/api/`
  - `api` (พอร์ต 3000): NestJS Application พร้อม Native Node `fetch` Healthcheck
  - `db` (พอร์ต 5433): PostgreSQL 16 พร้อม Initial Migrations
  - `adminer` (พอร์ต 8088): เครื่องมือบริหารจัดการฐานข้อมูล
  - `db-backup`: โปรไฟล์สำรองฐานข้อมูลรายวันอัตโนมัติ

#### 6. Enterprise Project Detail & Git Governance Dashboard (`/org/projects/:id`)
- แดชบอร์ด 4 แท็บครบวงจร: Overview, Tickets, Multi-Repo Git & CI/CD, Teams/Members
- ตรวจจับ Unmatched Branches และปุ่ม 1-Click สร้างใบงาน myProject ผูกกลับอัตโนมัติ

---

## [v2.1.0] - 2026-11-24

### 🚀 ฟีเจอร์หลัก (Key Highlights)
- **Git Branch Smart Detection & 1-Click Ticket Create**: เชื่อมต่อ GitLab API ดึง MR, Reviewers, Approved-by และ Unmatched Branches
- **Team-Based Visibility Scoping & 2D Sharing Matrix**: จำกัดสิทธิ์การมองเห็นข้อมูลระหว่างแผนก 2 ชั้น (Backend + Frontend) พร้อมตารางเมทริกซ์ 2 มิติ
- **Project Catalog Management (`/admin/projects`)**: Smart Merge Sync ปลอดภัย ไม่ทับค่าสถานะและทีมที่ Admin กำหนดไว้เดิม
- **Right Ticket Detail Drawer 360°**: ลิ้นชักรายละเอียดใบงานแบบเปิดจากขวา พร้อมแท็บความสัมพันธ์และความคืบหน้า
- **Rebranding**: ปรับโฉมหน้า Login สู่แบรนด์ **myTask**
