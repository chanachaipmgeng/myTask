import { ChangeDetectionStrategy, Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { map } from 'rxjs';
import { GitBranchItem } from '../../../../shared/domain/git-branch';
import { canAssignWork, currentViewer, effectiveRole } from '../../core/admin-settings';
import { ApiClient, GitLabIntegration, OpenMrItem } from '../../core/api-client';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { MyGitMatch, MyGitSyncAdapter, MyGitUnmatched } from '../../core/mygit-sync';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  TicketCreateDialogComponent,
} from '../../shared/ui';
import { GitActivityHeatmapComponent } from '../../shared/ui/git-activity-heatmap/git-activity-heatmap';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-mygit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    SfCheckboxComponent,
    SfGridComponent,
    SfMessageComponent,
    TicketCreateDialogComponent,
    GitActivityHeatmapComponent,
  ],
  templateUrl: './mygit.html',
})
export class MyGitPage {
  @ViewChild('createTicketDialog') createTicketDialog?: TicketCreateDialogComponent;

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly canSwitchGitScope = computed(() => effectiveRole() !== 'member');
  protected readonly gitScopeOptions: FilterChipOption[] = [
    { id: 'mine', label: 'ของฉัน' },
    { id: 'team', label: 'ของทีม' },
  ];
  protected readonly gitScope = computed(() => (this.isMine() ? 'mine' : 'team'));
  protected setGitScope(id: string): void {
    if (id === 'mine') {
      void this.router.navigate(['/mygit'], { queryParams: { scope: 'mine' }, queryParamsHandling: 'merge' });
      return;
    }
    if (id === 'team') {
      void this.router.navigate(['/mygit'], { queryParams: { scope: 'team' }, queryParamsHandling: 'merge' });
    }
  }
  private readonly mygit = inject(MyGitSyncAdapter);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly notice = inject(ShellNotice);
  private readonly api = inject(ApiClient, { optional: true });
  private readonly ticketDetail = inject(TicketDetailService);

