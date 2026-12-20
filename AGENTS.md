# Agents — Man-day Scorecard

คำแนะนำหลักสำหรับ AI/นักพัฒนาในรีโปนี้ (รายละเอียดลึกแยกอยู่ใน `.agents/rules/*.md` และ `.cursor/rules/*.mdc`)

## อ่านก่อน

1. [docs/ระบบ.md](docs/ระบบ.md) — สถาปัตยกรรมและโมดูล  
2. [docs/แผนงาน.md](docs/แผนงาน.md) — สิ่งที่ควรทำต่อ  
3. [docs/คู่มือ.md](docs/คู่มือ.md) — ติดตั้ง รัน Docker ซิงก์ แก้ปัญหา  

## Rules / Skills ในโปรเจกต์

| ชนิด | พาธ |
|---|---|
| Workspace Rules | `.agents/rules/myhr-ui-and-teams.md`, `.agents/rules/syncfusion-wrappers.md`, `.agents/rules/backend-security-and-domain.md`, `.cursor/rules/*.mdc` (รวม `workspace-filter.mdc`) |
| Project Skills | `.agents/skills/manday-docker-stack/SKILL.md`, `.agents/skills/openproject-fields/SKILL.md`, `.agents/skills/obsidian-bento-ui/SKILL.md`, `.cursor/skills/*/SKILL.md` (รวม `workspace-filter`, `work-hub`, `scorecard-verify`, `openproject-fields`) |

## คำสั่งตรวจขั้นต่ำ & Windows Shell Guardrail

```powershell
npm run verify
npm --prefix server run test
npm run build
npm --prefix server run build
```

- **Windows PowerShell 5.1 Guardrail**: ห้ามใช้ตัวคั่น `&&` หรือ ternary `? :` ในคำสั่ง PowerShell (จะเกิด `ParserError: InvalidEndOfLine`) ให้คั่นคำสั่งด้วย `;` หรือตรวจ `if ($LASTEXITCODE -eq 0) { ... }` เสมอ · หากต้องรันสคริปต์ Node แบบอินไลน์จาก PowerShell ห้ามใช้ `node -e "..."` ที่มีเครื่องหมายคำพูดหรือ `$` ด้านใน ให้ส่งผ่าน Single-Quoted Here-String `@' ... '@ | node` เสมอ
- **Windows Parallel `edit_file` Guardrail**: ห้ามเรียก `edit_file` ขนานหลายรายการใส่**ไฟล์เดียวกัน**ในเทิร์นเดียวบน Windows (จะติด `user-mapped section open`) ให้รวมการแก้ในไฟล์เดียวกันเป็นบล็อกเดียวหรือแยกเทิร์น
- **Windows Mixed-EOL Guardrail**: หากใช้สคริปต์ Node/codemod แก้ไฟล์ `.ts`/`.scss` บน Windows ต้องคงรูปแบบขึ้นบรรทัดเดิม (CRLF/LF) ของไฟล์นั้นเสมอ ห้ามเขียน `\n` ปนในไฟล์ `\r\n` เพราะจะทำให้ `edit_file` แบบหลายบรรทัดหา Target ไม่พบ
- **Git Conflict Marker Guardrail**: ก่อนรัน `ng build` หรือหลังการ merge/rebase ทุกครั้ง ให้ตรวจจับเศษ Conflict Markers (`<<<<<<<`, `=======`, `>>>>>>>`) ที่อาจหลงเหลือในไฟล์ `.html`, `.ts`, และ `.scss` เสมอ (เช่น ดักด้วย `Select-String -Pattern "^<<<<<<<"`) เพื่อป้องกันข้อผิดพลาดการคอมไพล์ Angular Template parser (`NG5002: Opening tag not terminated`)
- **Docker Stack (`npm run docker:up|ps|logs|down`)**: `web` (`:8080` Nginx SPA + proxy `/api/`), `api` (`:3000` NestJS), `db` (`:5433` Postgres 16), `adminer` (`:8088`, `--profile tools`), `db-backup` (`--profile backup`) · คอนเทนเนอร์ `node:22-bookworm-slim` ไม่มี `wget`/`curl` ต้องใช้ Native Node `fetch('http://127.0.0.1:3000/api/health')` คู่กับ `@Public() @Get('health')` เสมอ · **Frontend Hot-Deploy Verification**: ก่อน `docker cp dist/.../browser/. manday-web:...` ให้ตรวจเวลาแก้ไข `(Get-Item dist/manday-scorecard/browser/index.html).LastWriteTime` เสมอ เพื่อยืนยันว่า `ng build` ทำงานเสร็จสมบูรณ์หลังการแก้ไฟล์

