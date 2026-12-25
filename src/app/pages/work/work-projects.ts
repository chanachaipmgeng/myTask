import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  PROJECT_HEALTH_LABEL,
  ProjectHealth,
  workflowStatusLabel,
} from '../../../../shared/domain/project-work';
import { resolveProjectKey } from '../../../../shared/domain/work-views';
import { effectiveRole } from '../../core/admin-settings';
import { ApiClient, OpenProjectCatalogEntry } from '../../core/api-client';
import { Ticket } from '../../core/models';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { workflowStatusOf } from '../../core/workflow';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import {
  BadgeTone,
  EmptyStateComponent,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  formatDateOnly,
  workflowStatusToneMap,
} from '../../shared/ui';
import { DetailDrawerComponent } from '../../shared/ui/detail-drawer/detail-drawer';

export interface WorkProjectRow {
  id: number;
  projectKey: string;
  identifier: string;
  label: string;
  total: number;
  closed: number;
  open: number;
  overdue: number;
  closedPct: number;
  health: ProjectHealth;
  healthLabel: string;
  nextDueLabel: string;
  openAssigneeIds: string[];
  membershipCount: number;
  detailRoute: string[];
}

const HEALTH_TONES: Record<ProjectHealth, BadgeTone> = {
  moving: 'success',
  waiting: 'warning',
  overdue: 'danger',
  closed: 'teal',
};

function deriveProjectHealth(total: number, closed: number, open: number, overdue: number): ProjectHealth {
  if (overdue > 0) return 'overdue';
  if (total > 0 && closed >= total) return 'closed';
  if (open > 0) return 'moving';
  return 'waiting';
}

