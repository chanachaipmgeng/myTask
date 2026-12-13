import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, NgZone, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { SfButtonComponent } from './shared/sf/sf-button/sf-button';
import { AppBarModule, SidebarComponent, SidebarModule } from '@syncfusion/ej2-angular-navigations';
import { ToastComponent, ToastModule } from '@syncfusion/ej2-angular-notifications';
import { filter, map, startWith } from 'rxjs';
import {
  actualRole,
  currentViewer,
  effectiveRole,
  openprojectProjectCatalog,
  setWorkspaceMode,
  teamStagingMode,
  toggleViewAsMember,
  trackWeights,
  viewAsRole,
  weeklyQuotas,
} from './core/admin-settings';
import { personDashboard } from './core/person-dashboard';
import { AccessRole } from './core/models';
import { ApiClient, registerUnauthorizedHandler } from './core/api-client';
import { ShellNotice, shellNoticeCssClass, shellNoticeTitle } from './core/shell-notice';
import { ScorecardService } from './core/scorecard.service';
import { currentSession, setSessionUser } from './core/session';
import { ThemeService } from './core/theme.service';
import { WorkspaceFilter } from './core/workspace-filter';
import { FilterChipsComponent } from './shared/ui/filter-chips/filter-chips';
import { TabScrollerDirective } from './shared/motion/tab-scroller.directive';
import {
  isFailedAvatarKey,
  PersonAvatarComponent,
  recordFailedAvatar,
} from './shared/ui/person-avatar/person-avatar';
import { SectionCardComponent } from './shared/ui/section-card/section-card';
import { AiAssistantComponent } from './shared/ui/ai-assistant/ai-assistant';
import { TicketDetailDialogComponent } from './shared/ui/ticket-detail-dialog/ticket-detail-dialog';
import { ChartDrillDialogComponent } from './shared/ui/chart-drill-dialog/chart-drill-dialog';
import { SfDatePickerComponent } from './shared/sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from './shared/sf/sf-dropdown/sf-dropdown';
import { pageFilterProfile, profileHas, type OrgFilterKey } from './core/page-filter-profile';
import { SfTextBoxComponent } from './shared/sf/sf-textbox/sf-textbox';
import { SfTooltipComponent } from './shared/sf/sf-tooltip/sf-tooltip';
import { FeedbackComposeComponent } from './shared/ui/feedback-compose/feedback-compose';
import { BellPanelComponent } from './shared/ui/bell-panel/bell-panel';
import { BellService } from './core/bell';
import { AiAssistantService } from './core/ai-assistant.service';
import { canOpenPersonWorkspace } from './core/person-nav';
import { TicketDetailService } from './core/ticket-detail.service';
import { ChartDrillService } from './core/chart-drill.service';
import { ViewportService } from './core/viewport.service';
import {
  ADMIN_SIDEBAR_SECTION,
  ContextualTab,
  MANAGER_SIDEBAR_SECTION,
  NavLeaf,
  SHARED_WORKSPACE_SECTION,
  SidebarNavItem,
  SidebarSection,
  SidebarSubItem,
  buildContextualTabs,
  buildSidebarSections,
  isManagerOrAdminOnlyPath,
  isNavChildActive,
  leavesFor,
  matchNavId,
  memberFallbackPathFor,
  screenTitle,
} from './core/navigation';
import { resolvePersonTeamId } from '../../shared/domain/work-views';

