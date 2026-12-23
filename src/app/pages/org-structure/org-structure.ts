import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { ApiClient } from '../../core/api-client';
import { canEditAdmin, effectiveRole, hoursPerMd, weeklyQuotas } from '../../core/admin-settings';
import { Department, Person, Team } from '../../core/models';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { isTeamAllowed } from '../../../../shared/domain/team-visibility';
import {
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  ProfileCardComponent,
  SectionCardComponent,
} from '../../shared/ui';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { pageName } from '../../core/page-name';
import { OrgPeopleTabsComponent } from '../person-workspace/org-people-tabs';

@Component({
  selector: 'app-org-structure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    OrgPeopleTabsComponent,
    SfButtonComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    KpiStatCardComponent,
    ProfileCardComponent,
    SectionCardComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './org-structure.html',
})
export class OrgStructurePage implements OnInit {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  protected readonly theme = inject(ThemeService);
  private readonly workspace = inject(WorkspaceFilter);

  protected readonly pageName = pageName;
  protected readonly canEdit = canEditAdmin;
  protected readonly hoursPerMd = hoursPerMd;
  protected readonly role = effectiveRole;

  protected readonly loading = signal(true);
  protected readonly departments = signal<Department[]>([]);
  protected readonly teams = signal<Team[]>([]);
  protected readonly people = signal<Person[]>([]);
  protected readonly company = signal<{
    name: string;
    workHoursPerDay: number;
    workDaysPerWeek: number;
    standardQuota: Record<string, number>;
    headquarters: string;
  }>({
    name: 'myHR Information Technology Co., Ltd.',
    workHoursPerDay: 6,
    workDaysPerWeek: 5,
    standardQuota: { Senior: 3.5, Mid: 4, Junior: 3, FirstMonth: 2 },
    headquarters: 'Bangkok, Thailand',
  });

  // Dialog State: Department
  protected readonly deptDialogOpen = signal(false);
  protected readonly deptFormId = signal('');
  protected readonly deptFormName = signal('');
  protected readonly deptSaving = signal(false);
  /** Editing keeps the id fixed: the API upserts by id, so changing it would create a new department. */
  protected readonly deptEditing = signal(false);

  // Dialog State: Team
  protected readonly teamDialogOpen = signal(false);
  protected readonly teamFormId = signal('');
  protected readonly teamFormDept = signal('');
  protected readonly teamFormName = signal('');
  protected readonly teamFormLeadId = signal('');
  protected readonly teamSaving = signal(false);

  protected readonly deptOptions = computed(() =>
    this.departments().map((d) => ({ text: `${d.name} (${d.id})`, value: d.id })),
  );

  protected readonly companyHeadline = computed(() => {
    const company = this.company();
    return [
      { label: 'ชม./วัน', value: String(this.hoursPerMd()) },
      { label: 'วัน/สัปดาห์', value: String(company.workDaysPerWeek || 5) },
      { label: 'คนในระบบ', value: String(this.people().length) },
    ];
  });

  protected readonly companyWorkFacts = computed(() => {
    return [
      { label: 'ชั่วโมงทำงาน', value: `${this.hoursPerMd()} ชม./MD` },
      { label: 'วันทำงาน', value: 'จันทร์–ศุกร์' },
      { label: 'วันหยุด', value: 'เสาร์–อาทิตย์' },
    ];
  });

  // Same source as /people (admin weekly quota settings) — the API's company.standardQuota
  // fell back to 5/5/5 here when its keys did not match.
  protected readonly companyQuotaFacts = computed(() => {
    const quota = weeklyQuotas();
    return [
      { label: 'Senior', value: `${quota.Senior} MD` },
      { label: 'Mid', value: `${quota.Mid} MD` },
      { label: 'Junior', value: `${quota.Junior} MD` },
      { label: 'เดือนแรก', value: `${quota.FirstMonth} MD` },
    ];
  });

  protected readonly companyScoreFacts = computed(() => [
    { label: 'วันตัดส่งงาน Dev', value: 'เข้า Ready for QA ครั้งแรก' },
    { label: 'หักวันหยุด', value: 'ลา + นักขัตฤกษ์' },
    { label: 'พักงาน', value: 'ไม่นับวันที่ถูกพัก' },
  ]);

  protected readonly leadOptions = computed(() => [
    { text: '-- ยังไม่กำหนด Lead --', value: '' },
    ...this.people().map((p) => ({
      text: `${p.nickname} · ${p.role || p.jobTitle || p.level} (${p.access ?? 'member'})`,
      value: p.id,
    })),
  ]);

  async ngOnInit(): Promise<void> {
    await this.loadStructure();
  }