## Angular UI, MyHR Prism Color System & Syncfusion

- Angular **22.3.3** (pin) · **signals / computed / `@if` `@for`** · **OnPush** ทุก component · คง **Zone** (`provideZoneChangeDetection`) · Syncfusion ใช้ `[value]="x()"` + `(change)` ไม่ใช้ `[(value)]` กับ class field · เรียกผ่าน `app-sf-*` wrappers (`src/app/shared/sf/`) ยกเว้น root shell (`ejs-sidebar`, `ejs-appbar`, `ejs-toast`) และ `ejs-skeleton`
- **Brand Anchor & Obsidian Royal × Prism Glow (`shared/domain/palette.ts`, `src/app/shared/ui/badge.ts`, สกิล `obsidian-bento-ui`)**:
  - **Default Theme & Brand Anchor**: ผู้ใช้ใหม่เริ่มที่ **Obsidian Cosmic Dark Mode** (`ThemeService` default `'dark'`, `--paper: #06070d`, `--surface: #0c0f1c`) คงสีหลักบริษัท **Corporate Royal Blue (`#2746b3` → `#3154cc` → `#3b60dc`)** ผสาน **Electric Violet (`#8b5cf6` → `#a855f7`)** ในจุด AI/Glow/Border Beam พร้อม Light Bento Mode · **ห้ามย้อมแบรนด์เป็น lime/sage** และ**ห้ามยุบ `--teal`/`--cyan`/`--violet`/`--coral` กลับเป็นสีน้ำเงินเดียวกับ `--primary`**
  - **6 สายงาน**: `IMP`/`Implement` (`primary` `#2746b3`) · `RND`/`RD` (`teal` `#0d9488`) · `QA` (`info` `#0284c7`) · `UXBA` (`violet` `#7c3aed`) · `SUP` (`warning` `#d97706`) · `INFRA` (`coral` `#ea580c`)
  - **Workflow Stages**: `Backlog` (`secondary`) · `In Progress` (`primary`) · `Code Review` (`violet`) · `Ready for QA` (`coral`) · `In QA` (`info`) · `Done` (`success`) · `Reopened`/`Blocked` (`danger`)
  - **Soft-Tinted Pill Badges (`BadgeTone` 10 โทน)**: `.e-badge:not(.e-badge-notification)` ใช้พื้นโปร่งแสง + ขอบ 1px (`--b-bg`, `--b-border`, `--b-fg`) ส่วน `.e-badge-notification` บนกระดิ่ง AppBar คงสีแดงทึบ
  - **Semantic Action Buttons (ห้ามใส่ `:hover transform`)**: `.e-primary` (CTA หลัก), `.e-success` (`+ สร้างใบงาน`/อนุมัติ/Resume), `.e-info`/`.e-btn-teal` (ซิงก์ GitLab/myProject/รีเฟรช), `.e-btn-violet` (วิเคราะห์ทีม/AI), `.e-warning` (Ping SLA/ขอทบทวนคะแนน), `.e-danger` (ตีกลับ Dev/ลบ) ทั้งทึบและ `.e-outline`
  - **Wording UI ภาษาไทยที่เข้าใจง่าย**: หลีกเลี่ยงคำทับศัพท์งงๆ บนเมนู/หัวหน้า — เช่น `/cockpit` แสดงเป็น **ภาพรวมงาน** (ไม่ใช้「ค็อกพิท」) · **ขอทบทวนคะแนน** (ไม่ใช้「อุทธรณ์」) · **ตรวจคุณภาพ QA** (ไม่ใช่ DoD Gate) · **งานรอจัด** (แทน Backlog/แบ็กล็อก) · **งานค้าง & SLA** (แทน คอขวด) · route โค้ดคงเดิม
  - **Multi-Accent KPI & Charts**: `app-kpi-stat` รองรับ `KpiAccent` 8 โทน (`default|success|warning|danger|info|teal|violet|coral`) · `app-hero-band` มีจุดสี Prism หน้าหัวข้อดัชนี · ชาร์ตผูก `[theme]="theme.sfTheme()"` + `prismChartPalette(theme.isDark())` · Heatmap ใช้ 4 ช่วง (`0:#f43f5e` → `65:#f59e0b` → `80:#0ea5e9` → `100:#10b981`)
