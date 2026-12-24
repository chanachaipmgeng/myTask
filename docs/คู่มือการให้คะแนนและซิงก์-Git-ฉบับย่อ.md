# คู่มือระบบการให้คะแนน ฟิลด์ที่ใช้ และกลไก Auto / Merge / ซิงก์ Git (ฉบับโฟกัส)

เอกสารฉบับนี้สรุปเฉพาะ **กลไกการให้คะแนนทั้งหมด ฟิลด์ข้อมูลทุกตัวที่เกี่ยวข้อง วิธีการทำงานของ Auto-SLA / Git Merge / ซิงก์อัตโนมัติ** และ **ตัวอย่างการคำนวณจริงของพนักงาน 1 คนตั้งแต่รับงานจนปิดงวดเดือน** โดยไม่อธิบายรายละเอียดหน้าจออื่นที่ไม่เกี่ยวข้อง

> **อ้างอิงสูตรจากโค้ดจริง:** `shared/domain/scoring.ts` · `shared/domain/policy-sla.ts` · `shared/domain/kpi-snapshot.ts` · `server/src/integrations/gitlab/` · `server/src/integrations/openproject/`  
> **เอกสารคู่กัน:** [คู่มือโฟลว์และสูตรคำนวณฉบับเต็ม](./คู่มือโฟลว์-เงื่อนไข-การคำนวณ-และการวิเคราะห์.md) · [คู่มือแยกตามบทบาท](./คู่มือการใช้งานหน้าจอ.md) · [สารบัญรวม](./คู่มือ.md)

> **มีอะไรใหม่:** ดู [CHANGELOG.md](../CHANGELOG.md) · ทุกการเขียนกลับ myProject ต้องเปิด `OPENPROJECT_WRITEBACK=true` ก่อน (ค่าเริ่ม `false`) และมี dialog ยืนยันก่อนบันทึกจริง

---

## บทที่ 1: โครงสร้างการให้คะแนนทั้งหมด (Scoring System)

### 1.1 คะแนนรายใบงาน (เต็ม `100 คะแนน` — คิดเมื่อปิดใบงาน `closed = true`)

ใบงานที่ยังไม่ปิด (`closed = false`) จะยังไม่ถูกนำมาคิดคะแนนเฉลี่ย เพื่อไม่ให้ดัชนีตกหล่นระหว่างกำลังทำ เมื่อปิดงานแล้วจะคิดจาก **4 แกน (40 + 20 + 20 + 20 = 100)** — เป็นค่าเริ่มต้น Admin ปรับน้ำหนักได้ที่ `/admin/rubrics` (เกณฑ์ `RUB-TICK-STD`, ต้องรวม 100):

| แกนคะแนน | เต็ม | เงื่อนไขได้คะแนนเต็ม | เงื่อนไขได้ครึ่งหนึ่ง | ได้ 0 คะแนน |
|---|---:|---|---|---|
| **1. ส่งตรงสัปดาห์ (Plan / Week)** | **40** | `weekOffset ≤ 0` (ส่งเข้า `Ready for QA` ทัน `firstDueOn`) | `weekOffset = 1` (**20 คะแนน** — เลื่อน 1 สัปดาห์) | `weekOffset ≥ 2` |
| **2. ความแม่นยำเวลา (Tiered Accuracy)** | **20** | `Ratio = Net Actual MD ÷ Estimate MD` อยู่ในช่วงมาตรฐานตาม Size | อยู่ในช่วงอนุโลมตาม Size (**10 คะแนน**) | นอกช่วงอนุโลม หรือลงเวลาแล้วแต่ไม่มี Estimate · ปิดโดยไม่ลงเวลา ได้ 20 เต็มไปก่อนโดยยังไม่ได้วัด |
| **3. คุณภาพรีวิวโค้ด (Code Review)** | **20** | `reviewRounds ≤ 2` และ `blocker = false` | `reviewRounds = 3` (**10 คะแนน**) | `reviewRounds ≥ 4` หรือติด `blocker` |
| **4. ไม่เปิดแก้ซ้ำ (No Reopen)** | **20** | `reopenCount = 0` | `reopenCount = 1` (**10 คะแนน**) | `reopenCount ≥ 2` |

