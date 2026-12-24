import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  PROJECT_HEALTH_LABEL,
  ProjectHealth,
  ProjectRollup,
  buildProjectRollups,
  workflowStatusLabel,
} from '../../../../shared/domain/project-work';
import { resolveProjectKey } from '../../../../shared/domain/work-views';
import { currentViewer, openprojectProjectCatalog } from '../../core/admin-settings';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { Ticket } from '../../core/models';
import { projectDetailCommands } from '../../core/project-link';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { viewerTeamId } from '../../core/ticket-browse';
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
import { SfProgressComponent } from '../../shared/sf/sf-progress/sf-progress';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import {
  BadgeTone,
  ClosedDataNoticeComponent,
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
import { workHubPeopleTickets } from './work-browse';
import { WorkHubFilter } from './work-hub-filter';

export interface WorkProjectRow extends ProjectRollup {
  id: number | null;
  identifier: string;
  healthLabel: string;
  nextDueLabel: string;
  detailRoute: string[] | null;
}

const HEALTH_TONES: Record<ProjectHealth, BadgeTone> = {
  moving: 'success',
  waiting: 'warning',
  overdue: 'danger',
  closed: 'teal',
};

@Component({
  selector: 'app-work-projects',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ClosedDataNoticeComponent,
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
    SfProgressComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './work-projects.html',
})
export class WorkProjects {
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly hub = inject(WorkHubFilter);
  private readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly statusLabel = workflowStatusLabel;
  protected readonly formatDateOnly = formatDateOnly;

  protected readonly selectedProjectKey = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly sortMode = signal<'open' | 'overdue' | 'name' | 'progress'>('open');
  protected readonly viewMode = signal<'cards' | 'table'>('cards');

  protected readonly sortOptions = [
    { text: 'งานเปิดมากสุด', value: 'open' },
    { text: 'เกินกำหนดมากสุด', value: 'overdue' },
    { text: 'ชื่อโปรเจกต์ (ก-ฮ)', value: 'name' },
    { text: 'ความคืบหน้าสูงสุด', value: 'progress' },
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

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'work-projects-grid-v1',
    pageSize: 15,
    search: false,
  });

  private readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  private readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly hubOptions = computed(() => this.hub.filterOptions(this.scorecard.people()));

  private readonly scopedTickets = computed(() =>
    workHubPeopleTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  private readonly peopleById = computed(() => this.scorecard.peopleById());

  protected readonly projects = computed<WorkProjectRow[]>(() => {
    const catalog = openprojectProjectCatalog();
    const byKey = new Map<string, (typeof catalog)[number]>();
    for (const p of catalog) {
      byKey.set(String(p.id), p);
      if (p.identifier) byKey.set(p.identifier.toLowerCase(), p);
      if (p.name) byKey.set(p.name.toLowerCase(), p);
    }

    const rollups = buildProjectRollups(this.scopedTickets());
    const rows: WorkProjectRow[] = [];
    for (const r of rollups) {
      if (!r.projectKey || r.projectKey === 'ไม่มีโปรเจกต์' || r.projectKey === '—') continue;
      const meta =
        byKey.get(r.projectKey) ??
        byKey.get(r.projectKey.toLowerCase()) ??
        byKey.get(r.label.toLowerCase());
      if (meta && !meta.active) continue;
      rows.push({
        ...r,
        id: meta?.id ?? null,
        identifier: meta?.identifier || r.projectKey,
        label: meta?.name || r.label,
        healthLabel: PROJECT_HEALTH_LABEL[r.health],
        nextDueLabel: r.nextDueOn ? formatDateOnly(r.nextDueOn) : '—',
        detailRoute: projectDetailCommands(r.projectKey),
      });
    }
    return rows;
  });

  protected readonly filteredProjects = computed<WorkProjectRow[]>(() => {
    const q = this.query().trim().toLowerCase();
    const mode = this.sortMode();
    let list = this.projects();
    if (q) {
      list = list.filter(
        (p) =>
          p.label.toLowerCase().includes(q) ||
          p.identifier.toLowerCase().includes(q) ||
          p.projectKey.toLowerCase().includes(q),
      );
    }
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (mode === 'overdue') return b.overdue - a.overdue || b.open - a.open || a.label.localeCompare(b.label, 'th');
      if (mode === 'name') return a.label.localeCompare(b.label, 'th');
      if (mode === 'progress') return b.closedPct - a.closedPct || b.total - a.total;
      return b.open - a.open || b.overdue - a.overdue || a.label.localeCompare(b.label, 'th');
    });
    return sorted;
  });

  protected readonly summary = computed(() => {
    const rows = this.filteredProjects();
    const totalProjects = rows.length;
    const totalOpen = rows.reduce((sum, r) => sum + r.open, 0);
    const totalOverdue = rows.reduce((sum, r) => sum + r.overdue, 0);
    const totalTickets = rows.reduce((sum, r) => sum + r.total, 0);
    const totalClosed = rows.reduce((sum, r) => sum + r.closed, 0);
    const avgClosedPct = totalTickets > 0 ? Math.round((totalClosed / totalTickets) * 100) : null;
    return { totalProjects, totalOpen, totalOverdue, avgClosedPct };
  });

  protected setSortMode(value: string): void {
    if (value === 'open' || value === 'overdue' || value === 'name' || value === 'progress') {
      this.sortMode.set(value);
    }
  }

  protected setViewMode(value: string): void {
    if (value === 'cards' || value === 'table') {
      this.viewMode.set(value);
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
    const key = this.selectedProjectKey();
    if (!key) return [];
    return this.scopedTickets()
      .filter((t) => resolveProjectKey(t) === key && workflowStatusOf(t) !== 'Done')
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
