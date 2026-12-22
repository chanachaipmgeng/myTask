# แผน PR 1: ซิงก์ไม่เขียนซ้ำ และวันที่ปิดถูกต้อง

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ซิงก์ myProject บันทึกเฉพาะใบที่เปลี่ยน ไม่ย้ายวันที่ปิดไปเป็นวันที่แก้ล่าสุด และแก้ใบที่ผิดไปแล้ว

**Architecture:** แก้กฎวันที่ปิดใน mapper ซึ่งทุกเส้นทางใช้ร่วมกัน ให้รอบซิงก์ปกติข้ามใบที่ไม่ใหม่กว่าเดิม และใช้ `stableStringify` ที่มีอยู่แทนการเทียบข้อความ JSON ส่วนการแก้ย้อนหลังเป็น CLI ที่ค่าเริ่มต้นแสดงผลอย่างเดียว

**Tech Stack:** NestJS 11, TypeScript 5.9, Postgres 16, `node:test`

**Spec:** `docs/superpowers/specs/2026-12-22-cleanup-and-live-details-design.md` (หัวข้อ PR 1)

## Global Constraints

- ต้องขึ้นระบบจริงก่อน 02:00 ของวันที่ 1 ม.ค. 2027
- ไม่เปลี่ยนสูตรคะแนน `first_due_on` หรืองวดที่ล็อกแล้ว
- คะแนนเปลี่ยนได้เฉพาะใบที่แก้วันที่ปิด
- `OPENPROJECT_WRITEBACK` คงเป็น `false` และห้ามเขียนอะไรไป myProject
- คงรูปแบบขึ้นบรรทัดเดิมของแต่ละไฟล์ และไม่ใช้ `&&` ในคำสั่ง PowerShell
- การรันบนระบบจริงทำเมื่อผู้ใช้สั่งเท่านั้น

## Review Focus

1. ใบที่เปิดซ้ำแล้วปิดใหม่ ต้องได้วันที่ปิดครั้งล่าสุด (Task 1)
2. ค่าที่แก้ใน myTask แล้วเจอใบซ้ำในช่วงอ่านย้อน ต้องไม่ถูกย้อนกลับ (Task 2)
3. ซิงก์เต็มยังต้องแก้ใบที่ `updatedAt` เท่าเดิมได้ เช่นหลังเปลี่ยนการแมปฟิลด์ (Task 2)
4. myProject ตอบผิดพลาดบางใบระหว่างแก้ย้อนหลัง ต้องทำใบอื่นต่อและรายงานใบที่ข้าม (Task 3)
5. รันคำสั่งแก้ย้อนหลังซ้ำ รอบสองต้องไม่พบใบที่ต้องแก้ (Task 3)

## ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `server/src/integrations/openproject/openproject.mapper.ts` | กฎวันที่ปิด และ export `closedOnFromActivities` |
| `server/src/integrations/openproject/openproject.sync.ts` | ข้ามใบที่ไม่ใหม่กว่า และเทียบแบบไม่สนลำดับฟิลด์ |
| `server/src/integrations/openproject/close-date-repair.ts` (ใหม่) | หาและแก้วันที่ปิดที่ผิด |
| `server/src/db/fix-closed-dates-cli.ts` (ใหม่) | คำสั่งที่เรียกตัวแก้ |
| `server/test/e2e/fake-openproject.ts` (ใหม่) | myProject จำลองสำหรับเทสต์ |

---

### Task 1: วันที่ปิดไม่เปลี่ยนเมื่อไม่มีประวัติ

**Files:** Modify `openproject.mapper.ts:596` · Test `server/test/unit/openproject.mapper.spec.ts`

**Interfaces:** Produces `export function closedOnFromActivities(activities: readonly OpActivity[] | undefined, mapping: OpenProjectMapping, masterRules?: MasterMapperRules): string | null`

- [ ] **Step 1: เขียนเทสต์** ใน `describe('mapWorkPackage')` ใช้ใบสถานะปิด `updatedAt: '2026-12-21T03:00:00Z'` และ `existing` ที่ได้จากการแมปใบเดียวกันครั้งก่อน

```ts
// 'keeps the stored close date when no history was read'
assert.equal(map({ existing: closedOn('2026-11-28') }).closedOn, '2026-11-28');
// 'uses the last edit only when no close date is known'
assert.equal(map({ existing: undefined, activities: [] }).closedOn, '2026-12-21');
// 'history wins over the stored date' — ปิด เปิดซ้ำ แล้วปิดใหม่ 2026-12-20
assert.equal(map({ existing: closedOn('2026-11-28'), activities: closedReopenedClosed }).closedOn, '2026-12-20');
// 'a ticket that was open takes the last edit' — existing.closed = false
assert.equal(map({ existing: open }).closedOn, '2026-12-21');
```