> **ใครได้คะแนน Dev ของใบ:** ระบบใช้ฟิลด์ **Programmer (`customField42`)** ของ myProject เป็นเจ้าของงานหลัก ถ้าว่างจึงใช้ **Assignee** · ผู้ที่ถือใบอยู่ตอนนี้ (เช่น QA ช่วงตรวจ) แสดงแยกเป็น「ผู้ถือใบตอนนี้」และไม่ได้คะแนน Dev ของใบนั้น · จึงต้องใส่ Programmer ก่อนส่งใบต่อ (งานรอจัด → ชิป「รอใส่ Programmer」) · ใบ myProject ที่ลากเข้า「ปิดแล้ว」บนบอร์ด (หลังกดยืนยัน) จะถูกปิดบน myProject เป็น `*Tested and Implement` และเข้าคิดคะแนน — member ปิด Done เองไม่ได้

### 1.2 ตารางขนาดงาน (Size), กรอบความแม่นยำ และ `Net Actual MD`

- **ฐานเวลา:** `1 Man-day = 6.0 ชั่วโมงโฟกัส` (`hoursPerMd = 6`)
- **สูตรเวลาทำงานสุทธิ (`Net Actual MD`):**
  ```
  Net Actual MD = max(0, Actual MD − pausedDays − (blockedHours ÷ 6) − (qaWaitHours ÷ 6))
  Ratio         = Net Actual MD ÷ Estimate MD
  ```
- **กรอบความแม่นยำแยกตามขนาดงาน (Tiered Tolerance):**

| Size | Story Points | Standard MD | ชั่วโมงมาตรฐาน | กรอบได้เต็ม **20 คะแนน** | กรอบได้ **10 คะแนน** |
|---|---:|---:|---:|---|---|
| **XS** | 1 | 0.25 MD | 1.5 ชม. | `0.50x – 2.00x` | `0.30x – 2.50x` |
| **S** | 2 | 0.50 MD | 3.0 ชม. | `0.50x – 2.00x` | `0.30x – 2.50x` |
| **M** | 3 | 1.00 MD | 6.0 ชม. | `0.80x – 1.50x` | `0.50x – 2.00x` |
| **L** | 5 | 2.00 MD | 12.0 ชม. | `0.85x – 1.30x` | `0.70x – 1.60x` |
| **XL** | 8 | 3.00+ MD | 18.0+ ชม. | `0.85x – 1.30x` | `0.70x – 1.60x` |

### 1.3 กติกาคุ้มครองความเป็นธรรม (Fairness Rules)

1. **Fair Cutoff Rule (ตัดเวลาที่ `Ready for QA`)**: ความตรงเวลา (`weekOffset`) ของ Dev วัดจากวันที่ลากการ์ดเข้า **`Ready for QA` ครั้งแรก (`readyForQaAt`)** (หรือ fallback ที่ `Reply Date` จาก myProject) เทียบกับ `firstDueOn` — **เวลารอคิว QA (`qaWaitHours`) ไม่หักคะแนนส่งตรงเวลา และถูกหักออกจาก `Net Actual MD` ก่อนคิดความแม่นยำ** · R&D ที่เปิดใบหลังทำงานเสร็จวัดจากวันส่งจริงที่กรอกไว้ (Reply Date ก่อนวันเปิดใบ)
2. **การล็อก `firstDueOn`**: เมื่อใบงานเข้าครั้งแรก ระบบเลือกวันกำหนดส่งตามลำดับ **`dueDate → cfDueDate (CF46) → policyDate (CF185) → planDate (CF45)`** แล้ว **ล็อกค่าใน `first_due_on` ห้ามซิงก์รอบถัดไปเขียนทับ** (จะเปลี่ยนได้เฉพาะคำขอเลื่อนวันที่อนุมัติแล้วใน `ticket_due_shifts` หรือ MD Mandate Auto-Shift เท่านั้น) · ถ้า `dueDate` อยู่ก่อนวันเปิดใบ (ใบลูกติดวันมาจากใบแม่) ระบบใช้ Policy Date ที่คนกรอกแทน และยังไม่ล็อกจนกว่าจะมีคนกรอกหรือปิดใบ
3. **ข้อยกเว้นคุ้มครองคะแนน (`Exempt Variance`)**: หากใบงานได้รับอนุมัติรหัสเหตุผล **`REQ`** (เปลี่ยน Requirement), **`BLK`** (ติดบล็อกภายนอก), **`ENV`** (ปัญหา Server/Environment) หรือถูกพักงานจาก **`[MD-DIRECT]` (`pausedDays > 0`)** → ระบบให้ **Plan `40` + Accuracy `20` เต็มอัตโนมัติ** เหลือวัดเพียง Review (`20`) และ No Reopen (`20`)
4. **เครดิตการช่วยทีม & งานร่วมหลายคน**:
   - **Peer Review Credit**: ผู้ตรวจและ Approve MR (`approvedBy` / `reviewers`) ได้รับเครดิต **10–15% ของ `estimateMd`**
   - **QA Credit**: ทีม QA ที่ตรวจรับและปิดงานได้รับเครดิต **15–20% ของ `estimateMd`**
   - **Split Effort**: งานทำร่วมกันหลายสายงานแบ่งสัดส่วนผ่าน `ticket_allocations` (`isSplitEffort = true`)

