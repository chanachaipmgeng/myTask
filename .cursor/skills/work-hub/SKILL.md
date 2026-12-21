---
name: work-hub
description: >-
  Extend the /work hub views (Summary, Timeline Gantt, Backlog, Board, List),
  Person Workspace, and shared work-views / workspace-scope domain. Use when
  editing src/app/pages/work, person-workspace, work-views.ts, workspace-scope,
  or changing work navigation/tabs.
---

# ฮับ `/work`

## โครง

- Shell: `src/app/pages/work/work-shell.*` + `WorkHubFilter` (สัปดาห์ + ถังวัน + ค้นหา + `scope` mine|team + `assigneeId`) · **ทีม/โปรเจกต์/สายจาก `WorkspaceFilter`** · sync รวม `teamId` ว่าง · **ไม่** persist team/track ใน sessionStorage
- Routes: `/work` (ทีม · `admin`/`lead` · `data.scope = 'team'`; member บังคับ mine) · Children: `summary` | `timeline` | `backlog` | `board` | `list` | `queue` | `handoff` | `team-time` · `/queue` redirect → `/work/queue`
- Handoff: ฐานจาก `workspace.applyToTickets` + `computeHandoffSlaSummary` (ไม่ใช้ handoffReport ทั้ง org ดิบ)
- Hub คน: `/workspace/people` แท็บ พนักงาน|ทีม · `/org/teams` redirect → `?view=teams` · skill เกี่ยว: `.cursor/skills/workspace-filter/SKILL.md`
- Member Sidebar ป้าย `hub-work` = **งานของฉัน** · `matchNavId('/work/team-time')` = `hub-work`

## มุมมอง

| แท็บ | UI | โดเมน / บริการ |
|---|---|---|
| Summary | `app-kpi-stat` + Chart / DashboardLayout + `ejs-message` (MD Mandate) | `workSummaryStats` (+ `assigneeId` เมื่อ mine) |
| Timeline | `ejs-gantt` · ทีม: สวิตช์ ProjectView/ResourceView + แก้วันถ้า `canAssignWork` · ของฉัน: ProjectView อ่านอย่างเดียว | `workGanttTasks`, `applyGanttDateEdit` |
| Backlog | Grid ใน `section-card` · ทีม = Backlog หรือยังไม่มีผู้รับ · ของฉัน = Backlog ที่ assign ให้ฉัน · grid id คนละชุด | `workBacklogRows` |
| Board | Kanban + Swimlane (ของฉันไม่มี swimlane ตามคน) + Dialog + Delivery Timeline | `workflow` + filter ตาม `assigneeId` |
| List | Grid งาน · grid id คนละชุดระหว่างทีม/ของฉัน · ปุ่ม `ดูสรุป` → `TicketDetailService.open` | `workListRows` |
| คิวจ่ายงาน | เฉพาะ `/work/queue` (และฮับทีมใน org) · หน้า `QueuePage` เดิม · member ถูกส่งกลับบอร์ด | `planNewWork` + assign |
| Handoff | เฉพาะ `/work/handoff` · คลิกรหัสใบเปิด drawer | `multi-team` / Scorecard handoff report |
| Board block | `app-confirm-dialog` · edit dialog `#editDialog` · ปุ่ม「ดูรายละเอียด」→ drawer | workflow guards |

## รายละเอียดใบงานกลาง (drawer ขวา)

- บริการ: `src/app/core/ticket-detail.service.ts` — `open(id)` / `close()`
- UI: `src/app/shared/ui/ticket-detail-dialog/` (`app-ticket-detail-dialog`) = `ejs-sidebar` Right · Over · ~560px · แท็บ รายละเอียด/เวลา/MR/ประวัติ
- ติดตั้งครั้งเดียวใน `app.html` — หน้าอื่นแค่ `inject(TicketDetailService).open(id)`
- ต่อจุดเข้า: List · Backlog · Queue · Tickets · Disputes · Quality/Time-audit · MyGit · Summary · Team-time · ค้นหาโกลบอล · แจ้งเตือน AppBar · Person Workspace · My Workspace · Gantt (`rowSelected`/`taskbarClick`) · Schedule · Handoff
- อย่าใช้ Over drawer แทนคอลัมน์ขวาของ `/schedule` หรือ splitter ของ disputes — drawer ใบงานอยู่ระดับ shell

## Bento Grid Cockpit (`/cockpit` & `/me/cockpit`)

แดชบอร์ดสไตล์ Bento แบบ 100vh Viewport Fit สำหรับห้องบัญชาการ:
- **Team Cockpit (`/cockpit`)**: กรองข้อมูลระดับทีมทั้งหมด รองรับสิทธิ์ `lead` และ `admin`
- **Personal Cockpit (`/me/cockpit`)**: กรองเฉพาะงานของตนเอง (`scope === 'mine'`) รองรับทุกสิทธิ์
- **สถาปัตยกรรมเลย์เอาต์ (3 Tiers)**:
  - Tier 1: แถบ MyHR Blue แถวเดียว (Index, WIP MD, On-Time %, DoD Gate %)
  - Tier 2: กราฟภาระงาน 60% (`StackingArea`: Planned vs Unplanned vs MD) + กราฟแนวโน้ม 40% (OLS Trendline)
  - Tier 3: 3 คอลัมน์ปฏิบัติการ (DoD Gate Donut + Stage Aging SLA Stacked Bar + AI Bottlenecks & Risk Radar)
- **TV Mode & Maximize Dialog**: รองรับการเปิดฉายจอทีวี (TV Presentation Mode) และการกดปุ่ม `[ ⛶ ]` ขยายกราฟพร้อมแสดงตารางตัวเลขแจกแจงเชิงลึก

## Shared UI (`src/app/shared/ui/`)

