# Agents — Man-day Scorecard

คำแนะนำหลักสำหรับ AI/นักพัฒนาในรีโปนี้ (รายละเอียดเพิ่มอยู่ใน `.cursor/rules/*.mdc` และ `.cursor/skills/*/SKILL.md` ซึ่งอยู่ใน git)

## อ่านก่อน

1. [docs/ระบบ.md](docs/ระบบ.md) — สถาปัตยกรรมและโมดูล  
2. [docs/แผนงาน.md](docs/แผนงาน.md) — งานที่ยังไม่ทำ เรื่องที่ต้องตัดสินใจ  
3. [docs/คู่มือ.md](docs/คู่มือ.md) — ติดตั้ง รัน Docker ซิงก์ แก้ปัญหา  

## คำสั่งตรวจขั้นต่ำ & Windows Shell Guardrail

```powershell
npm run verify
npm --prefix server run test
npm run build
npm --prefix server run build
```

- **PowerShell 5.1**: ห้ามใช้ `&&` หรือ ternary `? :` ให้คั่นด้วย `;` หรือตรวจ `$LASTEXITCODE` · สคริปต์ Node แบบอินไลน์ส่งผ่าน `@' ... '@ | node` แทน `node -e "..."`
- **แก้ไฟล์**: ห้ามแก้ไฟล์เดียวกันหลายรายการพร้อมกันบน Windows
- **ขึ้นบรรทัด**: คง CRLF/LF เดิมของไฟล์เสมอ โดยเฉพาะเมื่อแก้ด้วยสคริปต์ (`sed -i` ใน Git Bash เปลี่ยน CRLF เป็น LF)
- **หลัง merge/rebase**: ตรวจเศษ `<<<<<<<` / `=======` / `>>>>>>>` ใน `.html` `.ts` `.scss` ก่อน build
- **Docker Stack (`npm run docker:up|ps|logs|down`)**: `web` (`:8080` Nginx SPA + proxy `/api/`), `api` (`:3000` NestJS), `db` (`:5433` Postgres 16), `adminer` (`:8088`, `--profile tools`), `db-backup` (`--profile backup`) · คอนเทนเนอร์ `node:22-bookworm-slim` ไม่มี `wget`/`curl` ต้องใช้ Native Node `fetch('http://127.0.0.1:3000/api/health')` คู่กับ `@Public() @Get('health')` เสมอ

## Angular UI, MyHR Prism Color System & Syncfusion