### 1.4 สูตรดัชนีพัฒนาการรายบุคคล (6 สายงาน · เป้ามาตรฐาน `75`) & โควตาสัปดาห์

![สูตรคำนวณคะแนน 100 คะแนนและดัชนี 6 สายงาน](./images/diagrams/06-scoring-decision-tree.png)

| สายงาน | สูตรคำนวณดัชนีพัฒนาการ (`developmentIndex`, เต็ม 100 · เป้า 75) |
|---|---|
| **`IMP` (Implement)** | `(50% × คะแนนถ่วงน้ำหนักใบงาน) + (20% × ส่งตรงแผน) + (15% × ความแม่นยำ) + (15% × คุณภาพไม่แก้ซ้ำ)` |
| **`RND` (R&D)** | `(40% × Feature/CR ผ่าน DoD) + (25% × คุณภาพ Spike Time-box) + (20% × MD รับเข้า/วางแผน) + (15% × รีวิว & ไม่ Reopen)` |
| **`QA`** | `(40% × คะแนนถ่วงน้ำหนัก) + (25% × ความแม่นยำ) + (20% × คุณภาพ) + (15% × DoD/ส่งตรงแผน)` |
| **`UXBA`** | `(40% × ความแม่นยำ) + (25% × คะแนนถ่วงน้ำหนัก) + (20% × คุณภาพ) + (15% × ส่งตรงแผน)` |
| **`SUP` (Support)** | `(45% × คะแนนถ่วงน้ำหนัก) + (20% × ส่งตรงแผน) + (20% × คุณภาพ) + (15% × ความแม่นยำ)` |
| **`INFRA`** | `(40% × คะแนนถ่วงน้ำหนัก) + (25% × คุณภาพ) + (20% × ความแม่นยำ) + (15% × ส่งตรงแผน)` |

- **สูตรโควตาสัปดาห์ (`Senior 3.5`, `Mid 4.0`, `Junior 3.0`, `FirstMonth 2.0` MD/สัปดาห์):**
  ```
  Net Weekly Quota = Base Quota × (5 − leaveDays − publicHolidays) ÷ 5
  Free Weekly MD   = max(0, Net Weekly Quota − Open Estimate MD − 1.0 MD กันสำรองงานด่วน)
  ```
  - `publicHolidays` = วันหยุดบริษัทที่ตรงวันจันทร์–ศุกร์ในสัปดาห์นั้น จากปฏิทิน **`/admin/holidays`** (ซิงก์จาก HRPlus + แอดมินเพิ่มเอง)
  - `leaveDays` = วันลาในสัปดาห์นั้น (ซิงก์จาก HR ที่ `/admin/data-integration` + กรอกเอง · วันลาที่ตรงวันหยุดไม่หักซ้ำ)

---

## บทที่ 2: ตารางฟิลด์ทั้งหมดที่มีผลต่อคะแนน (Complete Scoring Field Dictionary)

