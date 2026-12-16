---
name: workspace-filter
description: >-
  Own Global WorkspaceFilter vs page-local filters (work hub, Person Workspace,
  team dashboard, handoff, schedule). Use when editing workspace-filter.ts,
  work-hub-filter, person-workspace, team-dashboard, work-handoff, schedule,
  app.ts nav labels, or diagnosing sticky team/person leaks across hubs.
---

# Global Filter + เจ้าของตัวกรองตามหน้า

## หลัก

- **ไม่**สร้างหน้ากรองกลางใหม่ — คงแถบ Global Filter สำหรับ `/cockpit` `/team` `/work` `/people` `/quality` `/mygit` `/schedule`
- แต่ละหน้าเป็นเจ้าของมิติที่ตัวเองควรมี; ห้ามรั่ว `personId` / `teamId` ข้าม hub โดยไม่ตั้งใจ

## `WorkspaceFilter` (`src/app/core/workspace-filter.ts`)

| สัญญาณ | ความหมาย |
|---|---|
| `teamId` | ว่าง = ทุกทีมในองค์กร/สิทธิ์ (ค่าเริ่มต้น; **ห้าม** auto-set เป็น `selfTeamId`) |
| `track` | ชิป 6 สาย + All |
| `personIds` | ไม่ได้อยู่บนแถบ Global — เลือกคนในการ์ดของหน้า ว่าง = ทุกคนในทีมปัจจุบัน · member ยังถูกบังคับเป็น self ใน `scope()` |
| cycle / from / to / year / statusScope / project / type | ตาม URL |

- `clear()` → `teamId = ''` (ทุกทีม) ไม่คืนทีมตัวเอง
- `teamOptions` ต้องมีทุกทีมใน `allowedTeams` แม้ยังไม่มีพนักงาน active
- **แอดมินเห็นทุกทีมเฉพาะเมนูกลุ่มแอดมิน** (`isAdminAreaPath` = hub ใน `MANAGEMENT_HUB_ITEMS` + `/org` `/projects`) — หน้าอื่นใช้ `WorkspaceFilter.allowedTeams()` = ทีมตัวเอง + Matrix + override (คิดแบบ lead) · คำขออ่าน (GET ยกเว้น `/api/bootstrap*`) ส่ง `X-Team-Scope: home` ให้ `VisibilityScopeService` จำกัดชุดเดียวกัน · เขียน (PATCH/POST) คงสิทธิ์แอดมินเต็ม · ห้ามอ่าน `scorecard.effectiveAllowedTeams()` ตรงในหน้า
- `applyToPeople` / `applyToTickets` อ่านจาก `scope()` + `effectiveAllowedTeams`
- API bootstrap/list ต้องกรอง visibility ฝั่งเซิร์ฟเวอร์ด้วย (`computeEffectiveAllowedTeams`)

## เจ้าของตามหน้า

| พื้นผิว | เป็นเจ้าของ | ห้าม |
|---|---|---|
| Global Filter | เฉพาะมิติใน `pageFilterProfile` ของเส้นทางนั้น (งานทีม = ทีม/โปรเจกต์/ชนิด · ภาพรวม = ทีม/สาย/รอบ) | ช่องพนักงานและปุ่มเฉพาะฉันบนแถบ Global · ส่ง `person` ข้ามหน้า |
| `/work` (`WorkHubFilter` + `TicketBrowseState`) | คนและสถานะใบงานร่วมกันทุกแท็บ · สัปดาห์/ถังวัน/ค้นหาเฉพาะ `/work/list` | persist ทีม/สาย · ให้สัปดาห์ไปกรองบอร์ดหรือไทม์ไลน์ |
| Person WS | directory search/sort/view คน\|ทีม · **route** `/workspace/people/:id` | `setPerson` ตอนคลิกการ์ด — เจาะรายการงานส่ง `focus` ให้หน้างาน ไม่เขียน `person` ลง Global |
| `/team` | การ์ดทีมที่ดูแล → `setTeam` · roster คลิกได้ | member: roster ต้องเป็นทั้งทีม (อย่าใช้ `applyToPeople` ที่ force self สำหรับรายชื่อ) |
| `/work/handoff` | SLA chips ของหน้า | ฐานรายงานต้องมาจาก `applyToTickets` (ไม่ใช่ handoffReport ทั้ง org ดิบ) · track sync Global |
| `/schedule` โหมดทีม | คนในหน้า (ไม่เขียน Global) · resource page size / day filter | dropdown ทีมเรียก `workspace.setTeam` · dropdown คนอยู่แค่หน้าปฏิทิน |
| `/admin/projects` | `filterTeam` ของแคตตาล็อก | ไม่ผูก Global |
| `/quality/tickets` | ค้นหา + ชิปสถานะ/จัดกลุ่ม | dropdown สาย/ชนิดในหน้า — ใช้แถบหลัก (`team`/`track`/`type`) จุดเดียว |
| `/workspace/people` | ค้นหา/เรียง/มุมมอง | ชิปสายในหน้า — สายอยู่บนแถบหลัก |

## Nav ที่เกี่ยวข้อง

- Admin Sidebar: รายการเดียว **พนักงาน & ทีม** → `/workspace/people`
- `/org/teams` → `RedirectOrgTeamsHub` → `/workspace/people?view=teams`
- Member: ป้าย `hub-work` = **งานของฉัน**
- `matchNavId`: `/work/team-time` → `hub-work` (ไม่ใช่ `hub-team`)

## ตรวจ

1. เลือกคนในรายการงาน → ไป `/cockpit` ต้องไม่มี `?person=` และแถบบนไม่มีช่องพนักงาน
2. ล้าง Global → ทีมเป็น「ทุกทีม…」ไม่กระโดดทีมตัวเอง
3. Member `/team` เห็นสมาชิกหลายคนในทีม · Sidebar มี「งานของฉัน」สองจุด (home + work) ได้ตามดีไซน์