- Angular **22.3.4** (pin) · **signals / computed / `@if` `@for`** · **OnPush** ทุก component · คง **Zone** (`provideZoneChangeDetection`) · Syncfusion ใช้ `[value]="x()"` + `(change)` ไม่ใช้ `[(value)]` กับ class field · เรียกผ่าน `app-sf-*` wrappers (`src/app/shared/sf/`) ยกเว้น root shell (`ejs-sidebar`, `ejs-appbar`, `ejs-toast`) และ `ejs-skeleton`
- **Brand Anchor & Obsidian Royal × Prism Glow (`shared/domain/palette.ts`, `src/app/shared/ui/badge.ts`)**:
  - **Default Theme & Brand Anchor**: ผู้ใช้ใหม่เริ่มที่ **Obsidian Cosmic Dark Mode** (`ThemeService` default `'dark'`, `--paper: #06070d`, `--surface: #0c0f1c`) คงสีหลักบริษัท **Royal Blue (`#2746b3` → `#3154cc` → `#3b60dc`)** ใช้ **Violet (`#8b5cf6` → `#a855f7`)** เฉพาะจุด AI/Glow · **ห้ามยุบ `--teal`/`--cyan`/`--violet`/`--coral` กลับเป็นสีน้ำเงินเดียวกับ `--primary`**
  - **6 สายงาน**: `IMP`/`Implement` (`primary` `#2746b3`) · `RND`/`RD` (`teal` `#0d9488`) · `QA` (`info` `#0284c7`) · `UXBA` (`violet` `#7c3aed`) · `SUP` (`warning` `#d97706`) · `INFRA` (`coral` `#ea580c`)
  - **Workflow Stages**: `Backlog` (`secondary`) · `In Progress` (`primary`) · `Code Review` (`violet`) · `Ready for QA` (`coral`) · `In QA` (`info`) · `Done` (`success`) · `Reopened`/`Blocked` (`danger`)
  - **Soft-Tinted Pill Badges (`BadgeTone` 10 โทน)**: `.e-badge:not(.e-badge-notification)` ใช้พื้นโปร่งแสง + ขอบ 1px (`--b-bg`, `--b-border`, `--b-fg`) ส่วน `.e-badge-notification` บนกระดิ่ง AppBar คงสีแดงทึบ
  - **Semantic Action Buttons (ห้ามใส่ `:hover transform`)**: `.e-primary` (CTA หลัก), `.e-success` (`+ สร้างใบงาน`/อนุมัติ/Resume), `.e-info`/`.e-btn-teal` (ซิงก์ GitLab/myProject/รีเฟรช), `.e-btn-violet` (วิเคราะห์ทีม/AI), `.e-warning` (Ping SLA/ขอทบทวนคะแนน), `.e-danger` (ตีกลับ Dev/ลบ) ทั้งทึบและ `.e-outline`
  - **Wording UI ภาษาไทยที่เข้าใจง่าย**: ภาพรวมทุกสายงาน (`/cockpit`) · งานตามกำหนดส่ง · ขอทบทวนคะแนน (ไม่ใช้「อุทธรณ์」) · ตรวจคุณภาพ QA · งานรอเริ่ม (แทน Backlog) · งานค้าง & SLA · ล็อกคะแนน (ไม่ใช้「แช่แข็ง」) · ตรวจด้วย `npm run lint:terms`
  - **Multi-Accent KPI & Charts**: `app-kpi-stat` รองรับ `KpiAccent` 8 โทน (`default|success|warning|danger|info|teal|violet|coral`) · `app-hero-band` มีจุดสี Prism หน้าหัวข้อดัชนี · ชาร์ตผูก `[theme]="theme.sfTheme()"` + `prismChartPalette(theme.isDark())` · Heatmap ใช้ 4 ช่วง (`0:#f43f5e` → `65:#f59e0b` → `80:#0ea5e9` → `100:#10b981`)
- **Surface, Cosmic Motion & SCSS Budget**:
  - โทเคนใน `src/styles.scss`: `--radius-panel` 24 → `--radius-card` 18 → `--radius-nested` 14 · `--shadow-card*` · `--ease-crisp` / `--ease-nordic` + `--dur-*` · ตัวเลข KPI ใช้ `tabular-nums`
  - Scoped SCSS ใช้ CSS Custom Properties + `:host-context(.e-light-mode)` / `:host-context(body:not(.e-dark-mode))` แทนการเขียน `body.e-light-mode` ตรงๆ เพื่อสลับธีมแบบ zero-reload และคุมขนาดไม่ให้เกิน `anyComponentStyle` (`28kB/36kB`) · `app.scss` ใกล้เพดานแล้ว คลาสร่วมให้วางใน `src/styles.scss`
  - แต่ง Syncfusion ที่ `src/styles/sf/_components.scss` เท่านั้น · ห้ามเขียนครอบ generic `button` หรือ `.e-control-wrapper { width: 100%; }` นอก `.field`/`.filter`/`.form-grid` · ห้ามใช้ `.e-chart` โดดๆ (ชนไอคอน `e-icons.e-chart` ให้ใช้ `ejs-chart, .e-control.e-chart`) · ห้าม `:hover transform` บน `.e-btn`/`.e-card`/`.e-dialog`/`.e-panel`
  - มือถือ ($\le 640$px): `.e-dialog` กว้าง `calc(100vw - 16px) !important` และ `.e-btn.e-small` สูงขั้นต่ำ `36px` · รายการยาวใส่ `pb-16`/`pb-20` กันปุ่มลอยบัง · drawer ใบงานเต็มจอ · Kanban/Gantt/Schedule เลื่อนในกรอบ · `.hub-underline-tab` สูงแตะ $\ge 40$px