| หมวด / แหล่งที่มา | ชื่อฟิลด์ (API / DB) | วิธีได้ค่า (`Auto` หรือ `Manual`) | ส่งผลต่อส่วนใดของการคำนวณ |
|---|---|---|---|
| **myProject** | `opId` (`OP-xxxxx`) | **Auto** (ซิงก์ OpenProject) | กุญแจหลักเชื่อมใบงาน ↔ GitLab Branch/MR ↔ Score Ledger |
| **myProject** | `CF42 Programmer` (ถ้าว่างใช้ `Assignee`) | **Auto** (ซิงก์ OpenProject) | **เจ้าของงานหลักที่ได้คะแนน Dev** ของใบ · Assignee ปัจจุบัน (เช่น QA ที่ถือใบ) เก็บแยกเป็น「ผู้ถือใบตอนนี้」ไม่ได้คะแนน Dev |
| **myProject** | `estimateMd` (`estimatedHours ÷ 6`) | Manual ใน myProject (หรือเทียบจาก Size) · แก้จาก Scorecard ได้ (drawer → แก้ไข) **เฉพาะ lead/admin** · ใบเปิดที่ไม่มี Estimate มีป้าย「ระบบเสนอ X MD」ให้ lead/admin กด「ใช้ X MD」(ยังไม่นับคะแนนจนกว่าจะยืนยัน · ไม่เขียนกลับ myProject · ลำดับการเสนอดู [คู่มือโฟลว์ 4.3](./คู่มือโฟลว์-เงื่อนไข-การคำนวณ-และการวิเคราะห์.md)) | ตัวหารของ **Accuracy**, ตัวถ่วงน้ำหนักใบงาน, และคำนวณ **Free Weekly MD** |
| **myProject** | `actualMd` (`Time Entries ÷ 6`) | Manual ลงเวลาใน myProject / อัปเดตงาน | ตัวตั้งของ **Net Actual MD** (ถ้าเป็น `0` จอขึ้น `รอ Actual MD` ความแม่นได้ 20 เต็มไปก่อนโดยยังไม่ได้วัด แต่ MD ของใบนับเป็น 0 ในดัชนี) |
| **myProject** | `size` (`XS/S/M/L/XL`) | Manual หรือ **Auto** เทียบจาก `estimateMd` · ไม่มีทั้งคู่แสดง「ยังไม่ระบุขนาด」และอาจมีป้าย「ระบบเสนอ L」จากคำสำคัญ/ตัวอย่างในเกณฑ์ขนาด (lead/admin กด「ใช้ขนาด L」) | กำหนดกรอบ **Tiered Tolerance** (`[0.5,2.0]` ถึง `[0.85,1.3]`) |
| **myProject** | `type` / `workCategory` | **Auto** (ซิงก์จาก Type ใน myProject) · เปลี่ยนจาก Scorecard ได้ **เฉพาะ lead/admin** (ระบบถามฟิลด์บังคับของประเภทใหม่ก่อนบันทึก) | เลือกจำนวนวัน **Auto-SLA** และแยกสูตร **Spike Time-box** ของสาย `RND` |
| **myProject** | `dueDate` / `CF46` / `CF185` / `CF45` | Manual ใน myProject หรือ **Auto-SLA** | ใช้กำหนด **`firstDueOn`** แรกเข้า (ล็อกถาวรไม่ให้ซิงก์รอบถัดไปทับ) |
| **myProject** | `CF43 Receipt` / `CF44 Reply` / `CF163 Alert` | Manual ใน myProject หรือ **Auto** | `CF43` เป็นวันรับงาน, `CF44` เป็น Fair Cutoff fallback, `CF163` แจ้งเตือนก่อนครบกำหนด |
| **myProject** | `CF219 Bug Cause` | Manual (ตอนแก้บั๊ก/Reopen) | ใช้วิเคราะห์ Pareto สาเหตุงานแก้ซ้ำ (`requirement/logic/regression/environment`) |
| **GitLab** | `branch_name` | **Auto** (ซิงก์ GitLab Branches) | ใช้ Regex `OP-\d+` จับคู่ใบงานอัตโนมัติ · ถ้าไม่ตรงจะขึ้นเป็น **Unmatched Branch** |
| **GitLab** | `mrLink` / `mr_state` | **Auto** (ซิงก์ Merge Requests) | หลักฐานการส่งโค้ด + ตรวจสถานะ Open / Merged + เช็ก Self-DoD |
| **GitLab** | `reviewRounds` | **Auto** (นับรอบคอมเมนต์/แก้ MR) | คำนวณแกน **3. คุณภาพรีวิวโค้ด (`20 คะแนน`)** (`≤ 2` เต็ม, `= 3` ได้ 10, `≥ 4` ได้ 0) |
| **GitLab** | `reviewers` / `approvedBy` | **Auto** (ดึงจาก `/approvals` API) | คำนวณ **Peer Review Credit (+10–15% ของ `estimateMd`)** ให้ผู้ตรวจโค้ด |
| **GitLab** | `gitCommitSpanMd` | **Auto** (คำนวณช่วงวัน Commit แรก→สุดท้าย) | ใช้เทียบ **ตรวจสอบเวลาทำงาน** (`Est vs Actual vs Git`) จับความผิดปกติ |
| **GitLab** | `ciStatus` | **Auto** (Pipeline ล่าสุดของ MR) | แสดงผล `passed`/`failed` ใน Drawer 360° และตรวจ DoD Gate |
| **myTask Board** | `actualStartOn` | **Auto** เมื่อลากเข้า `In Progress` ครั้งแรก | บันทึกวันเริ่มทำจริงลง `ticket_stage_logs` |
| **myTask Board** | `readyForQaAt` / `devDeliveredOn` | **Auto** เมื่อลากเข้า `Ready for QA` ครั้งแรก (ใบ myProject: หลังกดยืนยัน ระบบเปลี่ยนสถานะบน myProject เป็น `*Developed`) | **Fair Cutoff ★** — หยุดนาฬิกาความตรงเวลาของ Dev เพื่อเทียบกับ `firstDueOn` |
| **myTask Board** | `qaWaitHours` | **Auto** จาก `ticket_stage_logs` | หักเวลารอคิว QA ออกจาก `Net Actual MD` และแสดง Stage Aging |
| **myTask Board** | `reopenCount` | **Auto** เมื่อการ์ดถูกตีกลับจาก QA/Done | คำนวณแกน **4. ไม่เปิดแก้ซ้ำ (`20 คะแนน`)** (`0` เต็ม, `1` ได้ 10, `≥ 2` ได้ 0) |
| **myTask Board** | `closed` / `closedOn` | Lead / Admin / QA ลากเข้า `Done` (member ปิดเองไม่ได้ · ใบ myProject: หลังกดยืนยัน ระบบปิดบน myProject เป็น `*Tested and Implement`) | Trigger คำนวณคะแนนสุทธิลง `ticket_scores` และผูกเข้าเดือนของ `kpi_snapshots` |
| **myTask Rules** | `isMdDirect` / `pausedDays` | **Auto** จาก MD Mandate Dialog | พักเวลา + เลื่อน `firstDueOn` ข้ามวันหยุด + การันตี Plan 40 + Accuracy 20 |
| **myTask Rules** | `varianceCode` (`REQ/BLK/ENV`) | อนุมัติคำร้องขอทบทวน (`/quality/disputes`) | ยกเว้นการหักคะแนน Plan + Accuracy และคะแนนทางการของใบเปลี่ยนทันที |
| **myTask Rules** | `dodPassed` / `pocResult` | QA ตรวจ DoD / Dev สรุปผล Spike | ใช้คิดคะแนน `DoD` (40%) และ `Spike Quality` (25%) ของสาย `RND` |
| **myTask Rules** | `params.examples` (เกณฑ์ `RUB-SIZE-*`) | Admin แก้ที่ `/admin/rubrics` (ฟอร์มเกณฑ์ → ตัวอย่างใบงานของขนาดนี้) | ตัวอย่างใบงานช่วยตกลง Size ร่วมกัน — **ไม่มีผลกับคะแนน และไม่ขึ้นเวอร์ชันเกณฑ์** |

