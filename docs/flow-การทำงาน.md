# Flow การทำงาน — Man-day Scorecard (v2.4.0)

เอกสารนี้รวบรวมไดอะแกรมโฟลว์หลักของระบบ สำหรับอธิบายพรีเซนต์ / onboarding / ตรวจก่อนแก้โค้ด  
สีแบรนด์อ้างอิง MyHR Royal Blue (`#2746b3` → `#3b60dc`) · ไอคอน/ป้ายตามโดเมนใน `shared/domain/`

**อ้างอิง:** [ระบบ.md](./ระบบ.md) · [คู่มือ.md](./คู่มือ.md) · [คู่มือการใช้งานหน้าจอ.md](./คู่มือการใช้งานหน้าจอ.md)

---

## สารบัญ

1. [สถาปัตยกรรมข้อมูล](#1-สถาปัตยกรรมข้อมูล)
2. [เข้าสู่ระบบ → พื้นที่ทำงาน](#2-เข้าสู่ระบบ--พื้นที่ทำงาน)
3. [วงจรชีวิตใบงาน (Workflow)](#3-วงจรชีวิตใบงาน-workflow)
4. [สิทธิ์ตามบทบาท](#4-สิทธิ์ตามบทบาท)
5. [ซิงก์ myProject / GitLab](#5-ซิงก์-myproject--gitlab)
6. [ให้คะแนน Fair Cutoff](#6-ให้คะแนน-fair-cutoff)
7. [งานรอจัด → แจกงาน → MD Mandate](#7-งานรอจัด--แจกงาน--md-mandate)
8. [ปิดงวด KPI Snapshot](#8-ปิดงวด-kpi-snapshot)
9. [ลำดับพรีเซนต์แนะนำ](#9-ลำดับพรีเซนต์แนะนำ)

---

## 1. สถาปัตยกรรมข้อมูล

แหล่งความจริงอยู่ที่ **myProject (OpenProject)** และ **GitLab** · Scorecard คำนวณในโดเมนร่วมแล้วแสดงบน Angular

```mermaid
flowchart LR
  subgraph Sources["แหล่งภายนอก"]
    OP["myProject<br/>OpenProject"]
    GL["GitLab<br/>MR / Branch"]
    TM["Teams<br/>Webhook"]
  end

  subgraph Backend["Nest API :3000"]
    Sync["Sync Controllers"]
    Dom["shared/domain/<br/>scoring · workflow · SLA"]
    DB[(PostgreSQL :5433)]
  end

  subgraph Frontend["Angular :8080 / :4200"]
    UI["หน้าจอ Syncfusion<br/>/me · /work · /team · /reports"]
  end

  OP -->|API v3 + CF| Sync
  GL -->|MR / approvals| Sync
  Sync --> DB
  DB --> Dom
  Dom --> UI
  UI -->|แจ้งเตือน optional| TM
```

| ชั้น | หน้าที่ |
|---|---|
| `shared/domain/` | สูตรคะแนน · กฎย้ายสถานะ · Fair Cutoff · snapshot — **pure TS** |
| Nest controllers | อ่าน/เขียน DB · ซิงก์ · RBAC — **ไม่ใส่สูตรคะแนน** |
| Angular pages | เรียกโดเมน/API แล้วแสดง — **ไม่คำนวณคะแนนเอง** |

---

## 2. เข้าสู่ระบบ → พื้นที่ทำงาน

ทุกสิทธิ์หลังล็อกอินไป **`/me`** ก่อนเสมอ · เมนูแอดมินโผล่ตามบทบาทบน Sidebar

```mermaid
flowchart TD
  Start([เปิดแอป]) --> Login["/login"]
  Login -->|Dev Login / Entra ID| Auth{ยืนยันตัวตน}
  Auth -->|สำเร็จ| Me["/me งานของฉัน"]
  Auth -->|ล้มเหลว| Login

  Me --> Hub{เลือก Hub}
  Hub --> Cockpit["/cockpit ภาพรวมงาน"]
  Hub --> Work["/work/* งานทีม"]
  Hub --> Team["/team ทีมของฉัน"]
  Hub --> Quality["/quality/* คะแนน & คุณภาพ"]
  Hub --> Admin["ตั้งค่าระบบ<br/>เฉพาะ admin"]

  Me -.->|TicketDetailService| Drawer["Drawer ใบงาน 360°"]
  Work -.-> Drawer
  Cockpit -.-> Drawer
```

**จุดสำคัญ**

- AppBar: ค้นหา · สถานะ API · แจ้งเตือน · สลับธีม — **ไม่มี**ชื่อหน้าซ้ำ / สลับบัญชี
- Global Filter: ค่าเริ่ม `teamId` ว่าง = ทุกทีม · ชิปสาย 6 รหัส
- Writeback myProject ปิดโดยค่าเริ่ม (`OPENPROJECT_WRITEBACK=false`)

---

## 3. วงจรชีวิตใบงาน (Workflow)

สถานะบน Board (`/work/board`) ตาม `shared/domain/workflow.ts`

```mermaid
stateDiagram-v2
  [*] --> Backlog: สร้าง / ซิงก์เข้า
  Backlog --> InProgress: รับงาน / แจกคิว
  InProgress --> CodeReview: ส่งรีวิว
  CodeReview --> ReadyForQA: ผ่านรีวิว
  InProgress --> ReadyForQA: ส่งตรง QA
  ReadyForQA --> InQA: QA รับตรวจ
  InQA --> Done: QA / Lead / Admin ปิด
  InQA --> Reopened: ตีกลับ
  Done --> Reopened: เปิดใหม่
  Reopened --> InProgress: แก้ต่อ
  Reopened --> ReadyForQA: ส่งใหม่

  note right of ReadyForQA
    Fair Cutoff:
    บันทึก readyForQaAt
    = วันส่งมอบของ Dev
  end note
```

| สถานะ UI | Tone | หมายเหตุ |
|---|---|---|
| Backlog | secondary | งานรอจัด / คิว |
| In Progress | primary | นับ WIP |
| Code Review | violet | เครดิตผู้ตรวจ MR |
| Ready for QA | coral | **จุดตัดคะแนน On-time ของ Dev** |
| In QA | info | เวลารอ/ตรวจ QA ไม่หัก Dev |
| Done | success | Member ปิดเองไม่ได้ |
| Reopened / Blocked | danger | นับ reopen ตาม settings |

---

## 4. สิทธิ์ตามบทบาท

```mermaid
flowchart TB
  subgraph Roles["บทบาท"]
    A[admin]
    L[lead]
    M[member]
  end

  subgraph Board["/work/board"]
    MoveAll["ย้ายได้ทุกสถานะรวม Done"]
    Plan["แก้ฟิลด์วางแผนครบ"]
    MoveQA["ย้ายถึง Ready for QA / In QA"]
    Delivery["แก้ mrLink · pocResult · bugCause"]
  end

  subgraph QueueGantt["คิว / Gantt"]
    Assign["รับข้อเสนอคิว · assign"]
    Dates["แก้ start / due บน Timeline"]
  end

  subgraph Snap["KPI"]
    Capture["จับ / แช่แข็ง snapshot"]
  end

  A --> MoveAll
  A --> Plan
  A --> Assign
  A --> Dates
  A --> Capture
  L --> MoveAll
  L --> Plan
  L --> Assign
  L --> Dates
  L --> Capture
  M --> MoveQA
  M --> Delivery
```

| การกระทำ | admin | lead | member |
|---|:---:|:---:|:---:|
| ย้ายการ์ดถึง Done | ✓ | ✓ | ✗ |
| แจกงานคิว / แก้วัน Gantt | ✓ | ✓ | ✗ |
| จับ KPI snapshot | ✓ | ✓ | ✗ |
| แก้ฟิลด์ส่งมอบบน Board | ✓ | ✓ | ✓ |
| ซิงก์ / อ่านรายงาน | ✓ | ✓ | ✓ |

---

## 5. ซิงก์ myProject / GitLab

```mermaid
sequenceDiagram
  actor User as ผู้ใช้ / Lead
  participant UI as Angular
  participant API as Nest API
  participant OP as myProject
  participant GL as GitLab
  participant DB as Postgres

  User->>UI: กดซิงก์ /integrations หรือ projects
  UI->>API: POST sync
  API->>OP: Work packages + CF + users + time
  OP-->>API: pages offset 1-based
  Note over API: ห้ามทับ firstDueOn ที่มีค่าแล้ว<br/>ยกเว้น due-shift APPROVED
  API->>DB: upsert tickets / people / time
  API->>GL: MR + reviewers + approvals
  GL-->>API: branches / MR
  API->>DB: git_branches · mr links
  API-->>UI: สรุปจำนวนซิงก์
  UI->>UI: รีเฟรชคะแนนจาก domain
```

**ลำดับหา due / firstDueOn แรกเข้า:**  
`dueDate` → `cfDueDate` → `policyDate` → `planDate`

**Fair Cutoff fallback:** `readyForQaAt` ถ้าไม่มีใช้ `replyDate` (`customField44`) เป็น `devDeliveredOn`

**Auto-SLA:** เติมวันทำการใน Scorecard อย่างเดียว — **ไม่** writeback ทับใบเดิมบน myProject (ยกเว้นตอนสร้างใบใหม่)

**Incremental sync (v2.4.0):** `since` = เวลาเริ่มของรอบที่สำเร็จล่าสุด − 10 นาที · เพดาน `updatedAt` = now + 1 วัน · watchdog ตามรอบ cron ที่พลาด

### 5.1 เขียนกลับ myProject (writeback · v2.4.0)

ต้องเปิด `OPENPROJECT_WRITEBACK=true` (ค่าเริ่ม `false`) · ทุกการเขียนตรวจกับฟอร์มของ myProject ก่อน มี dialog ยืนยัน และบันทึก audit

```mermaid
sequenceDiagram
  actor User as ผู้ใช้
  participant UI as Angular
  participant API as Nest API
  participant OP as myProject
  participant DB as Postgres

  User->>UI: แก้ฟิลด์ใน drawer / สร้างใบงาน / ลากการ์ด
  UI->>API: ตรวจกับ myProject (dryRun)
  API->>OP: POST /work_packages/:id/form
  OP-->>API: schema + validationErrors
  API-->>UI: ผลตรวจ (ฟิลด์ขาด / ค่าไม่ผ่าน)
  User->>UI: กดบันทึก + ยืนยันใน dialog
  UI->>API: PATCH (ไม่ใช่ dryRun)
  API->>OP: PATCH พร้อม lockVersion
  OP-->>API: work package ใหม่ (409 = มีคนแก้ก่อน)
  API->>DB: map กลับลง work_items + audit
  API-->>UI: ใบงานล่าสุด
```

| เรื่อง | ทำที่ไหน | ใคร |
|---|---|---|
| สร้างใบงาน | `/work` **+ สร้างใบงาน** (ฟิลด์บังคับตามประเภท · Auto วันที่ SLA) | ทุกสิทธิ์ยกเว้น executive · member ผู้รับ = ตัวเอง |
| หัวข้อ · Priority · รายละเอียด (Markdown) · ฟิลด์สาเหตุ/ผลทดสอบ/วันที่ | drawer → **แก้ไข** | ผู้ที่เห็นใบ (member เฉพาะใบตัวเอง) |
| Estimate · ประเภท (ถามฟิลด์บังคับของประเภทใหม่) | drawer → **แก้ไข** → ข้อมูลหลัก | lead / admin |
| ย้ายสถานะ | `/work/board` ลากการ์ด → dialog「ย้ายใบงาน myProject?」→ ยืนยัน | admin/lead ทุกขั้น · member ถึง Ready for QA / In QA |
| ผู้รับ (ใบที่ยังไม่มีผู้รับ) · วันเริ่ม/ครบกำหนด | `/work/backlog?assign=unassigned` · `/work/timeline` | admin / lead |

สถานะที่เขียนไปเมื่อย้ายการ์ด: งานรอจัด → Open · กำลังทำ → Work in Progress · ตรวจโค้ด → (ไม่มีสถานะคู่ ปฏิเสธ) · พร้อมตรวจ QA → \*Developed · กำลังตรวจ QA → \*Testing in Progress · เปิดซ้ำ → \*Test Failed and Re-Work · ปิดแล้ว → \*Tested and Implement

เจ้าของงานหลัก (คะแนน Dev) = **Programmer** (`customField42`) ถ้าว่างใช้ Assignee · Assignee ปัจจุบันเก็บแยกเป็นผู้ถือใบตอนนี้

---

## 6. ให้คะแนน Fair Cutoff

Dev ไม่ถูกหักเพราะคิว QA ช้า — วัดวันที่เข้า **Ready for QA** เทียบ `firstDueOn`

```mermaid
flowchart TD
  T[ใบงานปิด / คำนวณคะแนน] --> Cut{"มี readyForQaAt<br/>หรือ replyDate?"}
  Cut -->|ใช่| DevDate["devDeliveredOn = วันส่ง Dev"]
  Cut -->|ไม่มี| Fallback["ใช้ closedOn / ตามกติกาโดเมน"]
  DevDate --> OnTime{"devDeliveredOn ≤ firstDueOn?"}
  OnTime -->|ตรงเวลา| OT40[On-time 40]
  OnTime -->|ช้า| OTLow[หักตามกฎ overrun]
  Fallback --> Acc
  OT40 --> Acc[Accuracy จาก Net Actual MD]
  OTLow --> Acc
  Acc --> Net["Net Actual =<br/>actualMd − pausedDays − blocked − รอ QA"]
  Net --> Tier{"ขนาด Estimate"}
  Tier -->|XS/S ≤0.5| Band1["กรอบ 0.5–2.0"]
  Tier -->|M ≈1.0| Band2["กรอบ 0.8–1.5"]
  Tier -->|L/XL ≥2.0| Band3["กรอบ 0.85–1.3"]
  Band1 --> Total[รวมมิติ → PersonScore]
  Band2 --> Total
  Band3 --> Total
```

**โควตาสัปดาห์ (Dynamic Leave):**  
`Net Quota = Base Quota × (5 − Leaves − Holidays) / 5`

**เครดิต:** ผู้ตรวจ MR 10–15% · QA 15–20% ของ `estimateMd` (เมื่อมีข้อมูล)

> Actual MD มาจาก **spentTime / time entries ของ myProject** — ถ้าใบปิดไม่มีเวลาลง หน้าจอจะแสดง 0 พร้อมคำอธิบาย **ไม่แต่งตัวเลข**

---

## 7. งานรอจัด → แจกงาน → MD Mandate

```mermaid
flowchart TD
  Q["/work/backlog?assign=unassigned งานรอจัด"] --> Pick{Lead/Admin<br/>รับข้อเสนอ}
  Pick -->|assign| Confirm{"มี opId และ<br/>writeback เปิด?"}
  Confirm -->|ใช่| Dialog[Dialog ยืนยัน PATCH]
  Confirm -->|ไม่ / ปิด| Local[อัปเดตใน Scorecard]
  Dialog --> Local
  Local --> Board["การ์ดโผล่ Board"]

  Board --> MD{"isMdDirect<br/>หรือปุ่มงานด่วน MD?"}
  MD -->|ใช่| WIP{ตรวจ WIP ผู้รับ<br/>In Progress / Reopened}
  MD -->|ไม่| Normal[ทำงานปกติ]
  WIP -->|มีงานค้าง| PauseDlg[Dialog พักงาน + เลื่อน firstDueOn]
  PauseDlg --> Shift["addWorkingDays<br/>ข้ามส–อา · เก็บ originalFirstDueOn"]
  Shift --> Protect[งานพัก: On-time การันตี 40<br/>หัก pausedDays จาก Accuracy]
  WIP -->|ไม่มี| Normal
```

| ป้าย | ความหมาย |
|---|---|
| `[MD-DIRECT]` | งานสั่งตรงจาก MD |
| `[PAUSED]` | พักเพราะงานด่วนแทรก — คุ้มครองคะแนน |
| `Auto` (SLA) | ระบบเติม due ใน Scorecard |

---

## 8. ปิดงวด KPI Snapshot

คะแนนรายงานมาจาก**แถวที่แช่แข็ง** — ไม่คำนวณย้อนจากใบปัจจุบันแทน snapshot

```mermaid
flowchart LR
  Prep["ซิงก์ล่าสุด<br/>เคลียร์คำขอค้าง"] --> Gate["/admin/snapshot-check<br/>4 ด่าน Readiness"]
  Gate --> Preview["Preview Diff รายคน"]
  Preview --> Cap{"admin/lead<br/>กดแช่แข็ง"}
  Cap --> Freeze["kpi_snapshots<br/>period เดือน/ไตรมาส"]
  Freeze --> Reports["/reports อ่านแถวแช่แข็ง"]
  Freeze --> TeamHist["/team แนวโน้มย้อนหลัง"]
```

**4 ด่าน Readiness (โดยสรุป):** Sync ครบ · ไม่มีคำขอเลื่อนวันค้าง · ลงเวลาครบตามเกณฑ์ · โควตา/วันลาสอดคล้อง

---

## 9. ลำดับพรีเซนต์แนะนำ

โฟลว์เล่าเรื่องเดียวบนจอ (บัญชี admin เช่น ชนะชัย) — รายละเอียดหน้าจอใน [คู่มือการใช้งานหน้าจอ.md](./คู่มือการใช้งานหน้าจอ.md)

```mermaid
flowchart LR
  A["1. /login"] --> B["2. /me"]
  B --> C["3. /cockpit"]
  C --> D["4. /quality/report"]
  D --> E["5. /work/summary"]
  E --> F["6. /work/board"]
  F --> G["7. /team"]
  G --> H["8. /admin/snapshot-check"]
  H --> I["9. /reports"]
  I --> J["10. /integrations"]
```

| ขั้น | Route | เล่าอะไร |
|---|---|---|
| 1–2 | `/login` → `/me` | งานของคนนี้ · ดัชนีเทียบเป้า **75** |
| 3 | `/cockpit` | ภาพรวมงานทั้งองค์กร/ทีมที่กรอง |
| 4 | `/quality/report` | ความพร้อมก่อนล็อกคะแนน |
| 5–6 | `/work/*` | สัปดาห์ · บอร์ด workflow · drawer 360° |
| 7 | `/team` | ดัชนีทีม · แนวโน้ม |
| 8–9 | snapshot → reports | ตรวจก่อนล็อก · รายงานจากงวดแช่แข็ง |
| 10 | `/integrations` | ต่อ myProject/GitLab · **writeback ปิด** |

**อย่าทำบนจอพรีเซนต์:** เปิด writeback · สร้างใบจาก branch จริง · แช่แข็งงวด · ส่ง Teams จริงเมื่อยังไม่มี Webhook

---

## แผนที่หน้าจอ ↔ โฟลว์

| โฟลว์ | หน้าจอหลัก |
|---|---|
| งานรายวันของฉัน | `/me` · drawer |
| มุมมองทีม / แจกงาน | `/work/backlog?assign=unassigned` · `/work/board` · `/work/timeline` |
| เวลา & SLA | `/work/team-time` · `/schedule` · `/work/handoff` |
| คุณภาพ & คะแนน | `/quality/*` · `/tickets/disputes` |
| Git | `/mygit` · แท็บโค้ดใน Person WS |
| ปิดงวด | `/admin/snapshot-check` · `/reports` |
| ซิงก์ / แมป | `/integrations` · `/admin/projects` |

---

*อัปเดตคู่กับคู่มือหน้าจอ · 8 ธ.ค. 2026 · v2.4.0*
