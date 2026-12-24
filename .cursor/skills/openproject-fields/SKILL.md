---
name: openproject-fields
description: >-
  Map myProject (OpenProject) standard and custom fields into Ticket model and
  Integrations UI, plus GitLab MR sync and Teams Webhook configuration. Use when
  adding CF keys, changing openproject.mapper/client/sync, Integrations page,
  or documenting recommended OP fields for KPI.
---

# แมปฟิลด์ myProject & Integrations

## ไฟล์หลัก

- `server/src/integrations/openproject/openproject.mapper.ts` — `OpenProjectMapping`, `mapWorkPackage` (รวม `_links.parent` → `opParentId`/`parentId`), helpers
- `server/src/integrations/openproject/openproject.client.ts` — `patchAssignee`, `patchDates`
- `server/src/integrations/openproject/openproject.sync.ts` — `sync`, `writebackAssignee`, `writebackDates`
- `server/src/api/integrations.controller.ts` — OpenProject, GitLab MR sync (`gitlab`), Teams Webhook (`teams`)
- `src/app/pages/integrations/` — `ejs-tab` 3 ระบบ (OpenProject, GitLab, Microsoft Teams) + ตารางสถานะ/ประเภทจากทะเบียนระบบ (อ่านอย่างเดียว) + ฟอร์ม `customFields`
- `docs/คู่มือ.md` — ตารางฟิลด์แนะนำและตัวอย่าง `.env`
- `server/test/unit/openproject.mapper.spec.ts` & `openproject.client.spec.ts` — เทสแมปและ PATCH

## ขั้นตอนขยาย CF

1. เพิ่มคีย์ใน `customFields` ของ interface + `DEFAULT_OPENPROJECT_MAPPING`
2. อ่านด้วย `customValue` + helper (`asBool`, `asStoryPoint`, …)
3. ใส่ใน `base` ticket; ตอน merge ทับเฉพาะเมื่อมีค่าจาก CF (คงฟิลด์โลคอล)
4. เพิ่มแถวใน Integrations `customFieldRows`
5. อัปเดตตารางในคู่มือ
6. เพิ่ม/ขยาย unit test แล้ว `npm --prefix server run test`

## Policy & SLA Custom Fields (`myprojectplus.myhr.co.th`) & Auto-SLA Engine

ค่าเริ่มต้นใน `DEFAULT_OPENPROJECT_MAPPING` ที่สแกนจาก Schema จริงของ `myprojectplus.myhr.co.th`:
- `receiptDate` (`customField43` · `Receipt Date`): วันรับเรื่อง (Fallback จาก `startDate` หรือ `createdAt` เมื่อเปิด Auto-SLA)
- `replyDate` (`customField44` · `Reply Date`): วันส่งมอบ/ตอบกลับ ใช้เป็น Fair Cutoff (`devDeliveredOn`) เมื่อใบงานไม่มีเวลาเข้า `Ready for QA`
- `planDate` (`customField45` · `Plan Date`): วันตามแผน
- `cfDueDate` (`customField46` · `Due Date`): วันกำหนดส่งฝั่ง Custom Field
- `alertDate` (`customField163` · `Alert`): วันเตือนล่วงหน้าก่อนครบ Policy SLA (ออกแจ้งเตือน `policy-alert`)
- `policyDate` (`customField185` · `Policy Date`): เส้นตาย Policy SLA (ออกแจ้งเตือน `policy-breach` และอยู่ในลำดับ Fallback ของ `dueOn` / `firstDueOn` แรกเข้า)
- `unitTest` / `checkPass`: หลักฐาน DoD จาก myProject (อ่านอย่างเดียวใน drawer · ไม่ writeback) — discover จับชื่อ `Unit Test` / `Check pass` / `Check score`

การสแกนจับคู่ฟิลด์อัตโนมัติ & กฎ Auto-SLA (`shared/domain/policy-sla.ts`):
- `POST /api/integrations/openproject/discover-fields` (`@Roles('admin', 'lead')`) สแกน `_links.schema` จาก Work Packages ล่าสุด แล้วเรียก `autoMatchCustomFieldsFromSchema()` คืน `fields` + `suggested` ให้หน้า `/integrations`
- `resolveTicketSlaAndDueDates()` คำนวณวันทำการ (จันทร์–ศุกร์ ข้ามเสาร์–อาทิตย์) ตาม `mapping.autoSla` (`Bug-Investigate: 2`, `Bug-Fix: 3`, `Ops: 2`, `Spike: 3`, `Feature/CR/TechDebt: 5`, `alertLeadWorkingDays: 1`) เฉพาะช่องที่ว่าง พร้อมติดป้าย `slaAutoFilled` (`Auto`) โดยไม่เขียนทับ myProject เดิม และรักษา `firstDueOn` Lock Invariant เสมอ
- เมื่อกด `+ สร้างใบงาน` จาก Unmatched Git Branch (`POST /api/integrations/openproject/create-from-branch`) ระบบจะส่ง `receiptDate`, `alertDate`, `policyDate` และ `dueDate` ตามกฎ Auto-SLA ขึ้น myProject ตั้งแต่วินาทีที่สร้างใบงาน