---

## บทที่ 3: กลไก Auto, Merge, และซิงก์ Git ตั้งแต่สร้าง Branch จนจบงาน

![วงจรชีวิตใบงาน 7 สถานะและ Fair Cutoff](./images/diagrams/03-workflow-fair-cutoff.png)

![กลไก Policy Auto-SLA และกฎล็อก firstDueOn](./images/diagrams/04-auto-sla-first-due-lock.png)

![โฟลว์งานแทรกด่วน MD Mandate และการเชื่อม GitLab MR](./images/diagrams/05-md-mandate-and-gitlab-flow.png)

### ลำดับการทำงานอัตโนมัติ (End-to-End Automation Pipeline)

1. **ขั้นที่ 1 — ซิงก์ใบงาน & เติม Auto-SLA ข้ามวันหยุด (`myProject → myTask`)**:
   - Cron รันทุก `15 นาที` หรือตาม `OPENPROJECT_SYNC_CRON` (หรือกดซิงก์มือบน `/integrations`) ดึง Work Packages จาก `myprojectplus.myhr.co.th` (API v3, pagination `offset += 1`)
   - หากใบงานยังไม่มี `policyDate` / `dueDate` ระบบ **Auto-SLA** จะบวกวันทำการ (ข้ามเสาร์–อาทิตย์และวันหยุดบริษัทจาก `/admin/holidays`) จาก `CF43 Receipt Date` ตามชนิดงาน (`Bug-Investigate/Ops = 2 วัน`, `Bug-Fix/Spike = 3 วัน`, `Feature/CR/TechDebt = 5 วัน`) พร้อมเติม `alertDate` ล่วงหน้า `1 วันทำการ` และติดป้าย **`Auto`** เฉพาะใน Scorecard (**ไม่เขียนทับ myProject**)
   - ระบบล็อกค่า `first_due_on` ครั้งแรกไว้ถาวร ป้องกันการแก้กำหนดส่งย้อนหลัง