- **Surface, Cosmic Motion & SCSS Budget**:
  - โทเคนใน `src/styles.scss`: `--radius-panel` 24 → `--radius-card` 18 → `--radius-nested` 14 · `--shadow-card*` · `--ease-crisp` / `--ease-nordic` + `--dur-*` · `[appBentoSpotlight]` (rAF นอก NgZone, zero `:hover transform`) · `.cosmic-border-beam` · `<app-ecosystem-hub>` (`live` ใน `/integrations`) · ตัวเลข KPI ใช้ `tabular-nums`
  - Scoped SCSS ใช้ CSS Custom Properties + `:host-context(.e-light-mode)` / `:host-context(body:not(.e-dark-mode))` แทนการเขียน `body.e-light-mode` ตรงๆ เพื่อสลับธีมแบบ zero-reload และคุมขนาดไม่ให้เกิน `anyComponentStyle` (`28kB/36kB`) — เนื่องจาก `app.scss` ใกล้เพดาน (`~32.7kB`) ให้วางคลาส Utility ร่วมของ Shell/Cosmic (`.bento-obsidian-panel`, `.cosmic-border-beam`, `.sidebar-score-card`) ไว้ใน `src/styles.scss` แทนการเพิ่มลง `app.scss`
  - แต่ง Syncfusion ที่ `src/styles/sf/_components.scss` เท่านั้น · ห้ามเขียนครอบ generic `button` หรือ `.e-control-wrapper { width: 100%; }` นอก `.field`/`.filter`/`.form-grid` · ห้ามใช้ `.e-chart` โดดๆ (ชนไอคอน `e-icons.e-chart` ให้ใช้ `ejs-chart, .e-control.e-chart`) · ห้าม `:hover transform` บน `.e-btn`/`.e-card`/`.e-dialog`/`.e-panel`
  - มือถือ ($\le 640$px): `.e-dialog` กว้าง `calc(100vw - 16px) !important` และ `.e-btn.e-small` สูงขั้นต่ำ `36px` · คอนเทนเนอร์รายการยาวใส่ `pb-16`/`pb-20` กันปุ่มลอย `ขึ้นบน` บังปุ่มท้ายหน้า · `ejs-toast` วาง Bottom-Right เสมอ · Global Filter เหลือปุ่ม「ตัวกรอง」+ ป็อปโอเวอร์ · drawer ใบงานเต็มจอ · Kanban/Gantt/Schedule เลื่อนในกรอบ · `.hub-underline-tab` สูงแตะ $\ge 40$px
- **Shell, AppBar, Unified Sidebar & Navigation**:
  - **หลังล็อกอินทุกสิทธิ์ → `/me`** (`login.ts` + Entra ID SSO `${APP_URL}/me` · Entra ID เท่านั้น) · เมนูแอดมินยังโผล่ตามสิทธิ์บน Sidebar
  - Sidebar (`#app-nav` กว้าง `244px` / พับ `64px` ต้องตรงกันทั้ง `app.scss` และ `src/styles.scss`): Desktop sticky `100vh`, Mobile fixed `z-index: 1200` · Active Pill วัดพิกัดด้วย `getBoundingClientRect()` + `ResizeObserver` · **Rail Navigation & Synchronized Tabs**: โหมดพับ 64px ไอคอนกึ่งกลางพร้อม `.saas-nav__rail-badge` ลอยมุมขวาบน · Hover แสดง `.nav-flyout` Glass Popover ทางขวา (หัวข้อ + `→` + เมนูลูก) · แถบแท็บด้านบน (`nav.shell-contextual-tabs`) ซิงก์ตรงกับเมนูลูกของ 10 Hubs (`isNavChildActive` รองรับ `?scope=`/`?tab=`) · ห้ามแยกเมนู `/me/*` ซ้ำ · โครงเมนู: พื้นที่ของฉัน · ภาพรวม & วิเคราะห์ (+รายคน·ดัชนี·AI·รายงาน) · จัดการงาน (Member:「งานของฉัน」· คิวจ่ายงาน=ชิปในงานรอจัด) · ทีม(+แจ้งเตือน) · คุณภาพ & คะแนน · ตรวจข้อมูล · องค์กร & บุคลากร · คะแนน: เกณฑ์ & รอบประเมิน (`/admin?tab=…`) · เชื่อมต่อ & ซิงก์ · สิทธิ์ & ทะเบียน · ⌘K ใช้ `leavesFor` จาก hub ชุดเดียวกัน · `matchNavId` ต้องตรง `SidebarSection.items[].id` · `/work/team-time` → `hub-work`
  - AppBar: ค้นหา · สถานะ API · แจ้งเตือน · สลับธีม — **ไม่**ใส่ชื่อหน้าซ้ำหัวหน้าเนื้อหา · **ไม่**ปุ่ม「ดูในมุม Member」· **ไม่**อวาตาร์/สลับบัญชี (โปรไฟล์+ออกจากระบบท้าย Sidebar)
  - `::ng-deep .shell-appbar.e-appbar` ต้องกำหนด `overflow: visible !important; z-index: 100 !important; flex-wrap: nowrap !important;` สูงคงที่ 56px และแผงลอยภายใน AppBar (เช่น `.navbar-search-panel`) ต้องใช้ `z-index: 1050` เพื่อไม่โดนตัดขอบหรือจมหลัง `.workspace-filter-bar` (`z-index: 25`)
  - Omnisearch (`⌘K`): ค้นโปรเจกต์ต้องเช็กทั้ง `String(p.id).includes(q)`, `name`, และ `identifier` และกรองตาม `effectiveAllowedTeams`
  - สวิตช์สถานะในหน้า (`/work` สัปดาห์/ถังวัน, `/mygit` inbox, `/admin/projects` เปิด-ปิด) ใช้ `app-filter-chips` — ห้าม segmented ปุ่มดิบ
