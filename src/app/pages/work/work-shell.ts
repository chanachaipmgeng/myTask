import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import { filter, map, startWith } from 'rxjs';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { currentSession } from '../../core/session';
import { IntegrationStatusService } from '../../core/integration-status.service';
import { TicketOpCreateDialogComponent } from '../../shared/ui/ticket-op-create-dialog/ticket-op-create-dialog';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import { WorkHubFilter, WorkHubScope } from './work-hub-filter';

const TEAM_TABS = [
  { text: 'งานตามกำหนดส่ง', path: 'summary', icon: 'e-icons e-timeline-today' },
  { text: 'บอร์ด Kanban', path: 'board', icon: 'e-icons e-columns' },
  { text: 'รายการใบงาน', path: 'list', icon: 'e-icons e-table' },
  { text: 'ไทม์ไลน์ Gantt', path: 'timeline', icon: 'e-icons e-timeline-work-week' },
  // The assign queue is the「ยังไม่มีผู้รับ」chip on this page (/work/queue redirects there).
  { text: 'งานรอเริ่ม', path: 'backlog', icon: 'e-icons e-folder' },
  { text: 'โปรเจกต์ที่ดูแล', path: 'projects', icon: 'e-icons e-folder' },
  { text: 'งานค้าง & SLA', path: 'handoff', icon: 'e-icons e-clock' },
] as const;

const MINE_TABS = [
  { text: 'งานตามกำหนดส่ง', path: 'summary', icon: 'e-icons e-timeline-today' },
  { text: 'บอร์ด Kanban', path: 'board', icon: 'e-icons e-columns' },
  { text: 'รายการใบงาน', path: 'list', icon: 'e-icons e-table' },
  { text: 'ไทม์ไลน์ Gantt', path: 'timeline', icon: 'e-icons e-timeline-work-week' },
  { text: 'งานรอเริ่ม', path: 'backlog', icon: 'e-icons e-folder' },
  { text: 'โปรเจกต์ของฉัน', path: 'projects', icon: 'e-icons e-folder' },
] as const;

@Component({
  selector: 'app-work-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    RouterLink,
    TabScrollerDirective,
    SfButtonComponent,
    TicketOpCreateDialogComponent,
  ],
  providers: [WorkHubFilter, TicketBrowseState],
  templateUrl: './work-shell.html',
  styleUrl: './work-shell.scss',
})
export class WorkShell {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly filter = inject(WorkHubFilter);
  private readonly browse = inject(TicketBrowseState);
  private readonly createDialog = viewChild<TicketOpCreateDialogComponent>('opCreate');
  /** Executives are read-only; everyone else may open the myProject create form. */
  protected readonly canCreateTicket = computed(() => effectiveRole() !== 'executive');
  private readonly integrationStatus = inject(IntegrationStatusService);
  /** Why creating cannot work right now (empty when it can) — shown on the button before the dialog opens. */
  protected readonly createTicketNote = this.integrationStatus.opCreateReason;

  protected openCreateTicket(): void {
    this.createDialog()?.open();
  }

