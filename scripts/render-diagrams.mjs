/**
 * เรนเดอร์แผนภาพ Diagram ความละเอียดสูง (PNG 2x) จาก HTML/SVG ด้วย Microsoft Edge / Playwright
 * ลงใน docs/images/diagrams/ สำหรับใช้ทั้งใน Markdown, HTML และ PDF
 *
 *   node scripts/render-diagrams.mjs
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OUT_DIR = resolve('docs/images/diagrams');
if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Sarabun', 'Noto Sans Thai', 'Segoe UI', Tahoma, sans-serif;
    background: #ffffff;
    color: #0f172a;
    padding: 0;
    margin: 0;
  }
  .canvas {
    width: 1240px;
    padding: 26px 28px;
    background: linear-gradient(180deg, #ffffff 0%, #f8faff 100%);
    border: 1.5px solid #dbe4f3;
    border-radius: 18px;
  }
  .hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 14px;
    margin-bottom: 18px;
    border-bottom: 2px solid #e2e8f0;
  }
  .hdr-title {
    font-size: 20px;
    font-weight: 800;
    color: #1e3a8a;
    letter-spacing: -0.01em;
  }
  .hdr-sub {
    font-size: 12.5px;
    color: #475569;
    margin-top: 2px;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 700;
    border: 1px solid transparent;
    white-space: nowrap;
  }
  .b-blue { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
  .b-teal { background: #f0fdfa; color: #0f766e; border-color: #99f6e4; }
  .b-violet { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
  .b-amber { background: #fffbeb; color: #b45309; border-color: #fde68a; }
  .b-coral { background: #fff7ed; color: #c2410c; border-color: #fed7aa; }
  .b-green { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .b-red { background: #fff1f2; color: #be123c; border-color: #fecdd3; }
  .b-slate { background: #f1f5f9; color: #334155; border-color: #cbd5e1; }
  .card {
    background: #ffffff;
    border: 1.5px solid #dbe4f3;
    border-radius: 14px;
    padding: 13px 15px;
    box-shadow: 0 4px 12px rgba(15, 23, 42, 0.04);
  }
  .card-blue { border-color: #93c5fd; background: linear-gradient(180deg, #ffffff 0%, #eff6ff 100%); }
  .card-teal { border-color: #5eead4; background: linear-gradient(180deg, #ffffff 0%, #f0fdfa 100%); }
  .card-violet { border-color: #c4b5fd; background: linear-gradient(180deg, #ffffff 0%, #f5f3ff 100%); }
  .card-amber { border-color: #fcd34d; background: linear-gradient(180deg, #ffffff 0%, #fffbeb 100%); }
  .card-coral { border-color: #fdba74; background: linear-gradient(180deg, #ffffff 0%, #fff7ed 100%); }
  .card-green { border-color: #6ee7b7; background: linear-gradient(180deg, #ffffff 0%, #ecfdf5 100%); }
  .card-red { border-color: #fda4af; background: linear-gradient(180deg, #ffffff 0%, #fff1f2 100%); }
  .card-royal {
    border: 2px solid #2746b3;
    background: linear-gradient(135deg, #1e3a8a 0%, #2746b3 55%, #4f46e5 100%);
    color: #ffffff;
  }
  .t-sm { font-size: 11.5px; line-height: 1.45; }
  .t-xs { font-size: 10.5px; line-height: 1.4; color: #475569; }
  .mono { font-family: Consolas, 'Courier New', monospace; font-size: 10.5px; }
  .title { font-size: 13.5px; font-weight: 800; margin-bottom: 4px; color: #0f172a; }
  .card-royal .title { color: #ffffff; }
  .card-royal .t-xs { color: #dbeafe; }
  .arrow-r {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    color: #2746b3;
    font-weight: 800;
    font-size: 11px;
    text-align: center;
    padding: 0 4px;
  }
  .arrow-d {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #2746b3;
    font-weight: 700;
    font-size: 11px;
    padding: 6px 0;
  }
  .kv { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px dashed #e2e8f0; font-size: 11px; }
  .kv:last-child { border-bottom: none; }
  .foot-note {
    margin-top: 14px;
    padding: 9px 14px;
    border-radius: 10px;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    font-size: 11.5px;
    color: #1e3a8a;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
`;

const DIAGRAMS = [
  {
    file: '01-system-integration-architecture.png',
    title: '1. แผนภาพสถาปัตยกรรมและการเชื่อมต่อระบบทั้ง 6 แหล่ง (Integration Architecture)',
    sub: 'แสดงระบบต้นทาง คีย์เชื่อมโยง (Join Keys) ชั้นประมวลผลกลาง NestJS + shared/domain และหน้าจอปลายทาง',
    tag: '6 External Integrations · Read-First',
    body: `
      <div style="display:grid; grid-template-columns: 330px 95px 380px 75px 300px; align-items:stretch; gap:0;">
        <!-- Col 1: 6 External Systems -->
        <div style="display:flex; flex-direction:column; gap:8px;">
          <div class="card card-blue">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">1) myProject (OpenProject API v3)</div>
              <span class="badge b-blue">Basic API Key</span>
            </div>
            <div class="t-xs">เชื่อม: <span class="mono">opId (OP-xxx)</span> · <span class="mono">CF1/2/3</span> · <span class="mono">CF43/44/45/46/163/185/219</span> · Time Entries</div>
          </div>
          <div class="card card-coral">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">2) GitLab (mygitplus API v4)</div>
              <span class="badge b-coral">PAT + OAuth2</span>
            </div>
            <div class="t-xs">เชื่อม: Regex <span class="mono">OP-\\d+</span> · <span class="mono">email/username</span> · <span class="mono">gitRepoIds</span> · <span class="mono">reviewers/approved_by</span></div>
          </div>
          <div class="card card-teal">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">3) Microsoft Teams Webhook</div>
              <span class="badge b-teal">Outbox Cron</span>
            </div>
            <div class="t-xs">เชื่อม: <span class="mono">webhookUrl (DB/ENV)</span> · Retry [1,5,15,60,360] นาที (ไม่ส่งอันดับคะแนน)</div>
          </div>
          <div class="card card-violet">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">4) Corporate SSO (Entra / OIDC)</div>
              <span class="badge b-violet">OIDC + PKCE</span>
            </div>
            <div class="t-xs">เชื่อม: <span class="mono">email / upn / preferred_username</span> → <span class="mono">people.email</span></div>
          </div>
          <div class="card card-amber">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">5) AI Core / Gemini Service</div>
              <span class="badge b-amber">Dual + PDPA</span>
            </div>
            <div class="t-xs">ส่งผ่าน: <span class="mono">/v1/llm/generate</span> (แทนชื่อด้วยรหัสก่อนส่ง AI · Fallback Rule Engine)</div>
          </div>
          <div class="card card-slate">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">6) Python Analytics Sidecar</div>
              <span class="badge b-slate">Z-Score + OLS</span>
            </div>
            <div class="t-xs">สคริปต์: <span class="mono">scripts/analytics_engine.py</span> (Fallback เป็น TypeScript Domain เสมอ)</div>
          </div>
        </div>

        <!-- Col 2: Arrows In/Out -->
        <div class="arrow-r" style="gap:16px;">
          <div>
            <div style="font-size:10px; color:#1d4ed8;">Sync Read</div>
            <div style="font-size:18px;">───▶</div>
            <div style="font-size:9.5px; color:#64748b;">Writeback=false</div>
          </div>
          <div>
            <div style="font-size:10px; color:#c2410c;">MR & Branch</div>
            <div style="font-size:18px;">───▶</div>
          </div>
          <div>
            <div style="font-size:10px; color:#0f766e;">Alerts/Brief</div>
            <div style="font-size:18px;">◀───</div>
          </div>
          <div>
            <div style="font-size:10px; color:#6d28d9;">JWT / Cookie</div>
            <div style="font-size:18px;">◀──▶</div>
          </div>
          <div>
            <div style="font-size:10px; color:#b45309;">Prompt/Reply</div>
            <div style="font-size:18px;">◀──▶</div>
          </div>
        </div>

        <!-- Col 3: Core Platform -->
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="card card-royal" style="padding:16px;">
            <div class="title" style="font-size:15px;">NestJS Backend Engine (:3000)</div>
            <div class="t-xs" style="margin-bottom:8px;">Circuit Breaker (5 fail / 30s) · Exponential Backoff · Rate Limit · RBAC 2 ชั้น</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; font-size:11px;">
              <div style="background:rgba(255,255,255,0.14); padding:6px 8px; border-radius:8px;">• OpenProject Sync (1-based offset)</div>
              <div style="background:rgba(255,255,255,0.14); padding:6px 8px; border-radius:8px;">• GitLab MR & Branch Linker</div>
              <div style="background:rgba(255,255,255,0.14); padding:6px 8px; border-radius:8px;">• Policy & Auto-SLA Resolver</div>
              <div style="background:rgba(255,255,255,0.14); padding:6px 8px; border-radius:8px;">• Score Ledger & Audit Log</div>
            </div>
          </div>

          <div class="card card-green">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">shared/domain/ (Single Source of Truth)</div>
              <span class="badge b-green">Pure TS</span>
            </div>
            <div class="t-xs">สูตรคะแนน 6 สายงาน · Tiered Accuracy · Fair Cutoff · MD Auto-Shift · Delivery Risk Radar · คำนวณตรงกัน 100% ทั้ง Backend และ Frontend</div>
          </div>

          <div class="card card-blue">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div class="title">PostgreSQL 16 (:5433) + Daily Backup</div>
              <span class="badge b-blue">Encrypted Tokens</span>
            </div>
            <div class="t-xs"><span class="mono">tickets (first_due_on protected)</span> · <span class="mono">ticket_due_shifts</span> · <span class="mono">people / teams</span> · <span class="mono">kpi_snapshots</span> · <span class="mono">outbound_messages</span> · <span class="mono">audit_logs</span></div>
          </div>
        </div>

        <!-- Col 4: Arrow to UI -->
        <div class="arrow-r">
          <div style="font-size:10px; color:#2746b3;">REST API<br/>+ JSON</div>
          <div style="font-size:20px;">──▶</div>
          <div style="font-size:9.5px; color:#64748b;">Nginx Proxy<br/>/api/ → :3000</div>
        </div>

        <!-- Col 5: UI Hubs -->
        <div style="display:flex; flex-direction:column; gap:9px; justify-content:center;">
          <div class="card card-blue">
            <div class="title">ผู้ใช้งานทั่วไป (/me · Board · OLS)</div>
            <div class="t-xs">งานวันนี้, Active WIP จริง, โควตา, ขอทบทวนคะแนน, AI Copilot, PDPA</div>
          </div>
          <div class="card card-violet">
            <div class="title">หัวหน้างาน (/cockpit · /work · /team)</div>
            <div class="t-xs">Cockpit ภาพรวม, คิวจ่ายงานตามโควตา, Handoff SLA, 3-Way Time Audit, QA</div>
          </div>
          <div class="card card-amber">
            <div class="title">ผู้ดูแลระบบ (/admin · /integrations)</div>
            <div class="t-xs">RBAC 5 บทบาท, Rubric v2026.4, Smart Merge โปรเจกต์, ตรวจ 4 ด่านก่อนแช่แข็ง</div>
          </div>
          <div class="card card-green">
            <div class="title">รายงานผู้บริหาร (/reports · Teams)</div>
            <div class="t-xs">KPI Snapshot งวดที่แช่แข็งแล้ว (ไม่คำนวณทับ) + AI Executive Briefing</div>
          </div>
        </div>
      </div>
      <div class="foot-note">
        <span><strong>หลักการสอดคล้องข้อมูล:</strong> โทเค็นลับเข้ารหัสใน DB ด้วย ENC_KEY · ซิงก์อ่านอย่างเดียว (writeback=false) · first_due_on ถูกล็อกหลังซิงก์แรกเข้า</span>
        <span class="badge b-blue">v2.3.0 Enterprise</span>
      </div>
    `,
  },
  {
    file: '02-config-onboarding-flow.png',
    title: '2. โฟลว์การคอนฟิกระบบตั้งแต่เริ่มต้นจนพร้อมเปิดใช้งาน (Configuration-to-Go-Live 7 ขั้น)',
    sub: 'ลำดับขั้นตอนการตั้งค่าที่ถูกต้องเพื่อไม่ให้สิทธิ์ โปรเจกต์ และตัวเลขคะแนนคลาดเคลื่อนในการซิงก์รอบแรก',
    tag: 'Setup & Governance Sequence',
    body: `
      <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:12px;">
        <div class="card card-slate">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-slate">ขั้นที่ 1</span><span class="mono">.env / Docker</span></div>
          <div class="title" style="margin-top:6px;">ตั้งค่าโครงสร้างพื้นฐาน</div>
          <div class="t-xs">กำหนด DB (:5433), Web (:8080), API (:3000), <b>OPENPROJECT_WRITEBACK=false</b> และ Encryption Key</div>
        </div>
        <div class="card card-blue">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-blue">ขั้นที่ 2</span><span class="mono">/integrations</span></div>
          <div class="title" style="margin-top:6px;">เชื่อม 3 ระบบหลัก</div>
          <div class="t-xs">ใส่ URL/Token ของ <b>OpenProject</b> &amp; <b>GitLab</b> · ตั้ง <b>6.0 ชม. = 1 MD</b> · ใส่ Teams Webhook (ถ้าใช้แจ้งเตือน)</div>
        </div>
        <div class="card card-teal">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-teal">ขั้นที่ 3</span><span class="mono">/integrations (CF)</span></div>
          <div class="title" style="margin-top:6px;">Map Custom Fields &amp; Auto-SLA</div>
          <div class="t-xs">ตรวจจับ <span class="mono">CF43/44/45/46/163/185/219</span> · ตั้งวันทำการ Auto-SLA รายชนิด (2–5 วัน) และเตือนก่อน 1 วัน</div>
        </div>
        <div class="card card-violet">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-violet">ขั้นที่ 4</span><span class="mono">sync-users</span></div>
          <div class="title" style="margin-top:6px;">ซิงก์คน &amp; โครงสร้างทีม</div>
          <div class="t-xs">ดึงผู้ใช้ OpenProject + <span class="mono">CF1</span> แผนก, <span class="mono">CF2</span> ฝ่ายย่อย, <span class="mono">CF3</span> ตำแหน่ง · เปิด Staging กรองเฉพาะทีมนำร่อง</div>
        </div>
      </div>
      <div class="arrow-d">▼ ผ่าน 4 ขั้นตอนฐานข้อมูลแล้ว → กำหนดสิทธิ์ คัดกรองโปรเจกต์ และทดสอบสูตรคะแนน ▼</div>
      <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:14px;">
        <div class="card card-amber">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-amber">ขั้นที่ 5</span><span class="mono">/admin</span></div>
          <div class="title" style="margin-top:6px;">ตั้งค่า RBAC 5 บทบาท &amp; Allowed Teams</div>
          <div class="t-xs">กำหนด Role (<span class="mono">member / lead / admin</span>), ระดับ (<span class="mono">FirstMonth → Senior</span>), สายงาน 6 สาย, หัวหน้าทีม และสิทธิ์ข้ามแผนก</div>
        </div>
        <div class="card card-coral">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-coral">ขั้นที่ 6</span><span class="mono">/admin/projects + :id</span></div>
          <div class="title" style="margin-top:6px;">Smart Merge โปรเจกต์ &amp; Git Repos</div>
          <div class="t-xs">เปิด/ปิดโปรเจกต์ที่ติดตาม ผูก <b>Assigned Teams</b> และผูก <b>gitRepoIds</b> เข้าโปรเจกต์ (ซิงก์ใหม่ไม่ทับค่าที่ตั้งไว้)</div>
        </div>
        <div class="card card-green">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-green">ขั้นที่ 7</span><span class="mono">/admin/rubrics + /mockup</span></div>
          <div class="title" style="margin-top:6px;">ตรวจ Rubric &amp; Dry-Run ก่อน Go-Live</div>
          <div class="t-xs">ตรวจกรอบ Ratio XS–XL และน้ำหนัก 6 สายงาน (<span class="mono">v2026.4</span>) · กด <b>Dry-Run Simulator</b> และลอง 9 ขั้นในโหมดจำลอง</div>
        </div>
      </div>
    `,
  },
  {
    file: '03-workflow-fair-cutoff.png',
    title: '3. วงจรชีวิตใบงาน (7 สถานะ Kanban) และกติกา Fair Cutoff Rule',
    sub: 'แยกความรับผิดชอบระหว่างช่วงพัฒนา (Dev) กับช่วงทดสอบ (QA) พร้อมขอบเขตสิทธิ์การย้ายการ์ดของ Member vs Lead/Admin',
    tag: 'Fair Evaluation · Shared Workflow',
    body: `
      <div style="display:grid; grid-template-columns: repeat(7, 1fr); gap:8px; align-items:stretch;">
        <div class="card card-slate">
          <span class="badge b-slate">1. Backlog</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">งานรอจัด</div>
          <div class="t-xs">ซิงก์เข้าจาก myProject · ยังไม่นับ WIP</div>
        </div>
        <div class="card card-blue">
          <span class="badge b-blue">2. In Progress</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">กำลังทำ</div>
          <div class="t-xs">นับเป็น <b>Active WIP</b> (เพดาน ≤ 2 ใบ/คน · เตือน 3)</div>
        </div>
        <div class="card card-violet">
          <span class="badge b-violet">3. Code Review</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">ตรวจโค้ด</div>
          <div class="t-xs">ผูก GitLab MR · นับรอบรีวิว &amp; เครดิต Reviewer 10–15%</div>
        </div>
        <div class="card card-coral" style="border-width:2.5px;">
          <span class="badge b-coral">4. Ready for QA ★</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">Fair Cutoff Point</div>
          <div class="t-xs"><b>บันทึก readyForQaAt!</b> ใช้วัด On-time ของ Dev (ไม่หักเวลารอ QA)</div>
        </div>
        <div class="card card-teal">
          <span class="badge b-teal">5. In QA</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">กำลังตรวจ QA</div>
          <div class="t-xs">ตรวจ DoD Gate + ดาวความพร้อม 1–5 · QA ได้เครดิต 15–20%</div>
        </div>
        <div class="card card-green" style="border-width:2px;">
          <span class="badge b-green">6. Done</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">ปิดสมบูรณ์</div>
          <div class="t-xs"><b>เฉพาะ Lead/Admin/QA</b> ปิดเข้า Done · คำนวณคะแนน 0–100</div>
        </div>
        <div class="card card-red">
          <span class="badge b-red">7. Reopened / Blk</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">เปิดแก้ซ้ำ / บล็อก</div>
          <div class="t-xs">ตีกลับจาก QA/Prod · นับ <span class="mono">reopenCount</span> &amp; Bug Cause (<span class="mono">CF219</span>)</div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:14px; margin-top:14px;">
        <div class="card card-blue">
          <div class="title">ขอบเขตความรับผิดชอบของ Dev / เจ้าของงาน (Member)</div>
          <div class="kv"><span>1. ย้ายการ์ดได้ถึงขั้น</span><strong>Ready for QA / In QA (ห้ามปิด Done เอง)</strong></div>
          <div class="kv"><span>2. ฟิลด์ที่แก้ได้บน Board</span><strong>MR Link · PoC Result · Bug Cause · Self-DoD · Actual MD</strong></div>
          <div class="kv"><span>3. จุดตัดคะแนน On-Time</span><strong>readyForQaAt (หรือ Reply Date) เทียบกับ firstDueOn</strong></div>
        </div>
        <div class="card card-teal">
          <div class="title">ขอบเขตของ QA / Lead / Admin</div>
          <div class="kv"><span>1. สิทธิ์วางแผน &amp; ปิดงาน</span><strong>แก้ Story Points / วันส่ง / ย้ายเข้า Done ได้ทุกขั้น</strong></div>
          <div class="kv"><span>2. เวลารอคิว QA (qaWaitHours)</span><strong>ถูกหักออกจาก Actual MD ของ Dev และแยกดูใน /work/handoff</strong></div>
          <div class="kv"><span>3. เมื่อมีคำขอทบทวนคะแนน</span><strong>อนุมัติติดป้าย REQ / BLK / ENV ได้ใน /quality/disputes</strong></div>
        </div>
      </div>
    `,
  },
  {
    file: '04-auto-sla-first-due-lock.png',
    title: '4. กลไก Policy Auto-SLA ข้ามวันหยุด และกฎปกป้องวันส่งมอบแรก (firstDueOn Lock)',
    sub: 'วิธีแปลงวันที่จาก Custom Fields ของ myProject เข้าสู่ระบบ Scorecard โดยไม่เขียนทับค่าต้นทางและไม่ให้การซิงก์ลบล้าง Baseline เดิม',
    tag: 'policy-sla.ts · firstDueOn Protection',
    body: `
      <div style="display:grid; grid-template-columns: 1.2fr 1fr; gap:16px; align-items:stretch;">
        <div class="card card-blue">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">ก. การคำนวณ Policy &amp; Alert Date (Auto-SLA)</div>
            <span class="badge b-violet">เฉพาะวันทำการ จันทร์–ศุกร์</span>
          </div>
          <div class="kv"><span>1. Receipt Date (<span class="mono">CF43</span>)</span><span>ถ้าว่าง → ใช้ <span class="mono">startDate</span> หรือ <span class="mono">createdDate</span> <b>[Auto]</b></span></div>
          <div class="kv"><span>2. Policy Date (<span class="mono">CF185</span>)</span><span>ถ้าว่าง → <span class="mono">shiftWorkingDays(receipt, +daysByType)</span> <b>[Auto]</b></span></div>
          <div class="kv"><span>3. Alert Date (<span class="mono">CF163</span>)</span><span>ถ้าว่าง → ถอยหลัง <span class="mono">1 วันทำการ</span> จาก Policy Date <b>[Auto]</b></span></div>
          <div class="kv"><span>4. Reply Date (<span class="mono">CF44</span>)</span><span>ถ้าว่าง → ใช้ <span class="mono">readyForQaAt / devDeliveredOn / closedOn</span></span></div>
          <div style="margin-top:10px; padding:8px 10px; background:#ffffff; border-radius:8px; border:1px solid #bfdbfe; font-size:11px;">
            <strong>ค่ามาตรฐานวันทำการ Auto-SLA (daysByType):</strong><br/>
            Bug-Investigate = <b>2 วัน</b> · Ops = <b>2 วัน</b> · Bug-Fix = <b>3 วัน</b> · Spike = <b>3 วัน</b> · Feature / CR / TechDebt = <b>5 วัน</b>
          </div>
        </div>

        <div class="card card-amber">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">ข. ลำดับหาวันส่งมอบ &amp; กฎล็อก firstDueOn</div>
            <span class="badge b-amber">Baseline Guard</span>
          </div>
          <div class="t-sm" style="margin-bottom:8px;">ระบบหา <span class="mono">resolvedDueOn</span> ตามลำดับความสำคัญ 4 ชั้น:</div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:10px;">
            <div class="card" style="padding:7px 9px;"><span class="badge b-blue">1</span> <b>dueDate</b> (OP หลัก)</div>
            <div class="card" style="padding:7px 9px;"><span class="badge b-blue">2</span> <b>cfDueDate</b> (<span class="mono">CF46</span>)</div>
            <div class="card" style="padding:7px 9px;"><span class="badge b-teal">3</span> <b>policyDate</b> (<span class="mono">CF185</span>)</div>
            <div class="card" style="padding:7px 9px;"><span class="badge b-slate">4</span> <b>planDate</b> (<span class="mono">CF45</span>)</div>
          </div>
          <div class="card card-red" style="padding:9px 11px;">
            <div class="title" style="color:#be123c; font-size:12.5px;">กฎเหล็ก first_due_on Protection</div>
            <div class="t-xs" style="color:#881337;">
              • ซิงก์ครั้งแรกที่ <span class="mono">first_due_on</span> ยังว่าง → <b>ล็อกค่า</b>ทันที<br/>
              • ซิงก์รอบถัดไป <b>ห้ามเขียนทับ</b> แม้ผู้ใช้แก้ <span class="mono">dueDate</span> บน myProject<br/>
              • เปลี่ยนได้ทางเดียวเมื่อมีรายการ <b>APPROVED</b> ใน <span class="mono">ticket_due_shifts</span> หรือ MD Mandate Auto-Shift
            </div>
          </div>
        </div>
      </div>
    `,
  },
  {
    file: '05-md-mandate-and-gitlab-flow.png',
    title: '5. โฟลว์งานแทรกด่วน MD Mandate Auto-Shift และการเชื่อม GitLab MR / Unmatched Branch',
    sub: 'ด้านบน: กลไกคุ้มครองคะแนนเมื่อมีงานสั่งด่วนแทรกกลางสปรินต์ · ด้านล่าง: การสกัดรหัส OP-xxxxx เพื่อผูกโค้ดและให้เครดิตรีวิวอัตโนมัติ',
    tag: 'MD-DIRECT & GitLab Automation',
    body: `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <!-- Lane 1: MD Mandate -->
        <div class="card card-amber">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">เส้นทางที่ 1: MD Mandate [MD-DIRECT] Auto-Shift</div>
            <span class="badge b-amber">พักนาฬิกา + คุ้มครอง 40 + 20 คะแนน</span>
          </div>
          <div style="display:grid; grid-template-columns: 1fr 40px 1fr 40px 1fr 40px 1fr; align-items:center;">
            <div class="card" style="padding:9px;"><div class="title" style="font-size:12px;">1. จ่าย/ลากงาน [MD-DIRECT]</div><div class="t-xs">เข้า In Progress หรือ /work/queue</div></div>
            <div class="arrow-r">▶</div>
            <div class="card" style="padding:9px;"><div class="title" style="font-size:12px;">2. ตรวจ WIP ทับซ้อน</div><div class="t-xs">พบใบเปิดเดิมในมือผู้รับ → เปิด Dialog ยืนยัน</div></div>
            <div class="arrow-r">▶</div>
            <div class="card" style="padding:9px;"><div class="title" style="font-size:12px;">3. พักเวลา &amp; เลื่อนวันทำการ</div><div class="t-xs">ตั้ง <span class="mono">isPaused=true</span>, เก็บ <span class="mono">originalFirstDueOn</span> แล้วเลื่อน +N วัน</div></div>
            <div class="arrow-r">▶</div>
            <div class="card card-green" style="padding:9px;"><div class="title" style="font-size:12px;">4. ผลต่อ Score Ledger</div><div class="t-xs">หัก <span class="mono">pausedDays</span> และได้ On-Time 40 + Accuracy 20</div></div>
          </div>
        </div>

        <!-- Lane 2: GitLab Integration -->
        <div class="card card-coral">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">เส้นทางที่ 2: GitLab Branch / MR Auto-Link &amp; 1-Click Create Ticket</div>
            <span class="badge b-coral">mygitplus API v4</span>
          </div>
          <div style="display:grid; grid-template-columns: 220px 44px 260px 44px 1fr; align-items:center;">
            <div class="card" style="padding:10px;">
              <div class="title" style="font-size:12px;">1. สแกน Repo ของโปรเจกต์</div>
              <div class="t-xs">ดึง Branches, MR, Approvals, Commit Dates จาก <span class="mono">gitRepoIds</span></div>
            </div>
            <div class="arrow-r">▶</div>
            <div class="card" style="padding:10px;">
              <div class="title" style="font-size:12px;">2. ตรวจจับรหัส <span class="mono">OP-\\d+</span></div>
              <div class="t-xs">ตรวจจากชื่อ Branch (เช่น <span class="mono">feat/OP-75001-...</span>) หรือ Title ของ MR</div>
            </div>
            <div class="arrow-r">▶</div>
            <div style="display:flex; flex-direction:column; gap:6px;">
              <div class="card card-green" style="padding:8px 10px;">
                <strong>พบใบงานตรงกัน:</strong> ผูก <span class="mono">mrLink</span> อัตโนมัติ + ดึง <span class="mono">reviewers / approved_by</span> เพื่อคิด <b>Reviewer Credit 10–15%</b> + ป้อนเข้า 3-Way Time Audit
              </div>
              <div class="card card-blue" style="padding:8px 10px;">
                <strong>ไม่พบรหัส (Unmatched Branch):</strong> โผล่ใน <span class="mono">/mygit</span> และแท็บ Git โปรเจกต์ → กด <b>"สร้างใบงาน" 1 คลิก</b> (<span class="mono">create-from-branch</span>) สร้างตั๋วบน myProject พร้อมลิงก์กลับทันที
              </div>
            </div>
          </div>
        </div>
      </div>
    `,
  },
  {
    file: '06-scoring-decision-tree.png',
    title: '6. แผนภาพเงื่อนไขและสูตรคำนวณคะแนนใบงาน (100 คะแนน) → ดัชนีพัฒนาการ 6 สายงาน',
    sub: 'แสดงการไหลของตัวเลขตั้งแต่ 1 ใบงานจนถึง Person Development Index (เป้าองค์กร ≥ 75 คะแนน) ตาม shared/domain/scoring.ts',
    tag: 'Scoring Decision Tree · 6 Tracks',
    body: `
      <div style="display:grid; grid-template-columns: 230px 36px 430px 36px 450px; align-items:stretch;">
        <!-- Col 1: Ticket Net Prep -->
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div class="card card-slate">
            <div class="title">1. เช็กสถานะใบงาน</div>
            <div class="t-xs">• ถ้า <b>ยังไม่ปิด</b> (<span class="mono">closed=false</span>) → ไม่คิดคะแนน (<span class="mono">total=null</span>)<br/>• ถ้า <b>ปิดแล้ว</b> → ดำเนินการคำนวณต่อ</div>
          </div>
          <div class="card card-blue">
            <div class="title">2. หักเวลาที่ไม่ใช่ของ Dev</div>
            <div class="t-xs"><span class="mono">Net Actual MD = max(0, actualMd - pausedDays - blockedMd - qaWaitMd)</span><br/>(6 ชม.โฟกัส = 1 MD)</div>
          </div>
          <div class="card card-amber">
            <div class="title">3. ตรวจข้อยกเว้น (Exempt)</div>
            <div class="t-xs">รหัส <b>REQ / BLK / ENV</b> หรือ <b>pausedDays &gt; 0</b> → ได้ <b>Week 40 + Accuracy 20</b> อัตโนมัติ</div>
          </div>
        </div>

        <div class="arrow-r">──▶</div>

        <!-- Col 2: 4 Scoring Axes -->
        <div class="card card-blue">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">4 แกนคะแนนรายใบงาน (เต็ม 100 คะแนน)</div>
            <span class="badge b-blue">SIZE_POINTS: 1..8</span>
          </div>
          <div class="kv"><span><strong>① ส่งตรงสัปดาห์ (40)</strong> <span class="mono">weekOffset ≤ 0</span></span><span class="badge b-green">40 / 20 / 0</span></div>
          <div class="kv" style="flex-direction:column; align-items:flex-start;">
            <div style="width:100%; display:flex; justify-content:space-between;"><span><strong>② ความแม่นยำ Tiered Accuracy (20)</strong></span><span class="badge b-teal">20 / 10 / 0</span></div>
            <div class="t-xs" style="margin-top:3px;">
              • <b>XS (0.25) / S (0.5)</b>: เต็ม <b>[0.5–2.0]</b> · ครึ่ง [0.3–2.5]<br/>
              • <b>M (1.0 MD)</b>: เต็ม <b>[0.8–1.5]</b> · ครึ่ง [0.5–2.0]<br/>
              • <b>L (2.0) / XL (3.0+)</b>: เต็ม <b>[0.85–1.3]</b> · ครึ่ง [0.7–1.6]<br/>
              <span style="color:#be123c;">* หาก Estimate = 0 หรือ Actual = 0 → ได้ 0 (ไม่แต่งเลข)</span>
            </div>
          </div>
          <div class="kv"><span><strong>③ คุณภาพรีวิว (20)</strong> <span class="mono">≤2 รอบ &amp; ไม่ blocker</span></span><span class="badge b-violet">20 / 10 / 0</span></div>
          <div class="kv"><span><strong>④ ไม่ Reopen (20)</strong> <span class="mono">0 ครั้ง=20, 1 ครั้ง=10</span></span><span class="badge b-green">20 / 10 / 0</span></div>
          <div class="kv" style="margin-top:4px; background:#f8fafc; padding:5px 7px; border-radius:6px;">
            <span><strong>★ Spike Score (100/0)</strong></span>
            <span>closed + 0.5/1.0 MD + inTimeBox + childSized</span>
          </div>
        </div>

        <div class="arrow-r">──▶</div>

        <!-- Col 3: 6-Track Index -->
        <div class="card card-violet">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <div class="title">ดัชนีพัฒนาการรายคน 6 สายงาน (เป้า ≥ 75)</div>
            <span class="badge b-violet">ถ่วงน้ำหนัก pts</span>
          </div>
          <div class="kv"><span class="badge b-blue">IMP</span><span class="t-xs"><b>50%</b> คะแนนใบ · <b>20%</b> ตามแผน · <b>15%</b> แม่น · <b>15%</b> ไม่ซ้ำ</span></div>
          <div class="kv"><span class="badge b-teal">RND</span><span class="t-xs"><b>40%</b> DoD · <b>25%</b> Spike · <b>20%</b> Outcome MD · <b>15%</b> รีวิว/ไม่ซ้ำ</span></div>
          <div class="kv"><span class="badge b-blue">QA</span><span class="t-xs"><b>40%</b> คะแนนใบ · <b>25%</b> แม่น · <b>20%</b> ไม่ซ้ำ · <b>15%</b> DoD/แผน</span></div>
          <div class="kv"><span class="badge b-violet">UXBA</span><span class="t-xs"><b>40%</b> แม่น · <b>25%</b> คะแนนใบ · <b>20%</b> ไม่ซ้ำ · <b>15%</b> ตามแผน</span></div>
          <div class="kv"><span class="badge b-amber">SUP</span><span class="t-xs"><b>45%</b> คะแนนใบ · <b>20%</b> ตามแผน · <b>20%</b> ไม่ซ้ำ · <b>15%</b> แม่น</span></div>
          <div class="kv"><span class="badge b-coral">INFRA</span><span class="t-xs"><b>40%</b> คะแนนใบ · <b>25%</b> ไม่ซ้ำ · <b>20%</b> แม่น · <b>15%</b> ตามแผน</span></div>
          <div style="margin-top:8px; padding:7px 9px; background:#ffffff; border-radius:8px; border:1px solid #ddd6fe; font-size:10.5px;">
            <strong>เครดิตร่วม + โควตา:</strong> Reviewer +10–15% Est MD · QA +15% Est MD · <span class="mono">Net Quota = Base × (5 - Leaves - Holidays)/5</span>
          </div>
        </div>
      </div>
    `,
  },
  {
    file: '07-e2e-worked-example-op75001.png',
    title: '7. ตัวอย่างเส้นทางข้อมูลจริงตั้งแต่ต้นจนจบโฟลว์ (End-to-End Worked Example: ใบงาน OP-75001)',
    sub: 'ตามรอยใบงานขนาด M (1.0 MD · 3 pts) ของ Anunya (สาย R&D) ตั้งแต่เปิดตั๋วใน myProject จนปิดงวด Snapshot โดยทุกหน้าจอสอดคล้องกัน 100%',
    tag: 'Worked Consistency Trace · OP-75001',
    body: `
      <div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:10px;">
        <div class="card card-blue">
          <span class="badge b-blue">ขั้นที่ 1 · จ. 02/12 (เปิดตั๋ว)</span>
          <div class="title" style="margin-top:6px;">รับจาก myProject + Auto-SLA</div>
          <div class="t-xs">
            • ประเภท: <b>Feature</b> · Size: <b>M (3 pts)</b><br/>
            • Estimate: <b>6.0 ชม. = 1.0 MD</b><br/>
            • Receipt (<span class="mono">CF43</span>): <b>2026-12-02</b><br/>
            • Policy Auto-SLA (+5d): <b>2026-12-09 [Auto]</b><br/>
            • Alert (<span class="mono">CF163</span>, -1d): <b>2026-12-08 [Auto]</b><br/>
            • <span class="mono">firstDueOn</span> ถูกล็อก: <b>2026-12-09</b>
          </div>
        </div>

        <div class="card card-violet">
          <span class="badge b-violet">ขั้นที่ 2 · อ. 03/12 (จ่ายงาน &amp; WIP)</span>
          <div class="title" style="margin-top:6px;">จ่ายคิว + Board In Progress</div>
          <div class="t-xs">
            • Lead จ่ายจาก <span class="mono">/work/queue</span> ให้ <b>Anunya</b><br/>
            • โควตา: Base 4.0 − เปิด 1.0 − กัน 1.0 = <b>ว่าง 2.0 MD</b><br/>
            • Board แสดง <b>Active WIP = 1 ใบ</b> (≤ 2)<br/>
            • Risk Radar (/me): คะแนนเสี่ยง <b>15 (ต่ำ/ปกติ)</b>
          </div>
        </div>

        <div class="card card-coral">
          <span class="badge b-coral">ขั้นที่ 3 · พ. 04/12 (GitLab &amp; Review)</span>
          <div class="title" style="margin-top:6px;">ผูก MR !412 + Reviewer Credit</div>
          <div class="t-xs">
            • สร้าง Branch <span class="mono">feat/OP-75001-tax-export</span><br/>
            • สแกนเจอรหัส → ผูก <span class="mono">MR !412</span> อัตโนมัติ<br/>
            • Git Commit Span: <b>03/12–05/12 (~1.1 MD)</b><br/>
            • <b>ชนะชัย</b> รีวิว 1 รอบ &amp; Approve → ได้ <b>Peer Credit +0.15 MD</b> (15%)
          </div>
        </div>

        <div class="card card-amber">
          <span class="badge b-amber">ขั้นที่ 4 · พฤ. 05/12 (Fair Cutoff)</span>
          <div class="title" style="margin-top:6px;">เข้า Ready for QA ★ (หยุดเวลา Dev)</div>
          <div class="t-xs">
            • Dev ลากเข้า <b>Ready for QA</b> (Member ทำได้ถึงขั้นนี้)<br/>
            • ระบบบันทึก <span class="mono">readyForQaAt = 2026-12-05</span><br/>
            • เทียบ <span class="mono">firstDueOn (12-09)</span> → <b>weekOffset = 0</b><br/>
            • ติดคิวรอ QA <b>1.8 ชม. (0.30 MD)</b> → ไม่หักคะแนน Dev!
          </div>
        </div>
      </div>

      <div class="arrow-d">▼ ผ่านจุดตัด Fair Cutoff แล้ว → QA ตรวจ DoD ปิดงาน → คำนวณคะแนน, ออดิท 3 ทาง และจับ Snapshot ▼</div>

      <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:12px;">
        <div class="card card-teal">
          <span class="badge b-teal">ขั้นที่ 5 · ศ. 06/12 (QA DoD &amp; Done)</span>
          <div class="title" style="margin-top:6px;">ตรวจรับ + หักเวลา QA + ปิดใบงาน</div>
          <div class="t-xs">
            • QA ตรวจ <span class="mono">/quality/audit</span>: MR ✓ · Unit Test ✓ · Staging ✓ → <b>DoD สมบูรณ์ 100%</b><br/>
            • Time Entry รวม <b>6.6 ชม. (1.10 MD)</b> − QA Wait <b>0.30 MD</b> = <b>Net Actual 0.80 MD → Ratio 0.80x อยู่ในกรอบ M [0.8–1.5]</b><br/>
            • QA ย้ายเข้า <b>Done</b> (<span class="mono">reopenCount = 0</span>) + QA ได้เครดิต <b>+0.15 MD</b>
          </div>
        </div>

        <div class="card card-green">
          <span class="badge b-green">ขั้นที่ 6 · ผลลัพธ์ตรงกันทุกหน้าจอ</span>
          <div class="title" style="margin-top:6px;">Score 100 + 3-Way Audit + Sync Clean</div>
          <div class="t-xs">
            • <span class="mono">/quality/tickets</span>: <b>40 (ตรงเวลา) + 20 (แม่น) + 20 (รีวิว 1 รอบ) + 20 (ไม่แก้ซ้ำ) = 100 คะแนน</b><br/>
            • <span class="mono">/quality/time-audit</span>: Est 1.0 · OP Act 1.1 · Git Span 1.1 → <b>ปกติ (0 Outlier)</b><br/>
            • <span class="mono">/quality/report</span>: <b>Sync Hygiene Clean</b> (มี MR, Est, Act, firstDueOn ครบ)
          </div>
        </div>

        <div class="card card-royal">
          <span class="badge b-slate">ขั้นที่ 7 · สิ้นเดือน 31/12 (Snapshot)</span>
          <div class="title" style="margin-top:6px;">ตรวจ 4 ด่าน → Reports &amp; Teams</div>
          <div class="t-xs">
            • <span class="mono">/admin/snapshot-check</span>: ด่าน 1–4 <b>PASS 100%</b><br/>
            • บันทึก <span class="mono">kpi_snapshots</span> ปิดงวด <b>2026-12</b><br/>
            • <span class="mono">/reports</span> แสดงผลถาวร (ไม่เปลี่ยนตามงานใหม่)<br/>
            • <span class="mono">/teams</span> ส่ง AI Briefing เข้าช่อง Teams (ไม่เปิดเผยอันดับรายคน)
          </div>
        </div>
      </div>
    `,
  },
  {
    file: '08-sprint-lifecycle-and-cases.png',
    title: '8. ภาพรวมตั้งแต่สร้างเกณฑ์ Size → เอาใบงานเข้า Sprint → จบงานจริง → ผลงาน & 6 เคสสถานการณ์',
    sub: 'อธิบายที่มาของเวลาเริ่ม-เวลาจบจริง การคุม Active WIP เมื่อมีหลายใบใน Sprint และผลคะแนนในสถานการณ์ต่างๆ',
    tag: 'Size-to-Outcome · 6 Real Cases',
    body: `
      <div style="display:grid; grid-template-columns: repeat(5, 1fr); gap:10px;">
        <div class="card card-slate">
          <span class="badge b-slate">1. สร้างเกณฑ์ &amp; Size</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">/admin/rubrics</div>
          <div class="t-xs">• 1 MD = <b>6 ชม.โฟกัส</b><br/>• XS–XL (0.25–3.0+ MD)<br/>• กรอบ Ratio ตามขนาด<br/>• น้ำหนัก 6 สาย (เป้า 75)</div>
        </div>
        <div class="card card-blue">
          <span class="badge b-blue">2. ใส่ใบงานเข้า Sprint</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">myProject / Backlog</div>
          <div class="t-xs">• ใส่ Est / Size · ตั้งวันปิด Sprint<br/>• ล็อก <span class="mono">firstDueOn</span><br/>• เช็กโหลดรวม ≤ โควตาสัปดาห์<br/>• กันสำรอง 1 MD</div>
        </div>
        <div class="card card-violet">
          <span class="badge b-violet">3. เริ่มทำ &amp; ลงเวลา</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">Board + GitLab</div>
          <div class="t-xs">• หยิบเข้า <b>In Progress</b> ทีละ 1–2 ใบ<br/>• บันทึก <span class="mono">actualStartOn</span><br/>• Branch <span class="mono">OP-xxx</span> + Time Entry</div>
        </div>
        <div class="card card-coral">
          <span class="badge b-coral">4. จบงานจริง (Cutoff)</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">Ready for QA → Done</div>
          <div class="t-xs">• Dev ส่งเข้า <b>Ready for QA</b> (หยุดเวลา Dev)<br/>• QA ตรวจ DoD → ปิด <b>Done</b><br/>• หัก QA Wait ออกจาก Dev</div>
        </div>
        <div class="card card-green">
          <span class="badge b-green">5. เกิดเป็นผลงาน</span>
          <div class="title" style="margin-top:6px; font-size:12.5px;">Score + Index + Snapshot</div>
          <div class="t-xs">• คะแนน 0–100 ต่อใบ<br/>• เครดิต Reviewer/QA<br/>• ดัชนีบน <span class="mono">/me</span> &amp; <span class="mono">/reports</span></div>
        </div>
      </div>

      <div style="margin-top:14px; font-size:13px; font-weight:800; color:#1e3a8a; margin-bottom:8px;">สรุป 6 เคสสถานการณ์จริงในการทำงานและการคิดคะแนน</div>
      <div style="display:grid; grid-template-columns: repeat(3, 1fr); gap:10px;">
        <div class="card card-blue">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-blue">เคส 1</span><strong>หลายใบจบใน Sprint เดียว</strong></div>
          <div class="t-xs" style="margin-top:5px;">ตั้ง <span class="mono">dueDate</span> ปลาย Sprint เดียวกัน · หยิบเข้า In Progress ทีละ 1–2 ใบไม่ให้ WIP ล้น · ส่งทันศุกร์ได้ <b>On-Time 40 ทุกใบ</b></div>
        </div>
        <div class="card card-teal">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-teal">เคส 2</span><strong>ส่งทันแต่ QA คิวยาว</strong></div>
          <div class="t-xs" style="margin-top:5px;">Fair Cutoff ตัดเวลาที่ <span class="mono">readyForQaAt</span> และหัก <span class="mono">qaWaitHours</span> ออกจาก Dev → <b>Dev ได้เต็ม 100</b> (คิวค้างโชว์ใน /work/handoff)</div>
        </div>
        <div class="card card-amber">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-amber">เคส 3</span><strong>โดนงานแทรก MD-DIRECT</strong></div>
          <div class="t-xs" style="margin-top:5px;">กดพักนาฬิกา (<span class="mono">pausedDays</span>) + เลื่อน <span class="mono">firstDueOn</span> ข้ามวันหยุด · ใบเดิมได้ <b>Week 40 + Accuracy 20</b> อัตโนมัติ</div>
        </div>
        <div class="card card-violet">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-violet">เคส 4</span><strong>แก้สเปก / ติดบล็อก (REQ/BLK)</strong></div>
          <div class="t-xs" style="margin-top:5px;">ยื่นขอทบทวนใน <span class="mono">/quality/disputes</span> → Lead ตรวจ Score Diff แล้วอนุมัติ → <b>คืนคะแนนสัปดาห์ 40 + แม่นยำ 20</b></div>
        </div>
        <div class="card card-slate">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-slate">เคส 5</span><strong>ลืมลงเวลา / ไม่ใส่ Estimate</strong></div>
          <div class="t-xs" style="margin-top:5px;">ระบบ<b>ไม่แต่งเลขให้</b> → Accuracy = 0, /me ขึ้น <span class="mono">รอ Actual MD</span> และถูกแจ้งใน 3-Way Time Audit &amp; Hygiene</div>
        </div>
        <div class="card card-red">
          <div style="display:flex; justify-content:space-between;"><span class="badge b-red">เคส 6</span><strong>ตีกลับ Reopen / Ghost WIP</strong></div>
          <div class="t-xs" style="margin-top:5px;"><span class="mono">reopenCount</span> ลดคะแนน 20 → 10 → 0 + เก็บ <span class="mono">CF219 Bug Cause</span> · เปิดค้างไม่มี Commit ถูกจับใน 3-Way Audit</div>
        </div>
      </div>
    `,
  },
];

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1320, height: 1200 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();

  for (const d of DIAGRAMS) {
    const html = `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8" />
<style>${BASE_CSS}</style>
</head>
<body>
  <div id="diagram-root" class="canvas">
    <div class="hdr">
      <div>
        <div class="hdr-title">${d.title}</div>
        <div class="hdr-sub">${d.sub}</div>
      </div>
      <span class="badge b-blue">${d.tag}</span>
    </div>
    ${d.body}
  </div>
</body>
</html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(150);
    const dest = join(OUT_DIR, d.file);
    await page.locator('#diagram-root').screenshot({ path: dest, animations: 'disabled' });
    const kb = (statSync(dest).size / 1024).toFixed(1);
    console.log(`✅ ${d.file} (${kb} KB)`);
  }

  await browser.close();
  console.log('🎉 All 7 diagrams rendered cleanly!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