- **DataGrid, Charts & Key Views**:
  - `app-sf-grid`: เมื่อไม่มีปุ่ม Toolbar ต้องคืน `[toolbar]="undefined"` (ห้ามส่ง `[]`) · เปิด Pagination เสมอ · คอลัมน์ตรึงใช้ `ViewportService` (`autoFreezeDesktop`: Desktop 2, Tablet 1, Mobile 0) พร้อมพื้นทึบ (`#0f172a` Dark / `#ffffff` Light) · เปลี่ยนคอลัมน์บน grid ที่ `enablePersistence` ต้องอัปเดต `id`
  - Shared UI (`src/app/shared/ui/`): `app-page-head`, `app-hero-band`, `app-section-card` (`panel`|`nested` — ห้ามห่อแผงด้วย div ขอบขาวดิบ), `app-status-badge`, `app-kpi-stat`, `app-person-avatar`, `app-ticket-assignee` (ทุกลิสใบงานมีรูปผู้รับ), `app-workspace-filter-bar`, `app-filter-chips`, `app-confirm-dialog`, `TicketDetailService.open(id)` (drawer ขวา)
  - **Cockpit (`/cockpit`)**: ล็อกความสูง `calc(100vh - 78px)` เฉพาะ `@media (min-width: 1200px) and (min-height: 850px)` นอกนั้นใช้ `min-height` + `overflow-y: auto` · ผูก `ResizeObserver` (debounce 150ms) · รองรับ Dual-Axis + `stripLines` และ Maximize Dialog · เรดาร์ 6 มิติต้องกว้าง $\ge 400$px · แถว 4 KPI ใช้ `.kpi-grid-4` explicit breakpoints (`4 → 2 → 1`) · หน้ากราฟ `/team` และ `/work/summary` ใช้ CSS Grid + `app-section-card` แทน `<ejs-dashboardlayout>`
  - **Enterprise Views**: `/work/handoff` (Stage Aging StackingBar + Blocker Matrix + Ping Teams), `/quality/audit` (DoD Gate + Pareto 80/20 Reopen), `/analytics/time-audit` (3-Way Time Matching), `/tickets/disputes` (`app-sf-splitter` ในหน้า), `/admin/snapshot-check` (Readiness + 4 Gates), `/admin/projects` & `/org/projects/:id` (4 แท็บ: Overview, Tickets, Multi-Repo Git & CI/CD + 1-Click สร้างใบงานจาก Unmatched Branch, Teams/Members), `/mygit` & `/workspace/people` (Directory การ์ดคน → Workspace รายบุคคล + แท็บ `Git & โค้ด`)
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
  - Assign คิว (`/work/queue`) & แก้วันบน Gantt (`/work/timeline`): เฉพาะ `admin` | `lead` (`canAssignWork`) · Gantt รองรับ `ProjectView`|`ResourceView` (sanitize `ResourceInfo`, ไม่เปิด work-unit recalc) และ `applyGanttDateEdit` ห้ามทับ `firstDueOn`
  - Kanban (`/work/board`): `admin`/`lead` ย้ายได้ทุกสถานะรวม `Done` (`canEditBoardPlanning`) · `member` ย้ายได้ถึง `Ready for QA` / `In QA` ห้ามปิด `Done` เอง (`canMoveWorkflowByRole`) · OP tickets: move PATCHes OP status first (`writebackWorkflowStatus`, Code Review has no OP status)
  - Writeback: `OPENPROJECT_WRITEBACK` (ค่าเริ่ม `false`) PATCH assignee/dates พร้อม Dialog ยืนยันเมื่อมี `opId` · Custom fields แก้ผ่าน `app-ticket-op-fields-editor` (`GET|PATCH /api/work-items/:id/op-fields`, ตรวจด้วย `POST /form` ก่อน PATCH ทุกครั้ง, `dryRun` ไม่บันทึก, รายการฟิลด์ใน `shared/domain/op-fields.ts`) · สร้างใบงานใหม่ผ่าน `app-ticket-op-create-dialog` (ปุ่ม「+ สร้างใบงาน」ใน `/work`, `POST /api/integrations/openproject/create-form|create-ticket`, ฟิลด์บังคับตาม type จากฟอร์ม myProject, เติมวันที่ Auto-SLA, ต้องเปิด writeback) · KPI Snapshot จับรายเดือน/ไตรมาส (`canCaptureKpi`) · Python Analytics Hub (`/insights`, `/api/analytics/report|run`)