  protected async loadStructure(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.getOrgStructure();
      if (res?.company) {
        this.company.set(res.company);
      }
      this.departments.set(res.departments ?? []);
      this.teams.set(res.teams ?? []);
      await this.scorecard.whenReady();
      this.people.set(this.scorecard.people());
    } catch {
      // Fallback to scorecard cache
      await this.scorecard.whenReady();
      this.departments.set(this.scorecard.departments());
      this.teams.set(this.scorecard.teams());
      this.people.set(this.scorecard.people());
    } finally {
      this.loading.set(false);
    }
  }

  protected getTeamsForDept(deptId: string): Team[] {
    return this.visibleTeams().filter((t) => t.departmentId === deptId);
  }

  protected getLeadPerson(leadId: string | null): Person | undefined {
    if (!leadId) return undefined;
    return this.people().find((p) => p.id === leadId);
  }

  protected getTeamMemberCount(teamId: string): number {
    return this.people().filter((p) => p.teamId === teamId).length;
  }

  /** ผู้ดูที่ถูกจำกัดทีม (เช่น lead) โหลดรายชื่อได้เฉพาะทีมในสิทธิ์ — ทีมอื่นจึงนับสมาชิกไม่ได้ */
  protected readonly scopeLimited = computed(() => this.workspace.allowedTeams() !== null);

  /** Teams the viewer may open; the others cannot be counted or opened, so they are left out. */
  protected readonly visibleTeams = computed(() =>
    this.teams().filter((team) => isTeamAllowed(this.workspace.allowedTeams(), team.id)),
  );

  /** Every department for unrestricted viewers, else the ones that hold a team they may open. */
  protected readonly visibleDepartments = computed(() => {
    if (!this.scopeLimited()) return this.departments();
    const ids = new Set(this.visibleTeams().map((team) => team.departmentId));
    return this.departments().filter((dept) => ids.has(dept.id));
  });

  protected teamCardView(team: Team, deptName: string) {
    const sameAsDept = team.name === deptName;
    const lead = this.getLeadPerson(team.leadId);
    return {
      leadId: lead?.id ?? null,
      leadName: lead?.nickname || '',
      title: sameAsDept ? lead?.nickname || 'ทีมปฏิบัติการ' : team.name,
      subtitle: sameAsDept
        ? 'หัวหน้าทีม'
        : lead
          ? `${lead.nickname} · หัวหน้าทีม`
          : 'ยังไม่กำหนดหัวหน้าทีม',
      badges: [] as { label: string; tone: 'secondary' }[],
      stats: [{ label: 'สมาชิก', value: `${this.getTeamMemberCount(team.id)} คน` }],
    };
  }

  // --- Department Actions ---
  protected openAddDeptDialog(): void {
    this.deptEditing.set(false);
    this.deptFormId.set('');
    this.deptFormName.set('');
    this.deptDialogOpen.set(true);
  }

  protected openEditDeptDialog(dept: Department): void {
    this.deptEditing.set(true);
    this.deptFormId.set(dept.id);
    this.deptFormName.set(dept.name);
    this.deptDialogOpen.set(true);
  }

  protected async saveDepartment(): Promise<void> {
    const id = this.deptFormId().trim();
    const name = this.deptFormName().trim();
    if (!id || !name) {
      this.notice.warning('กรุณาระบุรหัสและชื่อแผนก');
      return;
    }
    this.deptSaving.set(true);
    try {
      const res = await this.api.createOrUpdateDepartment({ id, name });
      if (res.ok) {
        this.notice.success(`บันทึกแผนก ${name} เรียบร้อยแล้ว`);
        this.deptDialogOpen.set(false);
        await this.loadStructure();
      } else {
        this.notice.error(res.message ?? 'บันทึกแผนกไม่สำเร็จ');
      }
    } catch (err) {
      this.notice.error(`เกิดข้อผิดพลาด: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.deptSaving.set(false);
    }
  }

  // --- Team Actions ---
  protected openAddTeamDialog(defaultDeptId?: string): void {
    this.teamFormId.set('');
    this.teamFormDept.set(defaultDeptId ?? (this.departments()[0]?.id || ''));
    this.teamFormName.set('');
    this.teamFormLeadId.set('');
    this.teamDialogOpen.set(true);
  }

  protected openEditTeamDialog(team: Team): void {
    this.teamFormId.set(team.id);
    this.teamFormDept.set(team.departmentId);
    this.teamFormName.set(team.name);
    this.teamFormLeadId.set(team.leadId ?? '');
    this.teamDialogOpen.set(true);
  }

  protected async saveTeam(): Promise<void> {
    const id = this.teamFormId().trim();
    const departmentId = this.teamFormDept().trim();
    const name = this.teamFormName().trim();
    const leadId = this.teamFormLeadId().trim() || null;
    if (!id || !departmentId || !name) {
      this.notice.warning('กรุณาระบุรหัสทีม แผนก และชื่อทีม');
      return;
    }
    this.teamSaving.set(true);
    try {
      const res = await this.api.createOrUpdateTeam({ id, departmentId, name, leadId });
      if (res.ok) {
        this.notice.success(`บันทึกทีม ${name} เรียบร้อยแล้ว`);
        this.teamDialogOpen.set(false);
        await this.loadStructure();
        await this.scorecard.reloadFromApi();
      } else {
        this.notice.error(res.message ?? 'บันทึกทีมไม่สำเร็จ');
      }
    } catch (err) {
      this.notice.error(`เกิดข้อผิดพลาด: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.teamSaving.set(false);
    }
  }
}