2. **ขั้นที่ 2 — สร้าง Branch & ซิงก์ GitLab (`mygitplus → myTask`)**:
   - นักพัฒนาตั้งชื่อ Branch ให้มีรหัสใบงาน เช่น **`feat/OP-75001-pnd1k-export`** หรือแบบที่ทีมใช้อยู่ **`FEATURE/20261201-75055V2`**
   - ระบบ `GitLabClient` ซิงก์ Branches + Merge Requests จาก Repo ที่ผูกกับโปรเจกต์ไว้ (และแปลงชื่อผู้ใช้ที่มีจุด เช่น `chanachai.o` เป็นตัวเลข `user_id` ด้วย `resolveUserId()` เพื่อป้องกัน HTTP 404)
   - อ่าน **เลขใบงานจากชื่อ** (`parseTicketIdFromBranch`) จับคู่ Branch/MR เข้ากับใบงาน `OP-75001` อัตโนมัติ
   - **กรณีลืมใส่เลขใบงาน (`Unmatched Branch`)**: Branch จะไปโผล่ที่หน้า **`/mygit`** และแท็บ **Git & กิ่งโค้ด** ใน `/org/projects/:id` ให้กด **สร้างใบงาน myProject ในคลิกเดียว** แล้วผูกกลับให้อัตโนมัติ
   - **ปุ่ม「+ สร้างใบงาน」จาก Unmatched Branch ต้องเปิด `OPENPROJECT_WRITEBACK=true`** (ค่าเริ่ม `false`) — ถ้าปิดอยู่ระบบปฏิเสธและไม่สร้างใบงานบน myProject ใดๆ (กิ่งยังเป็น Unmatched และไม่มีใบให้ผูกคะแนน)
3. **ขั้นที่ 3 — เปิด MR → รีวิวโค้ด → Approve → Auto-Sync Merge**:
   - เมื่อเปิด MR บน GitLab และมีเพื่อนร่วมทีมรีวิว/คอมเมนต์ ระบบดึง **`mrLink`**, **`ciStatus`** (`passed`/`failed`), นับ **`reviewRounds`**, และดึงรายชื่อผู้กด Approve จาก endpoint `/approvals` มาเก็บใน **`approvedBy`**
   - เมื่อ MR ถูก **Merge** เข้า `main`/`develop` ระบบคำนวณช่วงเวลาการเขียนโค้ดจริง (**`gitCommitSpanMd`** = ช่วงวันจาก commit แรกถึง commit สุดท้าย) เพื่อใช้เทียบกับ `Estimate MD` และ `Actual MD` ในหน้า **ตรวจสอบเวลาทำงาน**
   - พร้อมบันทึกสิทธิ์ **Peer Review Credit (+10–15% ของ `estimateMd`)** ให้กับผู้ตรวจโค้ดใน `approvedBy` (จะนับเครดิตเมื่อใบงานปิดสมบูรณ์)
4. **ขั้นที่ 4 — ลากเข้า `Ready for QA` (Fair Cutoff) → QA ปิด `Done` → คำนวณ Score Ledger**:
   - Dev ลากการ์ดบน `/work/board` เข้า **`Ready for QA`** → ระบบล็อก **`readyForQaAt`** และ **`devDeliveredOn`** ทันที (หยุดนาฬิกา On-time ของ Dev)
   - **ใบ myProject**: ต้องกดยืนยันใน dialog「ย้ายใบงาน myProject?」ก่อน แล้วระบบเปลี่ยนสถานะบน myProject เป็น `*Developed` และบันทึก Fair Cutoff ครั้งแรก · ถ้า writeback ปิดอยู่ (ค่าเริ่ม) จะขึ้น「Writeback ปิดอยู่」และคืนการ์ดที่เดิม
   - QA ตรวจ DoD และลากปิดเข้า **`Done`** (`Member` ปิดเองไม่ได้ · ใบ myProject ปิดบน myProject เป็น `*Tested and Implement` หลังกดยืนยัน) → Backend คำนวณ **`scoreTicket()`** อัตโนมัติ, บันทึกลง **`ticket_scores`** + **`ticket_score_history`**, และอัปเดตดัชนีบน `/me`, `/cockpit`, `/team` ทันที