/** Workspace-wide filters (WorkspaceFilter) that follow the user from page to page. */
const GLOBAL_NAV_QUERY_KEYS = ['teamId', 'project', 'type', 'person', 'statusScope', 'track', 'cycle', 'from', 'to', 'year'] as const;

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    RouterLink,
    TabScrollerDirective,
    SidebarModule,
    AppBarModule,
    ToastModule,
    SfButtonComponent,
    FilterChipsComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    AiAssistantComponent,
    TicketDetailDialogComponent,
    ChartDrillDialogComponent,
    SfDatePickerComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
    SfTooltipComponent,
    FeedbackComposeComponent,
    BellPanelComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements AfterViewInit {
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly notice = inject(ShellNotice);
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  protected readonly ticketDetail = inject(TicketDetailService);
  protected readonly chartDrill = inject(ChartDrillService);
  protected readonly aiAssistant = inject(AiAssistantService);
  protected readonly theme = inject(ThemeService);
  protected readonly workspaceFilter = inject(WorkspaceFilter);
  private readonly viewport = inject(ViewportService);
  protected readonly bell = inject(BellService);
  protected readonly teamStaging = teamStagingMode;
  protected readonly filterFields = { text: 'text', value: 'value' };

  @ViewChild('toast') private toast?: ToastComponent;
  @ViewChild('navSidebar') private navSidebar?: SidebarComponent;
  @ViewChild(FeedbackComposeComponent) private feedbackCompose?: FeedbackComposeComponent;
  @ViewChild('globalSearchInput') private globalSearchInput?: ElementRef<HTMLInputElement>;
  private saasNav?: ElementRef<HTMLElement>;
  @ViewChild('saasNav') set saasNavRef(ref: ElementRef<HTMLElement> | undefined) {
    this.saasNav = ref;
    this.navResizeObserver?.disconnect();
    this.navResizeObserver = undefined;
    if (ref && typeof ResizeObserver !== 'undefined') {
      this.navResizeObserver = new ResizeObserver(() => this.scheduleSyncActivePill());
      this.navResizeObserver.observe(ref.nativeElement);
      this.scheduleSyncActivePill();
    }
  }

  protected readonly activePill = signal({ top: 0, height: 36, visible: false });
  protected readonly scrollProgress = signal(0);
  protected readonly showScrollTop = signal(false);
  protected readonly routeAnimParity = signal(false);
  private navResizeObserver?: ResizeObserver;

  protected readonly globalSearch = signal('');
  protected readonly searchOpen = signal(false);
  protected readonly mobileSearchOpen = signal(false);
  protected readonly liveSearching = signal(false);
  protected readonly liveResults = signal<
    { id: string; title: string; status: string; from: 'local' | 'live' }[]
  >([]);

  protected readonly instantResults = computed(() => {
    const q = this.globalSearch().trim().toLowerCase();
    if (!q || q.length < 1) {
      return {
        tickets: [] as { id: string; title: string }[],
        people: [] as { id: string; name: string }[],
        projects: [] as { id: string | number; name: string; identifier: string }[],
        menus: [] as NavLeaf[],
      };
    }
    const allowed = this.scorecard.effectiveAllowedTeams();
    const allowedSet = allowed ? new Set(allowed) : null;

    const people = this.scorecard
      .roster()
      .filter((p) => {
        if (allowedSet && !allowedSet.has(resolvePersonTeamId(p))) return false;
        return (
          p.id.toLowerCase().includes(q) ||
          p.nickname.toLowerCase().includes(q) ||
          p.fullName.toLowerCase().includes(q)
        );
      })
      .slice(0, 6)
      .map((p) => ({ id: p.id, name: `${p.nickname} · ${p.fullName}` }));

    const allowedPeopleIds = allowedSet
      ? new Set(
          this.scorecard
            .roster()
            .filter((p) => allowedSet.has(resolvePersonTeamId(p)))
            .map((p) => p.id),
        )
      : null;

    const tickets = this.scorecard
      .tickets()
      .filter((t) => {
        if (allowedPeopleIds && t.assigneeId && !allowedPeopleIds.has(t.assigneeId)) return false;
        return (
          t.id.toLowerCase().includes(q) ||
          (t.title ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 8)
      .map((t) => ({ id: t.id, title: t.title ?? t.id }));

    const projects = openprojectProjectCatalog()
      .filter((p) => {
        if (!p.active) return false;
        if (allowedSet && p.assignedTeamIds && p.assignedTeamIds.length > 0) {
          if (!p.assignedTeamIds.some((tid) => allowedSet.has(tid))) return false;
        }
        return (
          String(p.id).includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.identifier.toLowerCase().includes(q)
        );
      })
      .slice(0, 5)
      .map((p) => ({ id: p.id || p.identifier, name: p.name, identifier: p.identifier }));

    const menus = leavesFor(this.role())
      .filter((l) => l.text.toLowerCase().includes(q))
      .slice(0, 6);
    return { tickets, people, projects, menus };
  });

  protected onGlobalSearch(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.globalSearch.set(target?.value ?? '');
    this.searchOpen.set(true);
    this.liveResults.set([]);
  }
  protected clearGlobalSearch(event?: Event): void {
    event?.stopPropagation();
    this.globalSearch.set('');
    this.liveResults.set([]);
    this.searchOpen.set(false);
  }

  protected onWorkspaceTeam(value: string): void {
    this.workspaceFilter.setTeam(value ?? '');
  }

  protected onWorkspaceProject(value: string): void {
    this.workspaceFilter.setProject(value ?? '');
  }

  protected onWorkspaceType(value: string): void {
    this.workspaceFilter.setType(value ?? '');
  }

  protected onWorkspaceTrack(value: string): void {
    this.workspaceFilter.setTrack(value);
  }

  protected onWorkspaceCycle(value: string): void {
    this.workspaceFilter.setCycle(value ?? '');
  }

  protected onWorkspaceYear(value: string): void {
    this.workspaceFilter.setYear(value ?? '');
  }

  protected onWorkspaceFrom(iso: string): void {
    this.workspaceFilter.setFromDate(iso ?? '');
  }

  protected onWorkspaceTo(iso: string): void {
    this.workspaceFilter.setToDate(iso ?? '');
  }

  protected applySystemCycle(): void {
    this.workspaceFilter.applySystemCycle();
  }

  protected readonly filterPopoverOpen = signal(false);
  protected toggleFilterPopover(event?: Event): void {
    event?.stopPropagation();
    this.filterPopoverOpen.update((open) => !open);
  }
  protected closeFilterPopover(): void {
    this.filterPopoverOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  protected onFilterEscape(): void {
    if (this.filterPopoverOpen()) this.filterPopoverOpen.set(false);
  }

  protected readonly filterProfile = computed(() => pageFilterProfile(this.url()));

  protected orgOn(key: OrgFilterKey): boolean {
    return profileHas(this.filterProfile(), key);
  }

  protected readonly showGlobalFilterBar = computed(() => !this.filterProfile().hideBar);

  protected readonly statusScopeOptions: { text: string; value: string }[] = [
    { text: 'งานเปิดอยู่ (ยังไม่ปิด)', value: 'unclosed' },
    { text: 'งานที่ปิดแล้ว', value: 'closed' },
    { text: 'ทุกสถานะ', value: 'all' },
  ];

  protected onWorkspaceStatusScope(value: string): void {
    if (value === 'unclosed' || value === 'closed' || value === 'all') {
      this.workspaceFilter.setStatusScope(value);
    }
  }

  protected readonly extraFilterCount = computed(() => {
    const on = (key: OrgFilterKey) => profileHas(this.filterProfile(), key);
    let count = 0;
    if (on('status') && this.workspaceFilter.statusScope() !== 'unclosed') count++;
    if (on('cycle') && this.workspaceFilter.cycleId()) count++;
    if (on('year') && this.workspaceFilter.yearCe() != null) count++;
    if (on('dates') && (this.workspaceFilter.fromDate() || this.workspaceFilter.toDate())) count++;
    if (on('project') && this.workspaceFilter.opProject()) count++;
    if (on('type') && this.workspaceFilter.opType()) count++;
    if (on('track') && this.role() !== 'member' && this.workspaceFilter.track() && this.workspaceFilter.track() !== 'All') count++;
    return count;
  });

  protected clearWorkspaceFilter(): void {
    this.workspaceFilter.clear();
  }

  protected focusGlobalSearch(): void {
    this.searchOpen.set(true);
    if (typeof window !== 'undefined' && window.innerWidth <= 720) {
      this.mobileSearchOpen.set(true);
    }
    queueMicrotask(() => this.globalSearchInput?.nativeElement.focus());
  }
  protected toggleMobileSearch(): void {
    const next = !this.mobileSearchOpen();
    this.mobileSearchOpen.set(next);
    this.searchOpen.set(next);
    if (next) {
      queueMicrotask(() => this.globalSearchInput?.nativeElement.focus());
    }
  }
  protected closeSearchPanel(): void {
    this.searchOpen.set(false);
    this.mobileSearchOpen.set(false);
  }
  protected openTicketFromSearch(id: string): void {
    this.ticketDetail.open(id);
    this.globalSearch.set('');
    this.liveResults.set([]);
    this.searchOpen.set(false);
    this.mobileSearchOpen.set(false);
  }

  protected openTicketFromAlert(id: string): void {
    if (!id) return;
    this.ticketDetail.open(id);
    this.closeAlerts();
  }
  protected goPersonFromSearch(id: string): void {
    this.globalSearch.set('');
    this.searchOpen.set(false);
    this.mobileSearchOpen.set(false);
    if (!canOpenPersonWorkspace(id)) {
      this.notice.warning('ดูโปรไฟล์ของผู้อื่นได้เฉพาะหัวหน้าหรือผู้ดูแลระบบ');
      return;
    }
    void this.workspaceFilter.navigateWithFilter(['/workspace/people', id]);
  }
  protected goMenuFromSearch(route: string): void {
    void this.router.navigateByUrl(route);
    this.globalSearch.set('');
    this.searchOpen.set(false);
    this.mobileSearchOpen.set(false);
  }
  protected async searchLiveMyProject(): Promise<void> {
    const q = this.globalSearch().trim();
    if (!q) return;
    this.liveSearching.set(true);
    try {
      if (this.scorecard.usingApi()) {
        const res = await this.api.liveSearchWorkItems(q);
        const merged = [
          ...res.local.map((item) => ({
            id: item.id,
            title: item.title,
            status: item.status,
            from: 'local' as const,
          })),
          ...res.live.map((item) => ({
            id: item.id,
            title: item.title,
            status: item.status,
            from: 'live' as const,
          })),
        ];
        this.liveResults.set(merged.slice(0, 20));
      } else {
        this.liveResults.set(
          this.instantResults().tickets.map((t) => ({
            id: t.id,
            title: t.title,
            status: '',
            from: 'local' as const,
          })),
        );
      }
      this.searchOpen.set(true);
    } catch (err) {
      this.notice.warning(err instanceof Error ? err.message : String(err), 'ค้นหาสดไม่สำเร็จ');
    } finally {
      this.liveSearching.set(false);
    }
  }
  protected goProjectFromSearch(id: string | number): void {
    this.router.navigate(['/org/projects', id]);
    this.searchOpen.set(false);
    this.mobileSearchOpen.set(false);
    this.globalSearch.set('');
  }

  protected onGlobalSearchSubmit(): void {
    const q = this.globalSearch().trim().toLowerCase();
    if (!q) return;

    const instant = this.instantResults();
    if (instant.tickets.length === 1) {
      this.openTicketFromSearch(instant.tickets[0]!.id);
      return;
    }
    if (instant.projects.length === 1 && instant.tickets.length === 0) {
      this.goProjectFromSearch(instant.projects[0]!.id);
      return;
    }
    if (instant.people.length === 1 && instant.tickets.length === 0 && instant.projects.length === 0) {
      this.goPersonFromSearch(instant.people[0]!.id);
      return;
    }
    if (
      instant.menus.length === 1 &&
      instant.tickets.length === 0 &&
      instant.people.length === 0 &&
      instant.projects.length === 0
    ) {
      this.goMenuFromSearch(instant.menus[0]!.route);
      return;
    }

    if (instant.projects[0] && instant.tickets.length === 0) {
      this.goProjectFromSearch(instant.projects[0].id);
      return;
    }

    // Prefer opening first ticket match in 360° dialog
    if (instant.tickets[0]) {
      this.openTicketFromSearch(instant.tickets[0].id);
      return;
    }

    void this.searchLiveMyProject();
  }

  private keepNavOpen = false;
  protected readonly narrow = signal(false);
  protected readonly navOpen = signal(true);
  protected readonly collapsed = signal(false);
  protected readonly alertsOpen = signal(false);
  protected readonly alertDrawerWidth = computed(() =>
    this.viewport.isMobile()
      ? typeof window !== 'undefined'
        ? `${Math.max(280, window.innerWidth)}px`
        : '100vw'
      : '560px',
  );
  protected readonly alertsBadge = computed(() => {
    const n = this.bell.unreadTotal();
    return n > 99 ? '99+' : String(n);
  });
  protected readonly alertsTitle = computed(() => {
    const n = this.bell.unreadTotal();
    return n > 0 ? `แจ้งเตือนที่ยังไม่อ่าน ${n} รายการ` : 'แจ้งเตือน — อ่านครบแล้ว';
  });
  protected readonly usingApi = this.scorecard.usingApi;
  protected readonly bootstrapState = this.scorecard.bootstrapState;
  protected readonly bootstrapError = this.scorecard.bootstrapError;
  protected readonly hasActiveSession = computed(
    () => Boolean(currentSession()),
  );
  protected readonly role = effectiveRole;
  protected readonly trueRole = actualRole;
  protected readonly previewingMember = computed(() => viewAsRole() === 'member');
  protected readonly activeUserLabel = computed(() => {
    const sess = currentSession();
    if (sess) {
      return `${sess.person.nickname} (${this.role()})`;
    }
    const viewer = currentViewer();
    return `${viewer.nickname} (${this.role()})`;
  });
  protected readonly activePersonId = computed(() => {
    const sess = currentSession();
    return sess?.person.id ?? currentViewer().id;
  });
  protected readonly currentPerson = computed(() => {
    const sess = currentSession();
    if (sess) {
      return sess.person;
    }
    const id = currentViewer().id;
    return this.scorecard.roster().find((p) => p.id === id) ?? null;
  });
  protected readonly userAvatarInitials = computed(() => {
    const person = this.currentPerson();
    const name = person?.nickname || person?.fullName || currentViewer().nickname || 'MD';
    return name.slice(0, 2);
  });
  protected readonly userFullName = computed(() => {
    const person = this.currentPerson();
    return person?.fullName || person?.nickname || currentViewer().nickname;
  });
  protected readonly userAvatarProxyUrl = computed(() => {
    const p = this.currentPerson();
    if (!p || !this.scorecard.usingApi()) return null;
    const raw = (p.avatarUrl ?? '').trim();
    const m = /\/(?:api\/v3\/)?users\/(\d+)\/avatar/i.exec(raw);
    const opId = p.openprojectUserId ?? (m ? Number(m[1]) : null);
    if (!opId) return null;
    if (isFailedAvatarKey(p.id) || isFailedAvatarKey(String(opId)) || isFailedAvatarKey(`op:${opId}`)) {
      return null;
    }
    return `/api/integrations/openproject/users/${opId}/avatar`;
  });
  protected readonly avatarFailed = signal(false);
  protected readonly userAvatarUrl = computed(() => {
    if (this.avatarFailed()) return null;
    const proxy = this.userAvatarProxyUrl();
    if (proxy) return proxy;
    const raw = (this.currentPerson()?.avatarUrl ?? '').trim();
    if (!raw || /(?:\/(?:api\/v3\/)?users\/\d+\/avatar|gravatar\.com\/avatar\/)/i.test(raw)) return null;
    return raw;
  });
  protected readonly avatarError = computed(() => this.avatarFailed() || !this.userAvatarUrl());
  private readonly resetUserAvatarOnChange = effect(() => {
    this.currentPerson()?.id;
    this.avatarFailed.set(false);
  });
  protected onAvatarError(): void {
    const p = this.currentPerson();
    if (p) {
      const keys: string[] = [p.id];
      if (p.openprojectUserId != null) {
        keys.push(String(p.openprojectUserId), `op:${p.openprojectUserId}`);
      }
      recordFailedAvatar(keys);
    }
    this.avatarFailed.set(true);
  }
  protected readonly userTrackLevel = computed(() => {
    const person = this.currentPerson();
    if (!person) return '';
    const track =
      person.track === 'RD' || person.track === 'RND'
        ? 'R&D'
        : person.track === 'Implement' || person.track === 'IMP'
          ? 'IMP'
          : person.track;
    const roleOrLevel = person.jobTitle || `${track} · ${person.level ?? ''}`;
    return roleOrLevel;
  });
  protected readonly toastPosition = { X: 'Right', Y: 'Bottom' };
  protected readonly sidebarSections = computed<SidebarSection[]>(() =>
    buildSidebarSections(this.role()),
  );

  // Hover Flyout Submenu state (works in both expanded 244px and collapsed 64px modes)
  protected readonly flyoutItem = signal<SidebarNavItem | null>(null);
  protected readonly flyoutPos = signal<{ top: number; left: number }>({ top: 72, left: 252 });
  private flyoutCloseTimer: ReturnType<typeof setTimeout> | null = null;

  protected onNavItemEnter(item: SidebarNavItem, event: MouseEvent): void {
    if (this.narrow() || !item.children?.length) {
      this.closeFlyout();
      return;
    }
    if (this.flyoutCloseTimer) {
      clearTimeout(this.flyoutCloseTimer);
      this.flyoutCloseTimer = null;
    }
    const target = event.currentTarget as HTMLElement | null;
    if (target) {
      const rect = target.getBoundingClientRect();
      const sidebarWidth = this.collapsed() ? 64 : 244;
      const estimatedHeight = 56 + item.children.length * 38;
      const maxTop = Math.max(62, window.innerHeight - estimatedHeight - 16);
      const top = Math.min(Math.max(62, rect.top - 8), maxTop);
      this.flyoutPos.set({ top, left: sidebarWidth + 10 });
    }
    this.flyoutItem.set(item);
  }

  protected onNavItemLeave(): void {
    this.scheduleCloseFlyout();
  }

  protected onFlyoutEnter(): void {
    if (this.flyoutCloseTimer) {
      clearTimeout(this.flyoutCloseTimer);
      this.flyoutCloseTimer = null;
    }
  }

  protected onFlyoutLeave(): void {
    this.scheduleCloseFlyout();
  }

  protected closeFlyout(): void {
    if (this.flyoutCloseTimer) {
      clearTimeout(this.flyoutCloseTimer);
      this.flyoutCloseTimer = null;
    }
    this.flyoutItem.set(null);
  }

  private scheduleCloseFlyout(): void {
    if (this.flyoutCloseTimer) clearTimeout(this.flyoutCloseTimer);
    this.flyoutCloseTimer = setTimeout(() => {
      this.flyoutItem.set(null);
      this.flyoutCloseTimer = null;
    }, 150);
  }

  /** Icon rail only. Hubs that open a flyout already show their name there. */
  protected collapsedNavTip(item: SidebarNavItem): string {
    if (this.narrow() || !this.collapsed() || item.children?.length) return '';
    return item.text;
  }

  protected isFlyoutChildActive(child: SidebarSubItem): boolean {
    return isNavChildActive(child, this.url());
  }

  /** Live numeric pills for Sidebar menu items (inspired by Agent Desk) */
  protected readonly sidebarCounts = computed<Record<string, number>>(() => {
    const meId = this.activePersonId();
    const tickets = this.scorecard.tickets();
    const allowed = this.scorecard.effectiveAllowedTeams();
    const allowedSet = allowed ? new Set(allowed) : null;
    const allowedPeopleIds = allowedSet
      ? new Set(
          this.scorecard
            .roster()
            .filter((p) => allowedSet.has(resolvePersonTeamId(p)))
            .map((p) => p.id),
        )
      : null;

    let myOpen = 0;
    let scopeOpen = 0;
    let pendingMr = 0;

    for (const t of tickets) {
      if (t.closed) continue;
      const inScope = !allowedPeopleIds || !t.assigneeId || allowedPeopleIds.has(t.assigneeId);
      if (inScope) scopeOpen++;
      if (t.assigneeId === meId) {
        myOpen++;
      }
      if (inScope && (t.workflowStatus === 'Code Review' || (t.mrLink && t.workflowStatus !== 'Done'))) {
        pendingMr++;
      }
    }

    const me = this.scorecard.roster().find((person) => person.id === meId);
    const myTeamId = me ? resolvePersonTeamId(me) : '';
    const teamPeopleIds = myTeamId
      ? new Set(
          this.scorecard
            .roster()
            .filter((person) => person.active !== false && resolvePersonTeamId(person) === myTeamId)
            .map((person) => person.id),
        )
      : null;
    let teamOpen = 0;
    if (teamPeopleIds) {
      for (const ticket of tickets) {
        if (!ticket.closed && teamPeopleIds.has(ticket.assigneeId)) teamOpen++;
      }
    }

    const counts: Record<string, number> = {};
    if (myOpen > 0) counts['hub-home'] = myOpen;
    // งานทีม opens on «ของทีม», so the badge matches that chip rather than every open ticket.
    const workBadge = this.role() === 'member' ? scopeOpen : teamOpen;
    if (workBadge > 0) counts['hub-work'] = workBadge;
    if (pendingMr > 0) counts['hub-git'] = pendingMr;
    return counts;
  });

  /** Compact personal Scorecard pulse card above Sidebar footer */
  private lastSidebarScore: {
    indexLabel: string;
    passed: boolean;
    freeMd: string;
    openCount: number | string;
  } | null = null;

  protected readonly sidebarScoreSummary = computed(() => {
    const person = this.currentPerson();
    if (!person) return null;
    const quota = weeklyQuotas()[person.level];
    const tickets = this.scorecard.tickets();
    const dash = personDashboard(person, tickets, {
      weights: trackWeights(),
      quota,
      serverScore: this.scorecard.serverPersonScoreFor(person.id),
    });
    const openMd = dash.openWork.reduce((sum, item) => sum + item.estimateMd, 0);
    const freeMd = Math.max(0, quota - openMd - 1).toFixed(1);
    const loading = this.scorecard.bootstrapState() === 'loading';
    if (tickets.length === 0 && this.lastSidebarScore) {
      return this.lastSidebarScore;
    }
    const pending = loading || tickets.length === 0;
    const next = {
      indexLabel: pending ? '—' : dash.indexLabel,
      passed: !pending && dash.index >= dash.target,
      freeMd: pending ? '—' : freeMd,
      openCount: pending ? '—' : dash.openCount,
    };
    if (!loading && tickets.length > 0) {
      this.lastSidebarScore = next;
    }
    return next;
  });

  protected readonly searchShortcutIsMac = computed(() => {
    if (typeof navigator === 'undefined') return false;
    return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  });

  protected readonly contextualTabs = computed<ContextualTab[]>(() =>
    buildContextualTabs(this.url(), this.role()),
  );

  protected readonly canPreviewMember = computed(() => this.trueRole() !== 'member');

  /** Path key so shell can restart enter cascade when the route changes. */
  protected readonly navKey = computed(() => this.url().split('?')[0] || '/');
  protected readonly isOnMyHome = computed(() => this.navKey() === '/me');

  protected goHomeHub(): void {
    const target = this.role() === 'member' ? '/me' : '/cockpit';
    const commands = target.split('/').filter(Boolean);
    void this.workspaceFilter.navigateWithFilter(['/', ...commands]);
  }

  protected readonly selectedNodes = signal<string[]>(['hub-home']);
  private readonly initialPath =
    typeof window !== 'undefined' && window.location.pathname && window.location.pathname !== '/'
      ? `${window.location.pathname}${window.location.search}`
      : this.router.url;
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
      startWith(this.initialPath),
    ),
    { initialValue: this.initialPath },
  );
  protected readonly title = computed(() => screenTitle(this.url(), this.role()));
  /**
   * Query params the sidebar and hub tabs carry to the next page: only the workspace-wide
   * filters. Page-local params (e.g. `?tab=governance` on /admin) must not leak into every link.
   */
  /** Hub tab routes may carry their own query ("/mygit?scope=mine"); split it so the link is not URL-encoded. */
  protected tabPath(route: string): string {
    return route.split('?')[0] ?? route;
  }

  protected tabQuery(route: string): Record<string, string> {
    const own = route.includes('?') ? Object.fromEntries(new URLSearchParams(route.slice(route.indexOf('?') + 1))) : {};
    return { ...this.navQuery(), ...own };
  }

  protected readonly navQuery = computed(() => {
    const params = this.router.parseUrl(this.url()).queryParams;
    const kept: Record<string, string> = {};
    for (const key of GLOBAL_NAV_QUERY_KEYS) {
      const value = params[key];
      if (typeof value === 'string' && value !== '') kept[key] = value;
    }
    return kept;
  });
  protected readonly isAuthScreen = computed(() => {
    const u = this.url();
    return u === '/login' || u.startsWith('/login?') || u.startsWith('/login#');
  });
  protected readonly roleThemeClass = computed(() => `role-layout--${this.role()}`);
  protected readonly roleDisplayName = computed(() => {
    const role = this.role();
    const actual = this.trueRole();
    if (role === 'member' && actual !== 'member') {
      return 'พรีวิว Member';
    }
    if (role === 'admin') return 'Admin';
    if (role === 'executive') return 'ผู้บริหาร';
    if (role === 'manager') return 'ผู้จัดการ';
    if (role === 'lead') return 'Lead';
    return 'Member';
  });
  /** true เมื่อ Lead/Admin กำลังพรีวิวในมุม Member */
  protected readonly viewingBorrowedMode = computed(() => this.role() !== this.trueRole());
  private lastAutoModeNoticeKey = '';
  private handlingUnauthorized = false;

  private handleUnauthorized(): void {
    if (this.handlingUnauthorized) return;
    this.handlingUnauthorized = true;
    const hadSession = Boolean(currentSession());
    this.scorecard.clearSessionState();
    if (hadSession) {
      this.notice.warning('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    }
    if (!this.router.url.startsWith('/login')) {
      void this.router.navigate(['/login'], {
        queryParams: { returnUrl: this.router.url },
      });
    }
    setTimeout(() => {
      this.handlingUnauthorized = false;
    }, 1500);
  }

  constructor() {
    registerUnauthorizedHandler(() => this.handleUnauthorized());
    const isNarrowNow = typeof window !== 'undefined' ? window.innerWidth <= 800 : false;
    this.narrow.set(isNarrowNow);
    this.navOpen.set(!isNarrowNow);
    // Tablets (801-1180px) start with the 64px icon rail so content keeps most of the width;
    // Ctrl+B or the toggle still expands it.
    const railMedia = window.matchMedia('(min-width: 801px) and (max-width: 1180px)');
    if (railMedia.matches) this.collapsed.set(true);
    railMedia.addEventListener('change', (event) => {
      this.zone.run(() => {
        this.collapsed.set(event.matches);
        this.cdr.markForCheck();
      });
    });
    const media = window.matchMedia('(max-width: 800px)');
    const applyNarrowState = (isMobile: boolean) => {
      this.narrow.set(isMobile);
      this.navOpen.set(!isMobile);
      if (isMobile) {
        queueMicrotask(() => this.navSidebar?.hide());
      }
    };
    media.addEventListener('change', (event) => {
      this.zone.run(() => {
        applyNarrowState(event.matches);
        this.cdr.markForCheck();
      });
    });
    window.addEventListener('resize', () => {
      const isMobile = window.innerWidth <= 800;
      if (this.narrow() !== isMobile) {
        this.zone.run(() => {
          applyNarrowState(isMobile);
          this.cdr.markForCheck();
        });
      }
    });
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd)).subscribe((event) => {
      if (this.narrow() && !this.keepNavOpen) {
        this.navOpen.set(false);
      }
      this.keepNavOpen = false;
      this.filterPopoverOpen.set(false);
      // Smooth scroll back to top and re-trigger friendly route glide animation
      this.routeAnimParity.update((v) => !v);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
        const mainEl = document.querySelector<HTMLElement>('.shell-main');
        if (mainEl) mainEl.scrollTo?.({ top: 0, left: 0, behavior: 'smooth' });
      }
      this.scheduleSyncActivePill();
      const path = event.urlAfterRedirects.split('?')[0] || '/';
      const actual = this.trueRole();
      // หากกำลังพรีวิวมุม Member แล้วกดเข้าหน้าเฉพาะหัวหน้าทีม/แอดมิน ให้กลับสิทธิ์จริงอัตโนมัติ
      if (
        actual !== 'member' &&
        this.role() === 'member' &&
        isManagerOrAdminOnlyPath(path)
      ) {
        this.applyAutoWorkspaceMode(
          actual,
          path,
          'ออกจากมุมมองพรีวิว Member เพื่อเปิดหน้าระดับทีม/ตั้งค่าระบบ',
        );
      }
    });
    effect(() => {
      this.selectedNodes.set([matchNavId(this.url(), this.role())]);
    });
    effect(() => {
      // Re-measure sliding sidebar active pill whenever active item, theme, collapse, or sections change
      this.selectedNodes();
      this.theme.theme();
      this.collapsed();
      this.narrow();
      this.sidebarSections();
      this.scheduleSyncActivePill();
    });
    window.addEventListener('keydown', (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        this.focusGlobalSearch();
      } else if (event.key === 'Escape') {
        if (this.searchOpen() || this.mobileSearchOpen()) {
          this.closeSearchPanel();
          return;
        }
        const openPopup = document.querySelector(
          '.e-ddl.e-popup-open, .e-datepicker.e-popup-open, .e-daterangepicker.e-popup-open',
        );
        if (openPopup) return;
        if (this.alertsOpen()) {
          event.preventDefault();
          this.closeAlerts();
          return;
        }
        if (this.aiAssistant.open()) {
          event.preventDefault();
          this.aiAssistant.close();
          return;
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        const tag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || (event.target as HTMLElement | null)?.isContentEditable) {
          return;
        }
        event.preventDefault();
        this.toggleNav();
      }
    });
  }

  protected toggleNav(): void {
    if (this.narrow()) {
      this.navOpen.update((open) => !open);
    } else {
      this.collapsed.update((c) => !c);
    }
  }

  protected onNavClose(): void {
    if (this.narrow()) {
      this.navOpen.set(false);
    }
  }

  protected openAlerts(): void {
    this.alertsOpen.set(true);
    void this.bell.refresh(true);
  }

  protected openBellLink(link: string): void {
    this.closeAlerts();
    void this.router.navigateByUrl(link);
  }

  protected closeAlerts(): void {
    this.alertsOpen.set(false);
  }

  protected goToTicketBoard(): void {
    this.closeAlerts();
    void this.router.navigate(['/work/board']);
  }

  protected goToTicketScores(): void {
    this.closeAlerts();
    void this.router.navigate(['/quality/tickets']);
  }

  protected openMyWorkspace(): void {
    void this.workspaceFilter.navigateWithFilter(['/me']);
  }

  protected openLogin(): void {
    void this.router.navigate(['/login']);
  }

  /** กลับโหมดตามสิทธิ์จริงโดยไม่เปลี่ยนบัญชีที่ล็อกอิน (คงอยู่หน้าเดิมถ้าเป็นวิวมัชฌิม) */
  protected restoreTrueWorkspaceMode(): void {
    const actual = this.trueRole();
    if (this.role() === actual) {
      return;
    }
    this.lastAutoModeNoticeKey = '';
    setWorkspaceMode(null);
    this.keepNavOpen = true;
    this.notice.success(
      actual === 'admin'
        ? 'กลับสู่มุมมอง Admin แล้ว'
        : actual === 'lead'
          ? 'กลับสู่มุมมอง Lead แล้ว'
          : 'กลับสู่มุมมอง Member แล้ว',
    );
  }

  private applyAutoWorkspaceMode(mode: AccessRole, path: string, message: string): void {
    const prev = this.role();
    if (prev === mode) {
      return;
    }
    setWorkspaceMode(mode === this.trueRole() ? null : mode);
    const key = `${prev}->${mode}|${path.split('/').slice(0, 3).join('/')}`;
    if (this.lastAutoModeNoticeKey === key) {
      return;
    }
    this.lastAutoModeNoticeKey = key;
    this.notice.info(message, 'สลับมุมมองเมนู');
  }

  protected togglePersonaPreview(): void {
    const path = (this.url().split('?')[0] || '/').replace(/\/$/, '') || '/';
    const next = toggleViewAsMember();
    this.keepNavOpen = true;
    if (next === 'member') {
      this.notice.info('กำลังพรีวิวในมุมพนักงาน (Member View) บนชุดเมนูเดียวกัน');
      const fallback = memberFallbackPathFor(path);
      if (fallback && fallback !== path) {
        const commands = fallback.split('/').filter(Boolean);
        void this.workspaceFilter.navigateWithFilter(['/', ...commands]);
      }
    } else {
      this.notice.success(`กลับสู่มุมมอง ${next === 'admin' ? 'Admin' : 'Lead'} แล้ว`);
    }
  }

  protected async retryBootstrap(): Promise<void> {
    await this.scorecard.reloadFromApi();
  }

  protected openFeedback(): void {
    this.feedbackCompose?.open(this.router.url || '/');
  }

  protected async logout(): Promise<void> {
    try {
      if (this.usingApi()) {
        await this.api.logout();
        await this.scorecard.reloadFromApi();
      } else {
        setSessionUser(null, null);
      }
      setWorkspaceMode(null);
      this.notice.info('ออกจากระบบเรียบร้อยแล้ว');
      void this.router.navigate(['/login']);
    } catch {
      this.notice.error('ออกจากระบบไม่สำเร็จ');
    }
  }

  ngAfterViewInit(): void {
    this.notice.bind((payload) => {
      const type = payload.type ?? 'info';
      this.toast?.show({
        title: shellNoticeTitle(type, payload.title),
        content: payload.text,
        cssClass: shellNoticeCssClass(type),
      });
    });
    // Ensure initial viewport state and view hydration are synced on direct load
    queueMicrotask(() => {
      const isNarrowNow = typeof window !== 'undefined' ? window.innerWidth <= 800 : false;
      if (this.narrow() !== isNarrowNow) {
        this.narrow.set(isNarrowNow);
        this.navOpen.set(!isNarrowNow);
      }
      this.scheduleSyncActivePill();
      this.cdr.markForCheck();
    });

    if (typeof window !== 'undefined') {
      if (typeof ResizeObserver !== 'undefined' && this.saasNav?.nativeElement) {
        const navObserver = new ResizeObserver(() => this.scheduleSyncActivePill());
        navObserver.observe(this.saasNav.nativeElement);
      }
      this.zone.runOutsideAngular(() => {
        let ticking = false;
        const onScroll = () => {
          if (ticking) return;
          ticking = true;
          requestAnimationFrame(() => {
            ticking = false;
            const doc = document.documentElement;
            const max = Math.max(1, doc.scrollHeight - window.innerHeight);
            const ratio = Math.min(1, Math.max(0, window.scrollY / max));
            const shouldShow = window.scrollY > 240;
            if (Math.abs(ratio - this.scrollProgress()) > 0.005 || shouldShow !== this.showScrollTop()) {
              this.zone.run(() => {
                this.scrollProgress.set(ratio);
                this.showScrollTop.set(shouldShow);
              });
            }
          });
        };
        window.addEventListener('scroll', onScroll, { passive: true });
      });
    }
  }

  protected scrollToTop(): void {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  private pillSyncTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleSyncActivePill(): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => this.syncActivePill());
    });
    if (this.pillSyncTimer) clearTimeout(this.pillSyncTimer);
    this.pillSyncTimer = setTimeout(() => {
      this.pillSyncTimer = null;
      this.syncActivePill();
    }, 350);
  }

  private syncActivePill(): void {
    const nav = this.saasNav?.nativeElement;
    if (!nav) return;
    const active = nav.querySelector<HTMLElement>('.saas-nav__item.is-active');
    if (!active) {
      this.activePill.update((p) => (p.visible ? { ...p, visible: false } : p));
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const itemRect = active.getBoundingClientRect();
    if (navRect.height < 12 || itemRect.height < 12) {
      this.activePill.update((p) => (p.visible ? { ...p, visible: false } : p));
      return;
    }
    const top = Math.round(itemRect.top - navRect.top + nav.scrollTop);
    const height = Math.round(itemRect.height);
    const prev = this.activePill();
    if (!prev.visible || prev.top !== top || prev.height !== height) {
      this.activePill.set({ top, height, visible: true });
      this.cdr.markForCheck();
    }
  }
}