- [ ] **Step 2: รันให้ไม่ผ่าน** `npm --prefix server run test` → ข้อแรกได้ `2026-12-21`
- [ ] **Step 3: แก้กฎ** ลำดับคือ ประวัติ → `existing.closedOn` เมื่อ `existing.closed` → วันที่ของ `wp.updatedAt` และ export `closedOnFromActivities`
- [ ] **Step 4: รันให้ผ่าน** unit test ทั้งหมด และ `npm run verify`
- [ ] **Step 5: Commit** `fix: keep the real close date when a sync has no history`

### Task 2: รอบซิงก์ข้ามใบที่ไม่เปลี่ยน

**Files:** Modify `openproject.sync.ts:466-506,1576`, `sync-window.ts:7` (คอมเมนต์ "cheap upsert" ไม่จริงแล้ว) · Create `server/test/e2e/fake-openproject.ts`, `server/test/e2e/op-sync.e2e.spec.ts`

**Interfaces:**
- Consumes: กฎวันที่ปิดจาก Task 1, `stableStringify` จาก `shared/domain/score-ledger.ts`
- Produces: `startFakeOpenProject(): Promise<{ url: string; tickets: Map<number, OpWorkPackage>; activities: Map<number, OpActivity[]>; activityCalls: number[]; failActivitiesFor: Set<number>; close(): Promise<void> }>` ตอบเฉพาะ `GET` ของ `/api/v3/work_packages`, `/work_packages/:id/activities` และ `/users/:id` นอกนั้น 404

- [ ] **Step 1: เขียนเทสต์** สร้าง `Db` กับ `OpenProjectSyncService` ตรงแบบใน `kpi-lock.e2e.spec.ts` โดยตั้ง `OPENPROJECT_URL` เป็นตัวจำลอง แต่ละข้อดูผล `SyncResult` และแถวใน `work_items`

```ts
// 'counts an unchanged ticket and does not write it': รอบแรก full แล้วรอบปกติ
assert.deepEqual([second.added, second.updated, second.unchanged], [0, 0, 1]);
assert.equal(await updatedAt(100), before);
// 'does not write an identical ticket in a full sync'
assert.deepEqual([full.updated, full.unchanged], [0, 1]);
// 'keeps the close date when the overlap reads the ticket again'
assert.equal(await closedOn(100), '2026-11-28');
// 'keeps a local edit until myProject changes': actual_md แก้เป็น 3 ใน myTask แล้วซิงก์
assert.equal(await actualMd(100), 3);
// 'saves a ticket whose updatedAt moved forward'
assert.equal(third.updated, 1);
// 'a full sync applies a mapping change although updatedAt is the same'
assert.equal(afterMappingChange.updated, 1);
```

- [ ] **Step 2: รันให้ไม่ผ่าน** ข้อแรกได้ `updated = 1, unchanged = 0`
- [ ] **Step 3: แก้ลูปซิงก์** เมื่อ `since` ไม่ใช่ `null` และมีค่าทั้งสองฝั่งโดย `wp.updatedAt <= existing.opUpdatedAt` (เทียบเป็นเวลา) ให้นับ `unchanged` แล้วข้ามก่อนดึงประวัติ
- [ ] **Step 4: แก้การเทียบ** ใช้ `stableStringify(existing) === stableStringify(autoResumeOnDelivery(mapped, today))` และลบ `stableTicketJson`
- [ ] **Step 5: รันให้ผ่าน** ไฟล์ใหม่ และ unit test ทั้งหมด
- [ ] **Step 6: Commit** `fix: stop rewriting unchanged tickets on every sync`

### Task 3: คำสั่งแก้วันที่ปิดย้อนหลัง

**Files:** Create `close-date-repair.ts`, `server/src/db/fix-closed-dates-cli.ts`, `server/test/e2e/close-date-repair.e2e.spec.ts` · Modify `server/package.json` (script `fix-closed-dates`)

**Interfaces:**
- Consumes: `closedOnFromActivities`, `startFakeOpenProject`, `OpenProjectSyncService.getClient()`
- Produces:

```ts
export interface CloseDateFix { ticketId: string; assigneeId: string; from: string; to: string; weekOffsetFrom: number; weekOffsetTo: number }
export interface CloseDateRepairResult {
  checked: number; fixes: CloseDateFix[];
  noHistory: string[]; failed: string[]; locked: CloseDateFix[]; applied: number;
}
export async function repairCloseDates(db: Db, client: OpenProjectClient,
  options: { since: string; apply: boolean; actorId: string | null }): Promise<CloseDateRepairResult>;
```