- **Shell, AppBar, Unified Sidebar & Navigation**:
  - **หลังล็อกอินทุกสิทธิ์ → `/me`** (Entra ID เท่านั้น) · เมนูแอดมินโผล่ตามสิทธิ์บน Sidebar
  - Sidebar (`#app-nav` กว้าง `244px` / พับ `64px` ต้องตรงกันทั้ง `app.scss` และ `src/styles.scss`): Desktop sticky `100vh`, Mobile fixed `z-index: 1200` · Active Pill วัดพิกัดด้วย `getBoundingClientRect()` + `ResizeObserver` · โหมดพับมี `.saas-nav__rail-badge` และ `.nav-flyout` · แถบแท็บด้านบน (`nav.shell-contextual-tabs`) ตรงกับเมนูลูกเสมอ (`isNavChildActive`) ยกเว้น `/org/teams/:id` · ห้ามแยกเมนู `/me/*` ซ้ำ · เมนูอยู่ที่ `src/app/core/navigation.ts` ที่เดียว · `matchNavId` ต้องตรง `SidebarSection.items[].id` · `/work/team-time` → `hub-work`
  - AppBar: ค้นหา · สถานะ API · AI · แจ้งเตือน · สลับธีม — **ไม่**ใส่ชื่อหน้าซ้ำหัวหน้าเนื้อหา · **ไม่**ปุ่ม「ดูในมุม Member」· **ไม่**อวาตาร์/สลับบัญชี (โปรไฟล์+ออกจากระบบท้าย Sidebar)
  - `::ng-deep .shell-appbar.e-appbar` สูง 56px ต้อง `overflow: visible; z-index: 100; flex-wrap: nowrap` แบบ `!important` และแผงลอยใน AppBar ใช้ `z-index: 1050`
  - Omnisearch (`⌘K`): ค้นโปรเจกต์ต้องเช็กทั้ง `String(p.id).includes(q)`, `name`, และ `identifier` และกรองตาม `effectiveAllowedTeams`
  - สวิตช์สถานะในหน้า ใช้ `app-filter-chips` — ห้าม segmented ปุ่มดิบ
- **DataGrid, Charts & Key Views**:
  - `app-sf-grid`: เมื่อไม่มีปุ่ม Toolbar ต้องคืน `[toolbar]="undefined"` (ห้ามส่ง `[]`) · เปิด Pagination เสมอ · คอลัมน์ตรึงใช้ `ViewportService` (`autoFreezeDesktop`: Desktop 2, Tablet 1, Mobile 0) พร้อมพื้นทึบ (`#0f172a` Dark / `#ffffff` Light) · เปลี่ยนคอลัมน์บน grid ที่ `enablePersistence` ต้องอัปเดต `id`
  - Shared UI (`src/app/shared/ui/`): `app-page-head`, `app-hero-band`, `app-section-card` (`panel`|`nested` — ห้ามห่อแผงด้วย div ขอบขาวดิบ), `app-status-badge`, `app-kpi-stat`, `app-person-avatar`, `app-ticket-assignee` (ทุกลิสใบงานมีรูปผู้รับ), `app-workspace-filter-bar`, `app-filter-chips`, `app-confirm-dialog`, `TicketDetailService.open(id)` (drawer ขวา)
  - **Cockpit (`/cockpit`)**: ล็อกความสูง `calc(100vh - 78px)` เฉพาะจอ ≥ 1200×850 นอกนั้นใช้ `min-height` + เลื่อนได้ · เรดาร์ 6 มิติกว้าง ≥ 400px · แถว KPI ใช้ `.kpi-grid-4` (`4 → 2 → 1`) · หน้ากราฟใช้ CSS Grid + `app-section-card` แทน `<ejs-dashboardlayout>`
  - **DOM & High-Volume Rendering Invariants**: Summary view ต้อง cap $\le 10$ โปรเจกต์/ถังวัน และ $\le 6$ ใบ/โปรเจกต์ · Gantt แบบ non-virtualized ต้อง cap $\le 150$ tasks พร้อมป้าย Info · Kanban ต้อง cap $\le 50$ cards/column · Schedule ต้องดัก `(actionComplete)` ปิด spinner และสลับ `group: {}` เมื่อไม่มีคน · รูป 404 แคชลง `sessionStorage`
  - **Date Type-Safety**: ฟิลด์วันที่จาก DB normalize ด้วย `raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw ?? '')` เสมอ และห้ามใช้ `<input type="date">` ดิบ (ใช้ `app-sf-datepicker`)

## สิทธิ์ / Scoring / Board / Gantt / Writeback / Sync Integrations