  private readonly queryScope = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('scope') ?? '')),
    { initialValue: this.route.snapshot.queryParamMap.get('scope') ?? '' },
  );

  protected readonly isMine = computed(
    () =>
      this.route.snapshot.data['scope'] === 'mine' ||
      this.queryScope() === 'mine' ||
      effectiveRole() === 'member',
  );
  protected readonly inboxTab = signal<'all' | 'activity' | 'mrs' | 'unmatched' | 'tickets' | 'sync'>('all');
  protected readonly inboxChipOptions = computed((): FilterChipOption[] => {
    const options: FilterChipOption[] = [
      { id: 'all', label: 'ทั้งหมด' },
      { id: 'activity', label: 'กิจกรรม Git' },
      {
        id: 'unmatched',
        label: 'Branch ยังไม่ผูกใบงาน',
        count: this.unmatchedBranches().length || null,
      },
      { id: 'mrs', label: 'คิวรอรีวิว MR', count: this.openMrs().length || null },
    ];
    if (this.isMine()) {
      options.push({ id: 'tickets', label: 'ใบงานที่ผูก MR ของฉัน' });
    } else {
      options.push({ id: 'sync', label: 'ซิงก์ GitLab & ประวัติ' });
    }
    return options;
  });
  protected onInboxTab(id: string): void {
    if (id === 'all' || id === 'activity' || id === 'mrs' || id === 'unmatched' || id === 'tickets' || id === 'sync') {
      this.inboxTab.set(id);
    }
  }
  protected readonly activePersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );
  protected readonly assignedToMe = signal(false);
  protected readonly isUsingApi = computed(
    () => this.scorecard.usingApi(),
  );
  protected readonly openMrs = signal<OpenMrItem[]>([]);
  protected readonly openMrSource = signal<'live' | 'offline'>('offline');
  protected readonly loadingOpenMrs = signal(false);

  // Git Branches & Unmatched Detection
  protected readonly branches = signal<GitBranchItem[]>([]);
  protected readonly loadingBranches = signal(false);
  protected readonly syncingBranches = signal(false);
  protected readonly unmatchedBranches = computed(() =>
    this.branches().filter((b) => !b.ticketId),
  );

  protected readonly unmatchedBranchColumns: SfGridColumn[] = [
    { field: 'actions', headerText: 'สร้างใบงาน', width: 108, textAlign: 'Center' },
    { field: 'branchName', headerText: 'ชื่อ Branch', width: 165, cellType: 'code', linkField: 'webUrl' },
    { field: 'projectName', headerText: 'โปรเจกต์ Git', width: 115, cellType: 'badge', badgeTone: 'indigo' },
    { field: 'personName', headerText: 'ผู้สร้าง / Dev', width: 120, cellType: 'person', personIdField: 'personId' },
    { field: 'lastCommitTitle', headerText: 'คอมมิตล่าสุด', width: 165 },
    { field: 'lastCommitAt', headerText: 'เวลา Commit', width: 145, cellType: 'datetime' },
  ];

  protected readonly unmatchedBranchGridOptions: SfGridOptions = listGridOptions({
    id: 'mygit-unmatched-branches-grid',
    paging: true,
    pageSize: 10,
    search: false,
    excelExport: true,
  });
  protected readonly myTicketsWithMr = computed(() => {
    const selfId = this.activePersonId();
    const tickets = this.isMine()
      ? this.workspace.applyToTickets(this.scorecard.tickets()).filter((t) => t.assigneeId === selfId)
      : this.workspace.applyToTickets(this.scorecard.tickets());
    return tickets.map((t) => ({
      id: t.id,
      title: t.title || t.module,
      status: t.workflowStatus ?? (t.closed ? 'Done' : 'In Progress'),
      mrLink: t.mrLink?.trim() || 'ยังไม่แนบลิงก์ MR',
      hasMr: !!t.mrLink?.trim(),
      reviewRounds: t.reviewRounds,
      reopenCount: t.reopenCount,
    }));
  });

  protected readonly gitKpis = computed(() => {
    const tickets = this.myTicketsWithMr();
    const withMr = tickets.filter((t) => t.hasMr).length;
    const mrPct = tickets.length > 0 ? Math.round((withMr / tickets.length) * 100) : 0;
    const pending = this.loadingBranches() || this.loadingOpenMrs();
    return {
      pending,
      openMrs: this.openMrs().length,
      unmatchedBranches: this.unmatchedBranches().length,
      totalBranches: this.branches().length,
      withMr,
      totalTickets: tickets.length,
      mrPct,
    };
  });

  protected readonly canSyncApi = canAssignWork;
  protected readonly openMrColumns: SfGridColumn[] = [
    { field: 'title', headerText: 'คำขอรวมโค้ด', width: 210, cellType: 'title-sub', subtitleField: 'authorName' },
    { field: 'ticketId', headerText: 'ใบงาน', width: 95, cellType: 'ticket-link' },
    { field: 'ageHours', headerText: 'ค้าง (ชม.)', width: 85, textAlign: 'Right', cellType: 'metric', format: 'N1' },
    { field: 'ciStatus', headerText: 'สถานะบิลด์', width: 110, cellType: 'badge' },
    { field: 'reviewers', headerText: 'ผู้รีวิว', width: 145 },
    { field: 'webUrl', headerText: 'ลิงก์', width: 95, cellType: 'link', linkLabel: 'เปิด MR' },
  ];
  protected readonly openMrGridOptions: SfGridOptions = listGridOptions({
    id: 'mygit-open-mrs-grid-v2',
    height: '240',
    excelExport: true,
    csvExport: true,
    exportFileName: 'open-mrs',
  });
  protected readonly myTicketsMrColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัสใบงาน', width: 120, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน / โมดูล', width: 240 },
    { field: 'status', headerText: 'สถานะงาน', width: 145, cellType: 'badge' },
    { field: 'mrLink', headerText: 'คำขอรวมโค้ด', width: 140, cellType: 'link', linkLabel: 'ดู MR' },
    { field: 'reviewRounds', headerText: 'รอบรีวิว', width: 95, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 95, textAlign: 'Right', cellType: 'metric', format: 'N0' },
  ];
  protected readonly myTicketsMrGridOptions: SfGridOptions = listGridOptions({
    id: 'mygit-my-tickets-grid',
    height: '240',
  });
  protected readonly matchedColumns: SfGridColumn[] = [
    { field: 'sha', headerText: 'รหัสคอมมิต / MR', width: 125, cellType: 'code' },
    { field: 'ticketId', headerText: 'ใบงาน', width: 125, cellType: 'ticket-link' },
    { field: 'reviewRounds', headerText: 'รอบรีวิว', width: 100, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 95, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reviewBefore', headerText: 'รีวิวก่อน', width: 110, textAlign: 'Right', cellType: 'score' },
    { field: 'reviewAfter', headerText: 'รีวิวหลัง', width: 110, textAlign: 'Right', cellType: 'score' },
    { field: 'mrLink', headerText: 'ลิงก์ MR', width: 120, cellType: 'link', linkLabel: 'เปิด MR' },
    { field: 'mergedAt', headerText: 'เวลา merge', width: 165, cellType: 'datetime' },
    { field: 'message', headerText: 'ข้อความ', width: 260 },
  ];
  protected readonly matchedGridOptions: SfGridOptions = listGridOptions({
    id: 'mygit-matched-grid',
    height: '220',
    excelExport: true,
    exportFileName: 'mygit-matched',
  });
  protected readonly unmatchedColumns: SfGridColumn[] = [
    { field: 'sha', headerText: 'รหัสคอมมิต / MR', width: 125, cellType: 'code' },
    { field: 'ticketId', headerText: 'รหัสที่อ้าง', width: 135, cellType: 'code' },
    { field: 'mergedAt', headerText: 'เวลา merge', width: 165, cellType: 'datetime' },
    { field: 'message', headerText: 'ข้อความ', width: 320 },
  ];
  protected readonly unmatchedGridOptions: SfGridOptions = listGridOptions({
    id: 'mygit-unmatched-grid',
    height: '180',
  });
  protected readonly matched = signal<MyGitMatch[]>([]);
  protected readonly unmatched = signal<MyGitUnmatched[]>([]);
  protected readonly gitlabInfo = signal<GitLabIntegration | null>(null);
  protected readonly syncing = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal('');
  protected readonly synced = signal(false);

  private lastMineScope: boolean | null = null;

  constructor() {
    void this.scorecard.whenReady().then(() => {
      void this.loadGitLabStatus();
      void this.loadOpenMrs();
    });
    effect(() => {
      const mine = this.isMine();
      if (this.lastMineScope !== mine) {
        this.lastMineScope = mine;
        this.assignedToMe.set(mine);
        if (this.scorecard.apiReady()) {
          void this.loadOpenMrs();
        }
      }
      if (mine && this.inboxTab() === 'sync') {
        this.inboxTab.set('all');
      }
      this.workspace.personId();
      if (this.scorecard.apiReady()) {
        void this.loadBranches();
      }
    });
  }

  protected async loadBranches(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi()) return;
    this.loadingBranches.set(true);
    try {
      const res = await this.api.getGitBranches({
        personId: this.isMine() ? this.activePersonId() : (this.workspace.personId() || undefined),
      });
      this.branches.set(res.branches ?? []);
    } catch {
      // ignore
    } finally {
      this.loadingBranches.set(false);
    }
  }

  protected async syncBranchesFromGitLab(): Promise<void> {
    if (!this.api || this.syncingBranches()) return;
    if (effectiveRole() === 'member') {
      this.notice.warning('เฉพาะ admin หรือ lead เท่านั้นที่สั่งซิงก์ GitLab ได้');
      return;
    }
    this.syncingBranches.set(true);
    try {
      const res = await this.api.syncGitBranches();
      if (res.ok) {
        this.notice.success(
          `ซิงก์ดึงข้อมูลสำเร็จ ${res.totalBranches} Branches (พบ ${res.unmatchedCount} Branch ที่ยังไม่มีใบงาน)`,
          'ซิงก์ Git Branches สำเร็จ',
        );
        await this.loadBranches();
      } else {
        this.notice.error(res.message || '', 'ซิงก์ล้มเหลว');
      }
    } catch (err) {
      this.notice.error(
        err instanceof Error ? err.message : String(err),
        'เกิดข้อผิดพลาดในการซิงก์ Branch',
      );
    } finally {
      this.syncingBranches.set(false);
    }
  }

  protected onCreateTicketFromBranch(branch: GitBranchItem): void {
    this.createTicketDialog?.open(branch);
  }

  protected async onTicketCreated(ev: { ticketId: string; branchId?: number }): Promise<void> {
    await this.loadBranches();
  }

  private async loadGitLabStatus(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi() || effectiveRole() === 'member') {
      return;
    }
    try {
      const info = await this.api.getGitLab();
      this.gitlabInfo.set(info);
    } catch {
      // ignore offline
    }
  }

  protected async loadOpenMrs(): Promise<void> {
    this.loadingOpenMrs.set(true);
    try {
      if (!this.api || !this.scorecard.usingApi()) {
        this.openMrSource.set('offline');
        this.openMrs.set(this.offlineOpenMrs());
        return;
      }
      const res = await this.api.getOpenMrs(this.assignedToMe());
      this.openMrSource.set(res.source);
      this.openMrs.set(res.items ?? []);
      if (res.message) {
        this.notice.warning(res.message);
      }
    } catch {
      this.openMrSource.set('offline');
      this.openMrs.set(this.offlineOpenMrs());
    } finally {
      this.loadingOpenMrs.set(false);
    }
  }

  protected onAssignedFilter(checked: boolean): void {
    this.assignedToMe.set(checked);
    void this.loadOpenMrs();
  }

  protected ciTone(status: string): BadgeTone {
    switch (status) {
      case 'passed':
        return 'success';
      case 'failed':
        return 'danger';
      case 'running':
        return 'warning';
      default:
        return 'secondary';
    }
  }

  protected openTicket(id: string): void {
    if (id) this.ticketDetail.open(id);
  }

  private offlineOpenMrs(): OpenMrItem[] {
    const selfGit = (
      currentSession()?.person.gitlabUsername ||
      this.scorecard.roster().find((p) => p.id === this.activePersonId())?.gitlabUsername ||
      ''
    ).toLowerCase();
    return this.scorecard
      .tickets()
      .filter((t) => !!t.mrLink?.trim() && !t.closed)
      .filter((t) => {
        if (!this.assignedToMe() || !selfGit) return true;
        const reviewers = (t.reviewers ?? []).map((r) => r.toLowerCase());
        return reviewers.includes(selfGit) || t.assigneeId !== this.activePersonId();
      })
      .slice(0, 12)
      .map((t, index) => ({
        projectId: 'offline',
        iid: index + 1,
        title: t.title || t.mrLink || t.id,
        webUrl: t.mrLink || '',
        author: t.assigneeId,
        reviewers: t.reviewers ?? [],
        ticketId: t.id,
        ageHours: 8 + index,
        ciStatus: (index % 3 === 0 ? 'passed' : index % 3 === 1 ? 'running' : 'failed') as any,
        createdAt: '',
        updatedAt: '',
      }));
  }

  protected async sync(): Promise<void> {
    try {
      const commits = await this.mygit.pull();
      const result = this.scorecard.applyMyGit(commits);
      this.matched.set(result.matched);
      this.unmatched.set(result.unmatched);
      this.synced.set(true);
      this.error.set('');
      const text = 'ซิงก์จากไฟล์ตัวอย่างในเครื่องแล้ว ไม่ได้เขียนคะแนนกลับ';
      this.message.set(text);
      this.notice.success(text);
    } catch (error) {
      this.message.set('');
      const text = error instanceof Error ? error.message : 'ซิงก์ไม่สำเร็จ';
      this.error.set(text);
      this.notice.error(text);
    }
  }

  protected async syncFromGitLabApi(): Promise<void> {
    if (!this.api || !this.canSyncApi()) {
      return;
    }
    this.syncing.set(true);
    this.error.set('');
    try {
      const result = await this.api.syncGitLab();
      if (!result.ok && result.message) {
        this.error.set(result.message);
        this.notice.error(result.message);
        return;
      }
      await this.scorecard.reloadFromApi();
      const matchedList = result.matched ?? [];
      const unmatchedList = result.unmatched ?? [];
      const errorsList = result.errors ?? [];
      this.matched.set(
        matchedList.map((item) => ({
          sha: item.sha,
          ticketId: item.ticketId,
          mergedAt: item.mergedAt,
          reviewRounds: item.reviewRounds,
          reopenCount: item.reopenCount,
          message: item.message,
          mrLink: item.mrLink,
          reviewBefore: item.reviewBefore,
          reviewAfter: item.reviewAfter,
        })),
      );
      this.unmatched.set(unmatchedList);
      this.synced.set(true);
      if (errorsList.length > 0) {
        const text = errorsList.join(' | ');
        this.error.set(text);
        this.notice.warning(text);
      } else {
        const text = `ซิงก์จาก GitLab API สำเร็จ · จับคู่ ${result.updated ?? matchedList.length} ใบ · ไม่ตรง ${unmatchedList.length} รายการ`;
        this.message.set(text);
        this.notice.success(text);
      }
    } catch (err) {
      this.message.set('');
      const text = err instanceof Error ? err.message : 'ซิงก์ GitLab API ไม่สำเร็จ';
      this.error.set(text);
      this.notice.error(text);
    } finally {
      this.syncing.set(false);
    }
  }
}