ใช้ซ้ำข้ามหน้า: `app-page-head`, `app-section-card`, `app-status-badge`, `app-form-field`, `app-flash-messages`, `app-filter-chips` (สวิตช์สถานะ/แท็บอินบ็อกซ์มาตรฐาน — ห้าม segmented ปุ่มดิบ), `app-confirm-dialog` (Fade) · KPI: `app-kpi-stat` (layout/trend/progress/sparkline/skeleton) · tone: `badge.ts` · แถวสถิติทุกหน้าต้องเรียก `app-kpi-stat` ห้ามห่อ `kpi-value` ดิบ · Toast ผ่าน `ShellNotice` (typed) · AppBar แจ้งเตือน = ปุ่มไอคอน `e-warning` + `e-badge-notification e-badge-overlap` · โปรไฟล์/ออกจากระบบอยู่ท้าย Sidebar · หลังล็อกอินทุกสิทธิ์ไป `/me`

### มือถือ (≤640px)

- Global Filter: ซ่อนช่องเดสก์ท็อป · เปิดป็อปโอเวอร์「ตัวกรอง」
- `TicketDetailService` drawer กว้างเต็มจอ (`ViewportService.isMobile`)
- Kanban `.pipeline-board` / Gantt / Schedule เลื่อนในกรอบ ไม่ดันทั้งหน้า
- `.hub-underline-tab` สูงแตะ ≥40px · รายการยาวเว้น `pb` กันปุ่มลอย

## Syncfusion style layers

1. Theme CSS — `assets/themes/tailwind3(.css|-dark.css)` ผ่าน `#sf-theme-link`
2. App tokens / layout — `src/styles.scss`
3. จุดกลางแต่ง SF — `src/styles/sf/` (`_components.scss`: buttons scoped, grid frozen, kanban `.pipeline-board`, gantt/schedule ขอบเบา)

อย่ากระจาย override Syncfusion กลับไปใน component SCSS หรือ `styles.scss` โดยไม่จำเป็น · ห้าม `transform` บนปุ่ม/dialog · ห้าม `overflow:hidden` บน Gantt โดยไม่จำเป็น

## DataGrid cell polish (แนว Essential UI Kit — จุดๆ)

ตารางหลัก (`/work/list`, `/people`, `/tickets`) ใช้ cell template ไม่ยกบล็อก UI Kit ทั้งชุด:
- สถานะ/แผน/แจ้งเตือน → `app-status-badge` + tone map ใน `shared/ui/badge.ts`
- ดัชนีคน → `ejs-progressbar` สั้นในเซลล์ (`.grid-index-cell` ใน `styles/sf`)
- Search ใน grid toolbar เมื่อยังไม่มีช่องค้นหาภายนอก
- `/work/list` มีคอลัมน์ Action ปุ่ม `ดูสรุป` เปิด drawer · grid id `work-operational-list-grid-v4` / `my-work-operational-list-grid-v4`
- เพิ่มคอลัมน์บน grid ที่ `enablePersistence` → เปลี่ยน `id` หรือล้าง `localStorage` key `grid…` ไม่งั้นคอลัมน์ใหม่ไม่โผล่

## กฎ

- คำนวณแถวในโดเมนก่อน bind UI
- เก็บ `/tickets` เป็นตารางคะแนน (มี `ejs-accordion` ยุบฟอร์มนำเข้า/เพิ่มใบงาน, `frozenColumns="2"`, Export/Aggregate) — อย่าทำ List ใน `/work` ให้เป็นตารางคะแนนซ้ำ
- มีปุ่มสลับหน้าระหว่าง `/work` กับ `/tickets`
- `/pipeline` → `/work/board`
- Gantt เปิดแก้ไข `StartDate`/`EndDate` เฉพาะ `admin`/`lead` (`canAssignWork`) โดยใช้ `applyGanttDateEdit` ที่ห้ามทับ `firstDueOn` เด็ดขาด
- Resource View: กรอง/clone `ResourceInfo` ให้เหลือเฉพาะคนที่รู้จักและมี `resourceId` · ในโหมด resource ซ่อนคอลัมน์ `TaskID` (ไม่ตั้งเป็น primary) · หลัง `created` เรียก `treeGrid.refresh()` / `expandAll` · baseline แสดงเฉพาะ ProjectView
- บน Board: `member` ย้ายการ์ดได้ถึง `Ready for QA` / `In QA` ห้ามปิดเข้า `Done` เอง และแก้ได้เฉพาะฟิลด์ส่งมอบ (`mrLink`, `pocResult`, `bugCause`) พร้อมแสดง Delivery Timeline + Activity Log ใน Dialog
- `/tickets/disputes`: ใช้ `ejs-splitter` 2 บานในหน้า — ห้าม Over drawer ทับตาราง
- ตารางหลัก (`/tickets`, `/work/list`): เปิด `[enablePersistence]="true"` เพื่อจดจำการตั้งค่าคอลัมน์ของผู้ใช้
- โครงสร้าง Sidebar: flat hubs + Sticky Pinning (100vh) · สลับพับ `244px`/`64px` ผ่าน `.nav-toggle`
- การตรวจผลงาน 1-on-1 (`/people/:id`): มีปุ่ม `prevPerson` / `nextPerson` · AI Coach ใช้ `ejs-textbox` + ผลลัพธ์ใน `e-card` · ทางเข้าทีมคนที่ `/workspace/people`
- UI chrome: ใช้ shared UI ด้านบน · ห้ามห่อใหม่ด้วย Tailwind `rounded-xl … shadow-sm`
- หลังแก้โดเมน / workspace-scope / มุมมอง: เพิ่ม assert ใน `scripts/verify-scores.ts` แล้ว `npm run verify`