- **Dynamic 6-Track Formula & Fair Scoring**:
  - รองรับ `RND`, `IMP`, `QA`, `UXBA`, `SUP`, `INFRA` (Alias `Implement` ↔ `IMP`, `RD` ↔ `RND`)
  - **Fair Cutoff Rule**: On-time ของ Dev วัดวันที่การ์ดเข้า `Ready for QA` ครั้งแรก (`readyForQaAt` / `devDeliveredOn`) เทียบ `firstDueOn` (เวลารอคิว QA ไม่หักคะแนน Dev)
  - **Tiered Tolerance Accuracy**: XS/S ($\le 0.5$ MD) กรอบ $[0.5, 2.0]$ · M ($1.0$ MD) กรอบ $[0.8, 1.5]$ · L/XL ($\ge 2.0$ MD) กรอบ $[0.85, 1.3]$ ได้เต็ม 20 คะแนน โดยใช้ Net Actual MD (หัก `pausedDays`, `blockedHours`, เวลารอ QA)
  - **Dynamic Leave & Credits**: $\text{Net Quota} = \text{Base Quota} \times \frac{5 - \text{Leaves} - \text{Holidays}}{5}$ · เครดิตผู้ตรวจ MR 10–15% และ QA 15–20% ของ `estimateMd` · รองรับ `ticket_allocations` เมื่อ `isSplitEffort = true`
- **MD Mandate & Auto-Shift (`isMdDirect: true`, ป้าย `[MD-DIRECT]`)**:
  - เมื่อลากเข้า `In Progress` หรือจ่ายผ่าน `/work/queue` ระบบตรวจจับ WIP ของผู้รับและเปิด Dialog พักเวลา + เลื่อน `firstDueOn` ด้วย `addWorkingDays(startDate, shiftDays)` (เว้นเสาร์-อาทิตย์ ห้ามบวกวันปฏิทินตรงๆ) พร้อมเก็บค่าเดิมใน `originalFirstDueOn` + Audit Log
  - งานที่ถูกพัก (`isPaused: true` หรือ `pausedDays > 0`) การันตีคะแนน On-time 40 และหัก `pausedDays` ออกจาก `actualMd` ก่อนคิด Accuracy
- **Board, Gantt, Queue & Snapshot**:
  - Assign คิว (`/work/backlog?assign=unassigned`) & แก้วันบน Gantt (`/work/timeline`): เฉพาะ `admin` | `lead` (`canAssignWork`) · Gantt รองรับ `ProjectView`|`ResourceView` (sanitize `ResourceInfo`, ไม่เปิด work-unit recalc) และ `applyGanttDateEdit` ห้ามทับ `firstDueOn`
  - Kanban (`/work/board`): `admin`/`lead` ย้ายได้ทุกสถานะรวม `Done` (`canEditBoardPlanning`) · `member` ย้ายได้ถึง `Ready for QA` / `In QA` ห้ามปิด `Done` เอง (`canMoveWorkflowByRole`) · OP tickets: move PATCHes OP status first (`writebackWorkflowStatus`) · ปุ่มในใบงาน: `ticket-writes.ts`
  - **Writeback** ต้องเปิด `OPENPROJECT_WRITEBACK` (ค่าเริ่ม `false`) และยืนยันใน Dialog เมื่อมี `opId` · ฟิลด์: `app-ticket-op-fields-editor` + `shared/domain/op-fields.ts` (`GET|PATCH /api/work-items/:id/op-fields`) · สร้างใบ: `app-ticket-op-create-dialog` (`create-form`, `create-ticket`) · ตรวจ `POST /form` ก่อน PATCH ทุกครั้ง `dryRun` ไม่บันทึก
  - **ล็อกคะแนน (KPI Snapshot)**: งวดที่ล็อกแล้วห้ามเขียนทับ แทนที่ได้เฉพาะ `admin` พร้อมเหตุผล (`replace: true` + `reason`) · งานวันที่ 1 เวลา 02:00 น. ข้ามงวดที่ล็อกแล้ว · สถิติและดัชนีนับตั้งแต่ 1 ม.ค. ของปีนี้ผ่าน `shared/domain/closed-window.ts` เท่านั้น · ไม่มีใครพิจารณาคำขอทบทวนของตัวเองได้
