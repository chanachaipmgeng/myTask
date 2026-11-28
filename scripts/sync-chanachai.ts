import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { Pool } = require(resolve(process.cwd(), 'server/node_modules/pg'));

import { mapWorkPackage, DEFAULT_OPENPROJECT_MAPPING } from '../server/src/integrations/openproject/openproject.mapper';
import { upsertWorkItem } from '../server/src/data/work-items.repo';

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgres://manday:manday@localhost:5433/manday',
  });
  const db = {
    query: async (sql: string, params: any[] = []) => {
      const res = await pool.query(sql, params);
      return res.rows;
    },
  };

  console.log('1. Connecting to DB and fetching OpenProject credentials & settings...');
  const appSettingsRes = await pool.query("SELECT value FROM settings WHERE key = 'app'");
  const appSettings = appSettingsRes.rows[0]?.value || {};
  const mapping = appSettings.openprojectMapping || DEFAULT_OPENPROJECT_MAPPING;

  const token = '4411607bbd13c310d6f2144421ad93ff1ce0477efa5f619a4c352f0224a712d8';
  const baseUrl = 'https://myprojectplus.myhr.co.th';
  const authHeader = 'Basic ' + Buffer.from('apikey:' + token).toString('base64');

  const personByOpUser = new Map<number, string>([[90, 'chanachai']]);
  const personTrackById = new Map<string, string>([['chanachai', 'RD']]);
  const spentHours = new Map<number, number>();

  console.log('2. Fetching real OpenProject work packages for Chanachai (User 90)...');
  let page = 1;
  let allWps: any[] = [];
  while (true) {
    const filterJson = JSON.stringify([{ assignee: { operator: '=', values: ['90'] } }]);
    const url = `${baseUrl}/api/v3/work_packages?pageSize=100&offset=${page}&filters=${encodeURIComponent(filterJson)}`;
    const res = await fetch(url, { headers: { Authorization: authHeader } });
    if (!res.ok) {
      throw new Error(`OpenProject API error ${res.status}: ${await res.text()}`);
    }
    const data: any = await res.json();
    const elements = data._embedded?.elements || [];
    allWps.push(...elements);
    console.log(`   Page ${page}: received ${elements.length} work packages (total so far: ${allWps.length} / ${data.total})`);
    if (elements.length < 100 || allWps.length >= data.total) {
      break;
    }
    page++;
  }

  console.log(`3. Mapping and saving ${allWps.length} real work packages into work_items...`);
  let added = 0;
  let openCount = 0;
  let closedCount = 0;

  for (const wp of allWps) {
    const ticket = mapWorkPackage(wp, {
      mapping,
      personByOpUser,
      personTrackById,
      spentHours,
      hoursPerMd: 8,
    });

    // Ensure assignee is chanachai
    ticket.assigneeId = 'chanachai';
    ticket.track = 'RD';
    ticket.opId = wp.id;
    ticket.source = 'openproject';

    await upsertWorkItem(db, ticket, new Date());

    added++;
    if (ticket.closed) {
      closedCount++;
    } else {
      openCount++;
    }
  }

  console.log(`   Saved ${added} tickets: ${openCount} open, ${closedCount} closed.`);

  console.log('4. Simulating GitLab branches & MRs for Chanachai...');
  // Pick 2 open tickets to link branches, and 2 unmatched branches for testing 1-Click Ticket Creation
  const openWps = allWps.filter((w) => !w._embedded?.status?.isClosed);
  const sampleTicket1 = openWps[0] ? `OP-${openWps[0].id}` : 'OP-14957';
  const sampleTicket2 = openWps[1] ? `OP-${openWps[1].id}` : 'OP-16486';

  const mockBranches = [
    {
      project_id: 48,
      project_name: 'myhr-core-api',
      branch_name: 'feat/chanachai/rd-gemini-smart-copilot',
      author_username: 'chanachai.o',
      person_id: 'chanachai',
      ticket_id: null, // UNMATCHED - ready for 1-Click Ticket creation!
      web_url: 'https://mygitplus.myhr.co.th/research/myhr-core-api/-/tree/feat/chanachai/rd-gemini-smart-copilot',
      last_commit_sha: '7a9c8b1d',
      last_commit_title: 'feat(ai): integrate gemini 2.5 flash smart assistant and Thai smart engine',
      last_commit_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      status: 'active',
    },
    {
      project_id: 48,
      project_name: 'myhr-core-api',
      branch_name: 'fix/chanachai/token-rotation-and-auth-guard',
      author_username: 'chanachai.o',
      person_id: 'chanachai',
      ticket_id: null, // UNMATCHED - ready for 1-Click Ticket creation!
      web_url: 'https://mygitplus.myhr.co.th/research/myhr-core-api/-/tree/fix/chanachai/token-rotation-and-auth-guard',
      last_commit_sha: '4b3f1e9c',
      last_commit_title: 'fix(security): sanitize external URLs and rotate auth tokens',
      last_commit_at: new Date(Date.now() - 5 * 3600_000).toISOString(),
      status: 'active',
    },
    {
      project_id: 48,
      project_name: 'myhr-core-api',
      branch_name: `feat/chanachai/${sampleTicket1.toLowerCase()}-service-implementation`,
      author_username: 'chanachai.o',
      person_id: 'chanachai',
      ticket_id: sampleTicket1, // MATCHED to real ticket
      web_url: `https://mygitplus.myhr.co.th/research/myhr-core-api/-/tree/feat/chanachai/${sampleTicket1.toLowerCase()}-service-implementation`,
      last_commit_sha: '9e2d5a7f',
      last_commit_title: `feat(${sampleTicket1}): implement backend domain service for openproject workpackage`,
      last_commit_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
      status: 'active',
    },
    {
      project_id: 48,
      project_name: 'myhr-core-api',
      branch_name: `fix/chanachai/${sampleTicket2.toLowerCase()}-sla-policy-date-patch`,
      author_username: 'chanachai.o',
      person_id: 'chanachai',
      ticket_id: sampleTicket2, // MATCHED to real ticket
      web_url: `https://mygitplus.myhr.co.th/research/myhr-core-api/-/tree/fix/chanachai/${sampleTicket2.toLowerCase()}-sla-policy-date-patch`,
      last_commit_sha: '3c8e1a2b',
      last_commit_title: `fix(${sampleTicket2}): handle customField SLA dates gracefully`,
      last_commit_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
      status: 'active',
    },
  ];

  for (const b of mockBranches) {
    await pool.query(
      `INSERT INTO git_branches (
        project_id, project_name, branch_name, author_username, person_id,
        ticket_id, web_url, last_commit_sha, last_commit_title, last_commit_at, status, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
      ON CONFLICT (project_id, branch_name) DO UPDATE SET
        ticket_id = EXCLUDED.ticket_id,
        person_id = EXCLUDED.person_id,
        author_username = EXCLUDED.author_username,
        last_commit_sha = EXCLUDED.last_commit_sha,
        last_commit_title = EXCLUDED.last_commit_title,
        last_commit_at = EXCLUDED.last_commit_at,
        status = EXCLUDED.status,
        updated_at = NOW()`,
      [
        b.project_id,
        b.project_name,
        b.branch_name,
        b.author_username,
        b.person_id,
        b.ticket_id,
        b.web_url,
        b.last_commit_sha,
        b.last_commit_title,
        b.last_commit_at,
        b.status,
      ],
    );
  }

  console.log(`   Seeded ${mockBranches.length} git branches (2 unmatched + 2 matched to real tickets).`);

  // Record a clean sync run record in sync_runs
  await pool.query(
    `INSERT INTO sync_runs (connection, trigger, started_by, started_at, finished_at, status, added, updated, unchanged)
     VALUES ('openproject', 'manual', 'chanachai', NOW() - interval '2 seconds', NOW(), 'success', $1, 0, 0)`,
    [added],
  );

  console.log('5. Done! Clean, authentic dataset ready for testing.');
  await pool.end();
}

main().catch((err) => {
  console.error('Fatal error in sync-chanachai:', err);
  process.exit(1);
});