กฎ:
- ตรวจใบ `source = 'openproject'` ที่ปิดแล้ว ไม่ถูกลบ และ `opUpdatedAt >= since` ดึงประวัติพร้อมกันไม่เกิน 3 ใบ
- แก้เฉพาะ `closedOn` (ทั้งใน `data` และคอลัมน์) กับ `weekOffset` และ `replyDate` ที่ระบบเติมเองจากวันที่ปิดเดิม (พบตอนลงมือ)
- คิด `weekOffset` ใหม่เฉพาะใบที่ไม่มี `readyForQaAt`, `devDeliveredOn` และ `replyDate` ที่กรอกมา และค่าเดิมเท่ากับ `weekOffset(firstDueOn, from)`
- ใบที่ `from` หรือ `to` อยู่ในเดือนหรือไตรมาสที่มีแถวใน `kpi_snapshots` ให้ใส่ใน `locked` และไม่แก้
- `apply: true` เขียนทุกใบใน transaction เดียว ข้ามใบที่ `opUpdatedAt` เปลี่ยนระหว่างรัน และบันทึก audit `work_item.close_date_repair` ต่อใบพร้อมค่าเดิมและค่าใหม่

- [ ] **Step 1: เขียนเทสต์**

```ts
// 'a dry run lists the wrong ticket and writes nothing'
assert.deepEqual(dry.fixes.map((f) => [f.ticketId, f.from, f.to]), [['OP-100', '2026-12-21', '2026-11-28']]);
assert.equal(await closedOn(100), '2026-12-21');
// 'apply fixes it once, with an audit entry'
assert.equal(first.applied, 1); assert.equal(await closedOn(100), '2026-11-28'); assert.equal(await auditCount(), 1);
assert.equal(second.fixes.length, 0);
// 'leaves tickets of a locked period alone'
assert.equal(res.locked.length, 1); assert.equal(res.applied, 0);
// 'goes on when one history fails, and reports tickets without a close in their history'
assert.deepEqual([res.failed, res.noHistory, res.applied], [['OP-101'], ['OP-102'], 1]);
// 'keeps every other field, including first_due_on and actual_md'
assert.deepEqual(omit(after, ['closedOn', 'weekOffset']), omit(before, ['closedOn', 'weekOffset']));
```

- [ ] **Step 2: รันให้ไม่ผ่าน** เพราะยังไม่มี `repairCloseDates`
- [ ] **Step 3: เขียน `repairCloseDates`** ตามกฎด้านบน
- [ ] **Step 4: เขียน CLI** `node dist/server/src/db/fix-closed-dates-cli.js --since=2026-12-09 [--apply]` ต้องมี `--since` ไม่มี `--apply` คือดูอย่างเดียว พิมพ์ตารางรหัสใบ ผู้รับ วันที่เดิม วันที่ใหม่ และยอดรวมแต่ละกลุ่ม ห้ามพิมพ์ token
- [ ] **Step 5: รันให้ผ่าน** ไฟล์ใหม่ และ `npm --prefix server run build`
- [ ] **Step 6: Commit** `feat: add a command that repairs wrong close dates`

### Task 4: ตรวจทั้งชุดและเตรียมขึ้นระบบ

**Files:** Modify `docs/คู่มือ.md` (หัวข้อซิงก์: ความหมายของ "ไม่เปลี่ยน" กฎวันที่ปิด และคำสั่ง), `CHANGELOG.md`

- [ ] **Step 1: เขียนเอกสาร** ตามรายการด้านบน
- [ ] **Step 2: ตรวจทั้งหมด** unit test, API e2e ทุกไฟล์, UI smoke, `npm run verify`, `npm run lint:terms`, build เว็บและ API → ผ่านหมด
- [ ] **Step 3: ลองกับสำเนาฐานข้อมูลจริง** ใน Docker แยก ปิด cron ทั้งหมด รันดูอย่างเดียว แล้ว `--apply` กับสำเนา เทียบ `ticket_scores` ก่อนและหลัง → ใบที่คะแนนเปลี่ยนต้องอยู่ใน `fixes` ทั้งหมด จากนั้นลบสำเนา
- [ ] **Step 4: Commit** `docs: describe the sync and close-date rules`

**ขึ้นระบบจริง (เมื่อผู้ใช้สั่ง):** สำรองฐานข้อมูล → อัปเดต api และ web → ดูอย่างเดียว → ให้ผู้ใช้ดูรายการและคะแนนที่จะเปลี่ยน → ผู้ใช้ยืนยัน → `--apply` → ตรวจว่ารอบซิงก์ถัดไปนับ "ไม่เปลี่ยน" และวันที่ที่แก้ยังอยู่ ต้องอัปเดต api ก่อนเสมอ เพราะซิงก์ตัวเดิมจะทำวันที่ผิดอีก
