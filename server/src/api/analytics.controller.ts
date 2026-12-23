import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get, Post, Req } from '@nestjs/common';
import { AnalyticsReport, buildAnalyticsReport } from '../../../shared/domain/analytics';
import { withoutOlderClosed } from '../../../shared/domain/closed-window';
import { EmployeeLeave, Person, Ticket } from '../../../shared/domain/models';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { filterPeopleByWorkspace, filterTicketsByWorkspace } from '../../../shared/domain/workspace-scope';
import { AuthedRequest, Roles, withHomeScope } from '../auth/auth.guard';
import { ScopeContext, VisibilityScopeService } from '../auth/visibility-scope.service';
import { TtlCache } from '../common/ttl-cache';
import { listLeaves } from '../data/multi-team.repo';
import { listWorkItems } from '../data/work-items.repo';
import { Db } from '../db/db.service';

@Controller('api/analytics')
export class AnalyticsController {
  private readonly reportCache = new TtlCache<AnalyticsReport>(60_000, 50);

  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
  ) {}

  @Roles('admin', 'lead')
  @Get('report')
  async getReport(@Req() req: AuthedRequest): Promise<AnalyticsReport> {
    const ctx = await this.scope.resolve(req.authUser);
    return this.reportCache.getOrSet(reportKey(ctx), () => this.buildReport(ctx));
  }

  @Roles('admin', 'lead')
  @Post('run')
  async runNow(@Req() req: AuthedRequest): Promise<AnalyticsReport> {
    // Changes no data, so it follows the page's team scope like the report itself.
    const ctx = await this.scope.resolve(req.authUser && withHomeScope(req.authUser, req));
    const report = await this.buildReport(ctx);
    this.reportCache.set(reportKey(ctx), report);
    await this.db.audit(req.authUser?.person.id ?? null, 'analytics.run', 'python_engine', {
      engine: report.engine,
      readinessScore: report.syncHygiene.readinessScore,
      issueCount: report.syncHygiene.issueCount,
    });
    return report;
  }

  /**
   * Counts what the page counts with no filter: people of the caller's teams and their tickets,
   * open or closed since 1 January. Tickets without an owner belong to no team.
   */
  private async buildReport(ctx: ScopeContext): Promise<AnalyticsReport> {
    const [allTickets, leaves] = await Promise.all([listWorkItems(this.db), listLeaves(this.db)]);
    const scope = { allowedTeams: ctx.allowedTeams };
    const tickets = withoutOlderClosed(filterTicketsByWorkspace(allTickets, ctx.allPeople, scope), todayInBangkok());
    return runPythonAnalyticsOrFallback(filterPeopleByWorkspace(ctx.allPeople, scope), tickets, leaves);
  }
}

/** One saved report per set of teams. */
function reportKey(ctx: ScopeContext): string {
  return ctx.allowedTeams === null ? 'all' : `teams:${[...ctx.allowedTeams].sort().join(',')}`;
}

let cachedPythonCmd: string | null | undefined;
let cachedScriptPath: string | null | undefined;

function resolveScriptPath(): string | null {
  if (cachedScriptPath !== undefined) return cachedScriptPath;
  const candidates = [
    resolve(process.cwd(), 'scripts/analytics_engine.py'),
    resolve(process.cwd(), '../scripts/analytics_engine.py'),
  ];
  cachedScriptPath = candidates.find((p) => existsSync(p)) ?? null;
  return cachedScriptPath;
}

export async function runPythonAnalyticsOrFallback(
  people: readonly Person[],
  tickets: readonly Ticket[],
  leaves: readonly EmployeeLeave[] = [],
): Promise<AnalyticsReport> {
  // The TypeScript fallback takes each person's leave off their plan quota. The Python engine
  // builds its own index from ticket scores only (no plan quota), so leave does not apply there.
  const scriptPath = resolveScriptPath();
  if (!scriptPath || cachedPythonCmd === null) {
    return buildAnalyticsReport(people, tickets, 'typescript-fallback', { leaves });
  }

  const cmds = cachedPythonCmd ? [cachedPythonCmd] : ['python', 'python3', 'py'];
  for (const cmd of cmds) {
    try {
      const report = await invokePythonScript(cmd, scriptPath, { people, tickets });
      if (report && report.syncHygiene) {
        cachedPythonCmd = cmd;
        return report;
      }
    } catch {
      // Try next python binary candidate
    }
  }
  if (!cachedPythonCmd) {
    cachedPythonCmd = null;
  }
  return buildAnalyticsReport(people, tickets, 'typescript-fallback', { leaves });
}

function invokePythonScript(
  command: string,
  scriptPath: string,
  payload: { people: readonly Person[]; tickets: readonly Ticket[] },
): Promise<AnalyticsReport> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 5000,
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', () => undefined);
    child.stdin.on('error', () => undefined);
    child.on('error', (err) => rejectPromise(err));
    child.on('close', (code) => {
      if (code !== 0) {
        rejectPromise(new Error(`python exited with code ${code}`));
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolvePromise(JSON.parse(text) as AnalyticsReport);
      } catch (err) {
        rejectPromise(err);
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}