- **OpenProject & GitLab Sync Invariants**:
  - **เขียนใบจาก myProject ทางเดียว**: ตัวซิงก์ การเปิดใบ และการแก้ฟิลด์ต้องผ่าน `storeWorkPackage` (`openproject.sync.ts`) ห้ามแมปหรือ upsert เอง · บันทึกเฉพาะเมื่อใหม่กว่า · วันที่ปิดมาจากประวัติสถานะ ไม่ใช่ `updatedAt`
  - **ข้อมูลสด**: ฟิลด์ใน `LiveTicketFields` ส่งไปกับ `GET /api/work-items/:id/detail` เท่านั้น ห้ามเก็บลง `work_items` หรือใช้ในรายการ/คะแนน · จะเก็บฟิลด์ใหม่เมื่อใช้กับหลายใบพร้อมกันเท่านั้น (ตารางใน `docs/ระบบ.md`)
  - **`firstDueOn` Protection**: ห้ามเขียนทับ `tickets.first_due_on` ที่มีค่าอยู่แล้วตอนซิงก์ OpenProject เด็ดขาด ยกเว้นมีรายการอนุมัติ `APPROVED` ใน `ticket_due_shifts`
  - **Policy & Auto-SLA Dates (`shared/domain/policy-sla.ts`)**: หมายเลข custom field อยู่ใน `DEFAULT_OPENPROJECT_MAPPING` และตารางใน `docs/คู่มือโฟลว์-เงื่อนไข-การคำนวณ-และการวิเคราะห์.md` · `dueOn`/`firstDueOn` แรกเข้า: `dueDate → cfDueDate → policyDate → planDate` (dueDate ก่อนวันเปิดใบ → policyDate) · ใช้ `replyDate` เป็น Fair Cutoff (`devDeliveredOn`) fallback เมื่อไม่มี `readyForQaAt` · R&D เปิดใบย้อนหลัง: `late-opening.ts` · เมื่อเปิด Auto-SLA ให้บวกวันทำการข้ามเสาร์-อาทิตย์และวันหยุด แล้วติด `slaAutoFilled` (`Auto`) เฉพาะใน Scorecard (ห้าม Writeback ยกเว้นใบใหม่ผ่าน `create-from-branch`)
  - **Alert Kind Exhaustiveness**: เมื่อเพิ่มชนิด `TicketAlert['kind']` ใน `shared/domain/alerts.ts` ต้องอัปเดตให้ครบ 4 จุดเสมอ: `ScorecardService` (`alert.kind === 'overrun' ? rules.overrun : rules.deadline`), `api-client.ts` (`sendTeams`), `teams-notify.ts` (`TeamsEventKind` + `messageFor`) & `pages/teams/teams.ts`, และ `integrations.controller.ts` (`sendTeams`)
  - **OpenProject Pagination & Custom Fields**: พารามิเตอร์ `offset` ของ API v3 คือ **1-based page number** ต้องเพิ่มทีละ `offset += 1` (ห้าม `offset += pageSize`) · `_links.customField1` = แผนก, `customField2` = ฝ่ายย่อย (`unit`), `customField3` = ตำแหน่ง (`job_title`)
  - **Team Staging & Visibility**: ช่วงทดสอบเฉพาะทีมใช้ `people.active = false` (ไม่ลบแถว) กรองผ่าน `listPeople(db, true)` · สิทธิ์ข้ามแผนกบังคับใช้ 2 ชั้นทั้ง Backend (`team_visibility_rules`, `user_allowed_teams`) และ Frontend (`WorkspaceScope.allowedTeams`) · Smart Merge Sync ของ `/admin/projects` ต้องรักษาค่า `active` และ `assignedTeamIds` เดิมเสมอ
  - **Incremental sync**: `since` = last success `started_at` − 10 min, `updatedAt` upper bound now+1d, watchdog catches missed cron ticks
  - **GitLab Sync**: ดึง MR, `reviewers`, `approved_by` (`/approvals`) และตรวจจับ Unmatched Branches เพื่อสร้างใบงาน myProject ผูกกลับอัตโนมัติ

## อย่าทำ

- อย่าแก้สูตรคะแนนโดยไม่รัน `npm run verify`  
- อย่า commit `.env`, `.agents/`, `.claude/`, `skills-lock.json`  
- อย่าเปิด `OPENPROJECT_WRITEBACK=true` เป็นค่าเริ่มต้น  
- อย่าจดงานที่เสร็จแล้วใน `docs/แผนงาน.md` ให้ลบออกแล้วเพิ่มใน `CHANGELOG.md`  
- อย่าปล่อยให้ไฟล์นี้เกิน `20,000` bytes