  constructor() {
    if (this.canCreateTicket()) {
      void this.integrationStatus.refresh();
    }
    const initialMine =
      this.route.snapshot.data['scope'] === 'mine' ||
      effectiveRole() === 'member' ||
      this.route.snapshot.queryParamMap.get('people') === 'mine';
    const initialScope: WorkHubScope = initialMine ? 'mine' : 'team';
    this.filter.scope.set(initialScope);
    this.browse.peopleScope.set(initialMine ? 'mine' : 'team');
    inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
    const focusRaw =
      this.route.snapshot.queryParamMap.get('focus') ||
      this.route.snapshot.queryParamMap.get('person') ||
      '';
    if (!initialMine && focusRaw.trim()) {
      const ids = focusRaw
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
      if (ids.length) {
        this.browse.setPeopleScope('people');
        this.browse.setPersonIds(ids);
      }
    }
    if (this.route.snapshot.queryParamMap.has('focus')) {
      void this.router.navigate([], {
        queryParams: { focus: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
        relativeTo: this.route,
      });
    }
    this.filter.restoreFromStorage(initialScope);
    const initialWorkspace = this.workspace.scope();
    if (initialWorkspace.teamId) {
      this.filter.teamId.set(initialWorkspace.teamId);
    }
    this.filter.opProject.set(initialWorkspace.opProject ?? '');
    this.filter.opType.set(initialWorkspace.opType ?? '');
    this.filter.priority.set(initialWorkspace.priority ?? '');
    this.filter.track.set(initialWorkspace.track ?? 'All');
    this.filter.statusScope.set(initialWorkspace.statusScope ?? 'all');

    effect(() => {
      const role = effectiveRole();
      const routeMine = this.route.snapshot.data['scope'] === 'mine';
      const nextScope: WorkHubScope = routeMine || role === 'member' ? 'mine' : 'team';
      if (this.filter.scope() !== nextScope) {
        this.filter.scope.set(nextScope);
      }
      const selfId = currentSession()?.person.id ?? currentViewer().id;
      if (nextScope === 'mine' && this.browse.peopleScope() !== 'mine') {
        this.browse.setPeopleScope('mine');
      }
      const targetAssignees = nextScope === 'mine' ? (selfId ? [selfId] : []) : [];
      if (!sameIds(this.filter.assigneeIds(), targetAssignees)) {
        this.filter.assigneeIds.set([...targetAssignees]);
      }
      const scoped = this.workspace.scope();
      const nextTeam = nextScope === 'mine' ? '' : (scoped.teamId ?? '');
      if (this.filter.teamId() !== nextTeam) {
        this.filter.teamId.set(nextTeam);
      }
      const nextGroup = nextScope === 'mine' ? null : (scoped.groupPersonIds ?? null);
      const curGroup = this.filter.groupPersonIds();
      if ((curGroup === null) !== (nextGroup === null) || !sameIds(curGroup ?? [], nextGroup ?? [])) {
        this.filter.groupPersonIds.set(nextGroup ? [...nextGroup] : null);
      }
      // Same team allowlist as ภาพรวมทุกสายงาน / ทีม, so the open counts agree across pages.
      const allowed = nextScope === 'mine' ? null : this.workspace.allowedTeams();
      if (!sameIds(this.filter.allowedTeams() ?? [], allowed ?? []) || (this.filter.allowedTeams() === null) !== (allowed === null)) {
        this.filter.allowedTeams.set(allowed ? [...allowed] : null);
      }
      const opProject = scoped.opProject ?? '';
      const opProjectKeys = scoped.opProjectKeys ?? null;
      const opType = scoped.opType ?? '';
      const priority = scoped.priority ?? '';
      const track = nextScope === 'mine' ? 'All' : (scoped.track ?? 'All');
      const statusScope = scoped.statusScope ?? 'all';
      if (this.filter.opProject() !== opProject) this.filter.opProject.set(opProject);
      if (!sameIds(this.filter.opProjectKeys() ?? [], opProjectKeys ?? []) || (this.filter.opProjectKeys() === null) !== (opProjectKeys === null)) {
        this.filter.opProjectKeys.set(opProjectKeys ? [...opProjectKeys] : null);
      }
      if (this.filter.opType() !== opType) this.filter.opType.set(opType);
      if (this.filter.priority() !== priority) this.filter.priority.set(priority);
      if (this.filter.track() !== track) this.filter.track.set(track);
      if (this.filter.statusScope() !== statusScope) this.filter.statusScope.set(statusScope);

      const path = this.url().split('?')[0] ?? '';
      if (nextScope === 'mine' && (path.endsWith('/handoff') || path.endsWith('/queue'))) {
        const board = path.endsWith('/queue') ? path.replace(/\/queue$/, '/board') : '/work/board';
        void this.router.navigate([board], { queryParamsHandling: 'preserve', replaceUrl: true });
      }
    });
    effect(() => {
      // touch signals so persistence stays in sync
      this.filter.track();
      this.filter.query();
      this.filter.teamId();
      this.filter.opProject();
      this.filter.opType();
      this.filter.dueBucket();
      this.filter.weekOffset();
      this.filter.persist();
    });
  }

  protected readonly isMine = computed(() => this.filter.scope() === 'mine');
  protected readonly basePath = computed(() => {
    const orgMatch = this.url().match(/\/org\/teams\/([^/?#]+)\/work/);
    if (orgMatch?.[1]) {
      return `/org/teams/${orgMatch[1]}/work`;
    }
    return '/work';
  });
  protected readonly tabs = computed(() => (this.isMine() ? MINE_TABS : TEAM_TABS));
  protected readonly heading = computed(() =>
    this.isMine() ? 'งานของฉัน' : 'งานทีม',
  );
  /** e.g.「งานทีม · งานตามกำหนดส่ง」: the hub plus the open tab (or just the hub on pages outside the tabs). */
  protected readonly pageTitle = computed(() => {
    const tab = this.tabs().find((t) => t.path === this.activePath());
    return tab ? `${this.heading()} · ${tab.text}` : this.heading();
  });
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  protected tabLink(path: string): string[] {
    return [this.basePath(), path];
  }

  /** `assign` belongs to the backlog page only: every tab click clears it. */
  protected tabQueryParams(_path: string): Record<string, string | null> {
    return { assign: null };
  }

  protected readonly activePath = computed(() => {
    const path = this.url().split('?')[0] ?? '';
    const base = this.basePath();
    const found = this.tabs().find(
      (tab) => path.endsWith(`${base}/${tab.path}`) || path.includes(`${base}/${tab.path}`),
    );
    // Pages outside the tab set (e.g. team-time) highlight no tab; only the bare hub falls back to summary.
    if (found) return found.path;
    return path.replace(/\/+$/, '').endsWith(base) ? 'summary' : '';
  });
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