## OpenProject User Sync & Custom Fields

โครงสร้างข้อมูลผู้ใช้จาก `/api/v3/users`:
- `id`: หมายเลขผู้ใช้ OpenProject (ผูกลง `people.openproject_user_id`)
- `name`, `firstName`, `lastName`, `login`, `email`, `avatar`
- `_links.customField1.title`: แผนกหลัก (`RD-Research and Development`, `OP-Operations`, ฯลฯ)
- `_links.customField2.title`: ฝ่ายย่อย (`RD-Researching`, ฯลฯ)
- `_links.customField3.title`: ตำแหน่งงาน (`RD-Application Developer`, `RD-Quality Assurance`, ฯลฯ)

การซิงค์พนักงาน (`POST /api/integrations/openproject/sync-users`):
1. จับคู่กับพนักงานเดิมตาม `openprojectUserId` -> `email` -> `login` -> `login prefix`
2. ดึงรูปโปรไฟล์เก็บลง `people.avatar_url` และตำแหน่งลง `people.job_title`
3. แมปแผนกจริง → `teamId = slugify(department)` + สายงาน 6 สายผ่าน `mapDepartmentToTeam` (ไม่บังคับ `team_id = 'rd'`)
4. สถานะ `active` ตาม `OPENPROJECT_TEAM_STAGING` + `isPersonActiveForStaging`:
   - `all` (ค่าเริ่ม): ทุกคนที่ไม่ได้ locked เป็น active
   - `rd` (POC): เฉพาะแผนก R&D เป็น active · แผนกอื่นถูกปิดหลัง sync

## Assign / Dates Writeback & Integrations (P1–P2 ปิดแล้ว)

- API assign & dates: `@Roles('admin', 'lead')` ใน `work-items.controller.ts` (`POST /api/work-items/:id/assign` และ `POST /api/work-items/:id/dates`)
- UI: `canAssignWork` + ปุ่มรับข้อเสนอใน `/queue` (Dialog ยืนยันเมื่อ `writeback && opId`) + แก้วันเริ่ม/ส่งบน `/work/timeline`
- `OPENPROJECT_WRITEBACK=true` → PATCH assignee หรือ startDate/dueDate หลังอัปเดตสำเร็จ; ล้มแล้วคืน `writebackError` (ไม่ทับ `firstDueOn`)
- อย่าเปิด writeback เป็นค่าเริ่ม; อย่าทำ toggle จาก UI โดยไม่ผ่านแผน
- GitLab MR sync (`POST /api/integrations/gitlab/sync`) ใช้ `shared/domain/gitlab-mr.ts` จับคู่รหัสใบงานและอัปเดต `mrLink`/`reviewRounds`/`reopenCount`
- Teams Webhook (`POST /api/integrations/teams/send`) ส่งแจ้งเตือน `deadline`/`overrun` ผ่าน `TEAMS_WEBHOOK_URL` หรือค่าที่ตั้งในตาราง `connections` (`id='teams'`)

## Git Branch & myProject Smart Ticket Creation

- `POST /api/integrations/gitlab/sync-branches` และ GitLab Webhook (`POST /api/integrations/gitlab/webhook`):
  - สกัดรหัสใบงานอัตโนมัติด้วย `parseTicketIdFromBranch()` ใน `shared/domain/git-branch.ts`
  - หากพบรหัสใบงาน ให้ผูกอัตโนมัติเข้ากับตั๋วงาน
  - หากเป็น Unmatched Branch ให้แสดงปุ่ม `+ สร้างใบงาน` บนหน้า `/mygit` และแท็บ `Git & โค้ด` ใน `/workspace/people`
- `POST /api/integrations/openproject/create-from-branch`:
  - สร้าง Work Package บน myProject REST API v3 ผ่าน `OpenProjectClient.createWorkPackage(projectId, payload)`
  - สกัดชื่อใบงานจาก branch ด้วย `cleanBranchToTicketTitle()`
  - บันทึกลงตาราง `git_branches` และผูกเชื่อมโยงทันที

## ข้อจำกัด

- ค่า mapping ว่างหรือ `customField\d+` เท่านั้น (`validateMapping`)
- `hoursPerMd` ค่าเริ่ม 6