- **OpenProject & GitLab Sync Invariants**:
  - **`firstDueOn` Protection**: ห้ามเขียนทับ `tickets.first_due_on` ที่มีค่าอยู่แล้วตอนซิงก์ OpenProject เด็ดขาด ยกเว้นมีรายการอนุมัติ `APPROVED` ใน `ticket_due_shifts`
  - **Policy & Auto-SLA Dates (`shared/domain/policy-sla.ts`)**: `myprojectplus.myhr.co.th` เก็บวันที่ใน Custom Fields (`customField43` Receipt, `customField44` Reply, `customField45` Plan, `customField46` CF Due, `customField163` Alert, `customField185` Policy, `220`/`219` Rootcause Tester → `bugCause`/`bugCauseDetail`, `215`/`217` → `problemCause`/`solution` (สำรอง `222`/`223`), `127`/`128`/`198`/`199` Test Failed/+1/Type/Detail, `48`/`47` Immediate ID/Effect) · ลำดับหา `dueOn` / `firstDueOn` แรกเข้าคือ `dueDate → cfDueDate → policyDate → planDate` · ใช้ `replyDate` เป็น Fair Cutoff (`devDeliveredOn`) fallback เมื่อไม่มี `readyForQaAt` · เมื่อเปิด Auto-SLA ให้บวกวันทำการข้ามเสาร์-อาทิตย์และติด `slaAutoFilled` (`Auto`) เฉพาะใน Scorecard (ห้าม Writeback ทับใบงานเดิมบน myProject ยกเว้นตอนสร้างใบใหม่ผ่าน `create-from-branch`)
  - **Alert Kind Exhaustiveness**: เมื่อเพิ่มชนิด `TicketAlert['kind']` ใน `shared/domain/alerts.ts` ต้องอัปเดตให้ครบ 4 จุดเสมอ: `ScorecardService` (`alert.kind === 'overrun' ? rules.overrun : rules.deadline`), `api-client.ts` (`sendTeams`), `teams-notify.ts` (`TeamsEventKind` + `messageFor`) & `pages/teams/teams.ts`, และ `integrations.controller.ts` (`sendTeams`)
  - **OpenProject Pagination & Custom Fields**: พารามิเตอร์ `offset` ของ API v3 คือ **1-based page number** ต้องเพิ่มทีละ `offset += 1` (ห้าม `offset += pageSize`) · `_links.customField1` = แผนก, `customField2` = ฝ่ายย่อย (`unit`), `customField3` = ตำแหน่ง (`job_title`)
  - **Team Staging & Visibility**: ช่วงทดสอบเฉพาะทีมใช้ `people.active = false` (ไม่ลบแถว) กรองผ่าน `listPeople(db, true)` · สิทธิ์ข้ามแผนกบังคับใช้ 2 ชั้นทั้ง Backend (`team_visibility_rules`, `user_allowed_teams`) และ Frontend (`WorkspaceScope.allowedTeams`) · Smart Merge Sync ของ `/admin/projects` ต้องรักษาค่า `active` และ `assignedTeamIds` เดิมเสมอ
  - **Incremental sync**: `since` = last success `started_at` − 10 min, `updatedAt` upper bound now+1d, watchdog catches missed cron ticks
  - **GitLab Sync**: ดึง MR, `reviewers`, `approved_by` (`/approvals`) และตรวจจับ Unmatched Branches เพื่อสร้างใบงาน myProject ผูกกลับอัตโนมัติ

## อย่าทำ

- อย่าแก้สูตรคะแนนโดยไม่รัน `npm run verify`  
- อย่า commit `.env`, `.agents/`, `.claude/`, `skills-lock.json`  
- อย่าเปิด `OPENPROJECT_WRITEBACK=true` เป็นค่าเริ่มต้น  
- อย่าปล่อยให้ขนาดไฟล์ Rule ใดเกิน `24,000` bytes (ป้องกันระบบตัดทอน Context)  