5. **ขั้นที่ 5 — ล็อกคะแนนประจำเดือน (`KPI Snapshot`)**:
   - สิ้นเดือน Admin ตรวจ 4 ด่านที่ `/admin/snapshot-check` แล้วกดล็อกคะแนน → บันทึกผลลง `kpi_snapshots` สำหรับหน้ารายงาน `/reports` · งวดที่ล็อกแล้วไม่ถูกเขียนทับ แทนที่ได้เฉพาะผู้ดูแลระบบโดยระบุเหตุผล

---

## บทที่ 4: ตัวอย่างการคำนวณจริงของพนักงาน 1 คนครบทั้งเดือน

> **พนักงานตัวอย่าง (ข้อมูลสมมติเพื่ออธิบายสูตร):**
> - **ชื่อ:** อนัญญา รัตนวงศ์ (**แพรว**) · ทีม `R&D Platform`
> - **สายงาน:** **`RND` (R&D)** · **ระดับ:** **`Mid`** · **ฐานโควตา:** `4.0 MD / สัปดาห์`
> - **วันลาในสัปดาห์ตัวอย่าง:** ลากิจครึ่งวัน (`0.5 วัน`) → `Net Weekly Quota = 4.0 × (5 − 0.5) ÷ 5 = 3.6 MD` · `Free MD (หลังกันสำรอง 1 MD) = 2.6 MD`
> - **งวดประเมิน:** **พฤศจิกายน 2026 (`2026-11`)** — ปิดงานทั้งหมด **4 ใบ** + รีวิว MR ให้เพื่อน **2 ใบ**

### 4.1 รายละเอียดฟิลด์และเหตุการณ์ Git/Auto ของทั้ง 4 ใบงาน

| ใบงาน | ชนิด / Size | Est MD | Actual MD | เหตุการณ์ Git Merge & Auto-SLA | `Net Actual MD` & Ratio |
|---|---|---:|---:|---|---|
| **`OP-75001`**<br>API ส่งออกภาษี ภ.ง.ด.1ก | Feature (`M`) | `1.0` | `1.10` | Auto-SLA ตั้ง `firstDueOn = 23/11 [Auto]` · Branch `feat/OP-75001-pnd1k-batch-export` · MR `!1001` รีวิว **1 รอบ** (ชนะชัย Approve) · Merge 19/11 · ส่งเข้า `Ready for QA` 19/11 (`weekOffset = 0`) · รอ QA `1.8 ชม. (0.30 MD)` | `1.10 − 0.30 = 0.80 MD`<br>Ratio `0.80x` (ในกรอบ M `[0.8, 1.5]`) |
| **`OP-75042`**<br>Spike ประเมิน Gemini Flash | Spike (`M`) | `1.0` | `0.95` | Time-box `1.0 MD` (ถูกกติกา `≤ 1.0 MD`) · Branch `spike/OP-75042-gemini-bench` · MR `!1042` รีวิว **1 รอบ** · PoC `Passed` + แตกใบลูกเรียบร้อย · ส่งตรงกำหนด (`weekOffset = 0`) | `0.95 MD`<br>Ratio `0.95x` (ในกรอบ M `[0.8, 1.5]`) |
| **`OP-75055`**<br>ระบบ AI Skill Match | Feature (`L`) | `2.0` | `2.80` | `firstDueOn = 20/11` · Branch `feat/OP-75055-ai-skill-match` · MR `!1055` รีวิว **3 รอบ** (แก้ edge case) · ส่งเข้า `Ready for QA` 19/11 (**Fair Cutoff ผ่าน!** `weekOffset = 0`) · รอคิว QA `3.0 ชม. (0.50 MD)` · QA ปิด `Done` 24/11 | `2.80 − 0.50 = 2.30 MD`<br>Ratio `1.15x` (ในกรอบ L `[0.85, 1.3]`) |
| **`OP-75068`**<br>เชื่อม Webhook AI Core | CR (`S`) | `0.5` | `1.10` | กลางทางเปลี่ยนสเปก Auth Header → ยื่นขอทบทวน **`REQ`** บน `/quality/disputes` → Lead อนุมัติ **`REQ` (Exempt)** · MR `!1068` รีวิว **2 รอบ** · ไม่ Reopen | **Exempt (`REQ`)**<br>ได้ Plan `40` + Accuracy `20` เต็ม |

### 4.2 ตารางคำนวณคะแนนรายใบงาน (`0–100`)