@Component({
  selector: 'app-work-projects',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DetailDrawerComponent,
    EmptyStateComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    SfButtonComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfMessageComponent,
    SfProgressComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './work-projects.html',
})
export class WorkProjects {
  private readonly router = inject(Router);
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);

  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly statusLabel = workflowStatusLabel;
  protected readonly formatDateOnly = formatDateOnly;

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly projects = signal<WorkProjectRow[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly page = signal(1);
  protected readonly pageSize = 12;
  protected readonly apiSummary = signal({
    totalProjects: 0,
    totalOpen: 0,
    totalOverdue: 0,
    avgClosedPct: null as number | null,
  });

  protected readonly selectedProjectKey = signal<string | null>(null);
  protected readonly query = signal('');
  /** คำค้นตอนสลับมาตาราง — ไม่ผูกกับ query สด เพื่อไม่ให้ตารางรีเซ็ตระหว่างพิมพ์ */
  private readonly tableSearchSeed = signal('');
  protected readonly sortMode = signal<'activeTicketsCount' | 'name' | 'progressPercent' | 'membershipCount'>('activeTicketsCount');
  protected readonly viewMode = signal<'cards' | 'table'>('cards');

  protected readonly sortOptions = [
    { text: 'งานเปิดมากสุด', value: 'activeTicketsCount' },
    { text: 'ชื่อโปรเจกต์ (ก-ฮ)', value: 'name' },
    { text: 'ความคืบหน้าสูงสุด', value: 'progressPercent' },
    { text: 'สมาชิกมากสุด', value: 'membershipCount' },
  ];

  protected readonly viewModeOptions: FilterChipOption[] = [
    { id: 'cards', label: 'การ์ด' },
    { id: 'table', label: 'ตาราง' },
  ];

  protected readonly healthToneMap: Record<string, BadgeTone> = {
    [PROJECT_HEALTH_LABEL.moving]: HEALTH_TONES.moving,
    [PROJECT_HEALTH_LABEL.waiting]: HEALTH_TONES.waiting,
    [PROJECT_HEALTH_LABEL.overdue]: HEALTH_TONES.overdue,
    [PROJECT_HEALTH_LABEL.closed]: HEALTH_TONES.closed,
  };

  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'label', headerText: 'โปรเจกต์', width: 220, minWidth: 160 },
    {
      field: 'healthLabel',
      headerText: 'สถานะ',
      width: 98,
      cellType: 'badge',
      toneMap: this.healthToneMap,
    },
    { field: 'open', headerText: 'เปิดอยู่', width: 85, textAlign: 'Right', type: 'number' },
    { field: 'overdue', headerText: 'เกินกำหนด', width: 90, textAlign: 'Right', type: 'number' },
    { field: 'closedPct', headerText: 'คืบหน้า', width: 110, type: 'number' },
    { field: 'nextDueLabel', headerText: 'กำหนดถัดไป', width: 115 },
    {
      field: 'actions',
      headerText: 'จัดการ',
      width: 160,
      textAlign: 'Center',
      allowFiltering: false,
      allowSorting: false,
    },
  ];

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: 'work-projects-grid-v2',
      pageSize: 15,
      paging: false,
      searchKey: this.tableSearchSeed(),
      searchFields: ['label', 'identifier', 'projectKey', 'healthLabel'],
    }),
  );

  protected readonly isMineScope = computed(
    () => effectiveRole() === 'member' || this.browse.peopleScope() === 'mine',
  );

  private readonly activeTeamId = computed(() => {
    const id = this.workspace.teamId();
    return id && id !== 'All' ? id : undefined;
  });

  protected readonly totalPages = computed(() => Math.max(1, Math.ceil(this.totalCount() / this.pageSize)));
  protected readonly summary = this.apiSummary;

  private readonly peopleById = computed(() => this.scorecard.peopleById());
  private requestSeq = 0;

  constructor() {
    effect((onCleanup) => {
      const mine = this.isMineScope();
      const teamId = mine ? undefined : this.activeTeamId();
      const q = this.query().trim() || undefined;
      const sort = this.sortMode();
      const page = this.page();
      const timer = setTimeout(() => {
        void untracked(() => this.loadProjects({ mine, teamId, q, sort, page }));
      }, q ? 200 : 0);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private async loadProjects(opts: {
    mine: boolean;
    teamId?: string;
    q?: string;
    sort: string;
    page: number;
  }): Promise<void> {
    const seq = ++this.requestSeq;
    this.loading.set(true);
    this.error.set('');
    try {
      const res = await this.api.getProjects({
        active: 'active',
        mine: opts.mine || undefined,
        teamId: opts.teamId,
        q: opts.q,
        sort: opts.sort,
        dir: opts.sort === 'name' ? 'asc' : 'desc',
        page: opts.page,
        pageSize: this.pageSize,
      });
      if (seq !== this.requestSeq) return;
      const items = (res.projects ?? res.items ?? []).map((p) => this.mapProject(p));
      this.projects.set(items);
      this.totalCount.set(res.total ?? res.count ?? items.length);
      const sum = res.summary;
      const avgClosedPct =
        items.length > 0
          ? Math.round(items.reduce((acc, row) => acc + row.closedPct, 0) / items.length)
          : null;
      this.apiSummary.set({
        totalProjects: sum?.totalProjects ?? res.total ?? items.length,
        totalOpen: sum?.totalActiveTickets ?? items.reduce((acc, r) => acc + r.open, 0),
        totalOverdue: sum?.totalOverdueTickets ?? items.reduce((acc, r) => acc + r.overdue, 0),
        avgClosedPct,
      });
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.error.set(err instanceof Error ? err.message : 'โหลดรายชื่อโปรเจกต์ไม่สำเร็จ');
      this.projects.set([]);
      this.totalCount.set(0);
    } finally {
      if (seq === this.requestSeq) {
        this.loading.set(false);
      }
    }
  }

  private mapProject(p: OpenProjectCatalogEntry): WorkProjectRow {
    const total = p.totalTickets ?? 0;
    const closed = p.closedTicketsCount ?? 0;
    const open = p.activeTicketsCount ?? 0;
    const overdue = p.overdueTicketsCount ?? 0;
    const closedPct = p.progressPercent ?? (total > 0 ? Math.round((closed / total) * 100) : 0);
    const health = deriveProjectHealth(total, closed, open, overdue);
    return {
      id: p.id,
      projectKey: String(p.id),
      identifier: p.identifier || String(p.id),
      label: p.name || p.identifier || String(p.id),
      total,
      closed,
      open,
      overdue,
      closedPct,
      health,
      healthLabel: PROJECT_HEALTH_LABEL[health],
      nextDueLabel: p.nextDueOn ? formatDateOnly(p.nextDueOn) : '—',
      openAssigneeIds: p.sampleAssigneeIds ?? [],
      membershipCount: p.membershipCount ?? 0,
      detailRoute: ['/org/projects', String(p.id)],
    };
  }

  protected onSearchInput(value: string): void {
    this.query.set(value ?? '');
    this.page.set(1);
  }

  /** ตารางแบ่งหน้าจาก API แล้ว — คำค้นของตารางต้องไปกรองทั้งรายการ ไม่ใช่แค่หน้าปัจจุบัน */
  protected onGridSearch(args: { requestType?: string; searchString?: string }): void {
    if (args.requestType !== 'searching') return;
    const next = (args.searchString ?? '').trim();
    if (next === this.query().trim()) return;
    this.query.set(next);
    this.page.set(1);
  }

  protected setSortMode(value: string): void {
    if (
      value === 'activeTicketsCount' ||
      value === 'name' ||
      value === 'progressPercent' ||
      value === 'membershipCount'
    ) {
      this.sortMode.set(value);
      this.page.set(1);
    }
  }

  protected setViewMode(value: string): void {
    if (value === 'cards' || value === 'table') {
      if (value === 'table') this.tableSearchSeed.set(this.query().trim());
      this.viewMode.set(value);
    }
  }

  protected goToPage(next: number): void {
    const clamped = Math.max(1, Math.min(this.totalPages(), next));
    if (clamped !== this.page()) {
      this.page.set(clamped);
    }
  }

  protected personNickname(id: string): string {
    return this.peopleById().get(id)?.nickname || id;
  }

  protected readonly selectedProject = computed<WorkProjectRow | null>(() => {
    const key = this.selectedProjectKey();
    return key ? this.projects().find((p) => p.projectKey === key) ?? null : null;
  });

  protected readonly previewTickets = computed<Ticket[]>(() => {
    const p = this.selectedProject();
    if (!p) return [];
    const keys = new Set([p.projectKey, p.identifier.toLowerCase(), p.label.toLowerCase()]);
    return this.scorecard
      .tickets()
      .filter((t) => {
        if (workflowStatusOf(t) === 'Done') return false;
        const tk = resolveProjectKey(t);
        return keys.has(tk) || keys.has(tk.toLowerCase());
      })
      .slice()
      .sort((a, b) =>
        (a.dueOn || a.firstDueOn || '9999-12-31').localeCompare(b.dueOn || b.firstDueOn || '9999-12-31'),
      )
      .slice(0, 10);
  });

  protected openPreview(projectKey: string): void {
    this.selectedProjectKey.set(projectKey);
  }

  protected closePreview(): void {
    this.selectedProjectKey.set(null);
  }

  protected openTicket(id: string): void {
    this.ticketDetail.open(id);
  }

  protected ticketStatus(t: Ticket): string {
    return workflowStatusOf(t);
  }

  protected openProjectTickets(projectKey: string): void {
    void this.router.navigate(['/work/list'], {
      queryParams: { project: projectKey },
      queryParamsHandling: 'merge',
    });
  }
}
