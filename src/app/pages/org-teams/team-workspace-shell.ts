import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { filter, map, startWith } from 'rxjs';
import { listTeamWorkspaceCards, resolveTeamWorkspaceAccess } from '../../../../shared/domain/workspace-scope';
import { ScorecardService } from '../../core/scorecard.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { PageHeadComponent } from '../../shared/ui/page-head/page-head';
import { SectionCardComponent } from '../../shared/ui/section-card/section-card';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';

const TEAM_WS_TABS = [
  { text: 'คน', path: 'people', icon: 'e-icons e-people' },
  { text: 'งาน', path: 'work', icon: 'e-icons e-timeline-work-week' },
  { text: 'คะแนน', path: 'tickets', icon: 'e-icons e-table' },
  { text: 'ภาพรวม', path: 'cockpit', icon: 'e-icons e-grid-view' },
] as const;

@Component({
  selector: 'app-team-workspace-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, SfButtonComponent, PageHeadComponent, SectionCardComponent, TabScrollerDirective],
  templateUrl: './team-workspace-shell.html',
  styleUrl: './team-workspace-shell.scss',
})
export class TeamWorkspaceShell {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);

  protected readonly tabs = TEAM_WS_TABS;

  private readonly teamIdParam = toSignal(
    this.route.paramMap.pipe(map((params) => (params.get('teamId') ?? '').trim())),
    { initialValue: (this.route.snapshot.paramMap.get('teamId') ?? '').trim() },
  );

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  protected readonly teamId = computed(() => this.teamIdParam());

  private readonly cards = computed(() =>
    listTeamWorkspaceCards(this.scorecard.people(), this.scorecard.teams()),
  );

  protected readonly card = computed(() => {
    const id = this.teamId();
    return this.cards().find((row) => row.id === id) ?? null;
  });

  /** `pending` จนกว่าข้อมูลทีม/สิทธิ์จะโหลดเสร็จ — ยังไม่ตัดสินว่าเปิดได้หรือไม่ */
  protected readonly access = computed(() => {
    if (!this.scorecard.apiReady()) {
      return 'pending' as const;
    }
    return resolveTeamWorkspaceAccess(
      this.teamId(),
      this.cards().map((row) => row.id),
      this.workspace.allowedTeams(),
    );
  });

  protected readonly heading = computed(() => this.card()?.name || this.teamId() || 'ทีม');

  protected readonly basePath = computed(() => `/org/teams/${this.teamId()}`);

  protected readonly activePath = computed(() => {
    const path = this.url().split('?')[0] ?? '';
    const base = this.basePath();
    const found = this.tabs.find(
      (tab) => path === `${base}/${tab.path}` || path.startsWith(`${base}/${tab.path}/`),
    );
    return found?.path ?? 'people';
  });

  protected readonly openTicketCount = computed(() => {
    const tickets = this.workspace.applyToTickets(this.scorecard.tickets());
    return tickets.filter((ticket) => !ticket.closed).length;
  });

  constructor() {
    // ล็อกตัวกรองทีมเฉพาะทีมที่เปิดได้จริง — ทีมนอกสิทธิ์จะถูกตัวกรองล้างทิ้งทุกครั้ง (วนไม่จบ)
    effect(() => {
      const id = this.teamId();
      if (this.access() !== 'ok') {
        return;
      }
      this.workspace.enterTeamWorkspace(id);
    });
    inject(DestroyRef).onDestroy(() => this.workspace.leaveTeamWorkspace());
  }

  protected tabRouterLink(tab: (typeof TEAM_WS_TABS)[number]): string | string[] {
    return [this.basePath(), tab.path];
  }

  protected backToHub(): void {
    void this.workspace.exitTeamWorkspace(['/org/teams']);
  }

  protected clearTeam(): void {
    void this.workspace.exitTeamWorkspace(['/org/teams'], { clearTeam: true });
  }
}