| ใบงาน | Est MD (น้ำหนัก) | 1. ส่งตรงสัปดาห์ (40) | 2. ความแม่นยำ (20) | 3. รีวิวโค้ด (20) | 4. ไม่ Reopen (20) | **คะแนนรวมใบงาน** | หมายเหตุสำคัญ |
|---|---:|---:|---:|---:|---:|---:|---|
| **`OP-75001`** | `1.0` | **40** (`offset 0`) | **20** (`0.80x`) | **20** (`1 รอบ`) | **20** (`0 ครั้ง`) | **`100`** | Fair Cutoff + หัก QA Wait 1.8 ชม. |
| **`OP-75042`** | `1.0` | **40** (`offset 0`) | **20** (`0.95x`) | **20** (`1 รอบ`) | **20** (`0 ครั้ง`) | **`100`** | Spike Time-box ผ่าน 100% |
| **`OP-75055`** | `2.0` | **40** (Fair Cutoff!) | **20** (`1.15x`) | **10** (`3 รอบ`) | **20** (`0 ครั้ง`) | **`90`** | แม้ QA ปิดช้า 4 วัน แต่ Dev ส่งเข้า QA ทัน |
| **`OP-75068`** | `0.5` | **40** (`REQ Exempt`) | **20** (`REQ Exempt`) | **20** (`2 รอบ`) | **20** (`0 ครั้ง`) | **`100`** | ข้อยกเว้นเปลี่ยนสเปกคุ้มครองคะแนน |
| **รวม / เฉลี่ยถ่วงน้ำหนัก** | **`4.5 MD`** | — | — | — | — | **`95.6`** | `((100×1)+(100×1)+(90×2)+(100×0.5)) ÷ 4.5` |

### 4.3 รวมเครดิต Peer Review และคำนวณดัชนีประจำเดือน (`RND` Formula)

1. **เครดิต Peer Review จาก GitLab Approvals**:
   - อนัญญารีวิวและกด Approve MR ให้เพื่อน 2 ใบ (`OP-75012` `2.0 MD` และ `OP-75029` `1.0 MD`, อัตราเครดิต `15%`):
   - `Peer Review Credit = (2.0 + 1.0) × 15% = +0.45 MD`
2. **คำนวณองค์ประกอบ 4 ตัวของสาย `RND` (40 / 25 / 20 / 15)**:
   - **Feature/CR ผ่าน DoD (`40%`)**: ใบงาน Feature/CR ทั้ง 3 ใบผ่าน DoD ครบ → เฉลี่ยถ่วงน้ำหนัก = **`94.3`** (`40% × 94.3 = 37.72`)
   - **คุณภาพ Spike Time-box (`25%`)**: `OP-75042` อยู่ใน Time-box `1.0 MD`, PoC `Passed`, แตกใบลูกครบ = **`100.0`** (`25% × 100.0 = 25.00`)
   - **MD ที่รับเข้าต่อที่วางแผน (`20%`)**: ส่งมอบ `4.5 MD` + Peer Review Credit `0.45 MD` เทียบแผนสุทธิช่วงที่ลงงาน → **`100.0`** (`20% × 100.0 = 20.00`)
   - **คุณภาพรีวิว & ไม่ Reopen (`15%`)**: เฉลี่ยแกน Review+Reopen ของทั้ง 4 ใบ (`(40+40+30+40) ÷ 160 = 93.75%`) → **`93.8`** (`15% × 93.8 = 14.07`)
3. **ผลลัพธ์ดัชนีสุทธิประจำเดือน พ.ย. 2026**:
   ```
   Development Index (RND) = 37.72 + 25.00 + 20.00 + 14.07 = 96.8 / 100  (เป้ามาตรฐาน 75 → สูงกว่าเป้า +21.8!)
   ```
4. **จุดที่เห็นตัวเลขนี้ตรงกันทั้งระบบ**:
   - `/me` (ของอนัญญา) → ดัชนี **`96.8 / 75`**, ประวัติงานปิด `4 ใบ`, คะแนนเฉลี่ย `95.6`
   - `/quality/tickets` → ตารางคะแนนทั้ง 4 ใบตรงกับ Server Ledger (`คะแนนตรงกับเซิร์ฟเวอร์`)
   - `/insights/ols` → กราฟเรดาร์ 6 มิติ + เส้นเทียบเดือน ก.ย.–พ.ย. 2026
   - `/reports` → งวดที่ล็อกแล้ว `2026-11` บันทึกค่า **`96.8`** ถาวรใน `kpi_snapshots`
