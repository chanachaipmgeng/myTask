import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, NgZone, ViewChild, computed, effect, inject, signal } from '@angular/core';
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
  deploymentInfo,
  teamStagingMode,
  trackWeights,
  viewAsRole,
  weeklyQuotas,
} from './core/admin-settings';
import { weekLoadFor } from './core/capacity';
import { todayInBangkok } from './core/workflow';
import { personDashboard } from './core/person-dashboard';
import { AccessRole } from './core/models';
import { ApiClient, registerUnauthorizedHandler } from './core/api-client';
import { SHELL_NOTICE_ACTION_TIMEOUT_MS, SHELL_NOTICE_TIMEOUT_MS, ShellNotice, shellNoticeCssClass, shellNoticeTitle } from './core/shell-notice';
import { ScorecardService } from './core/scorecard.service';
import { currentSession, setSessionUser } from './core/session';
import { ThemeService } from './core/theme.service';
import { WorkspaceFilter } from './core/workspace-filter';
import { TabScrollerDirective } from './shared/motion/tab-scroller.directive';
import {
  isFailedAvatarKey,
  recordFailedAvatar,
} from './shared/ui/person-avatar/person-avatar';
import { AiAssistantComponent } from './shared/ui/ai-assistant/ai-assistant';
import { TicketDetailDialogComponent } from './shared/ui/ticket-detail-dialog/ticket-detail-dialog';
import { ChartDrillDrawerComponent } from './shared/ui/chart-drill-drawer/chart-drill-drawer';
import { pageFilterProfile } from './core/page-filter-profile';
import { WorkspaceFilterBarComponent } from './shared/ui/workspace-filter-bar/workspace-filter-bar';
import { SfTooltipComponent } from './shared/sf/sf-tooltip/sf-tooltip';
import { AssigneeDialogComponent } from './shared/ui/assignee-dialog/assignee-dialog';
import { FeedbackComposeComponent } from './shared/ui/feedback-compose/feedback-compose';
import { BellPanelComponent } from './shared/ui/bell-panel/bell-panel';
import { BellService } from './core/bell';
import { FeedbackLauncher } from './core/feedback-launcher';
import { AiAssistantService } from './core/ai-assistant.service';
import { canOpenPersonWorkspace } from './core/person-nav';
import { AssigneeChangeService } from './core/assignee-change.service';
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
  screenTitle,
} from './core/navigation';
import { withoutOlderClosed } from '../../shared/domain/closed-window';
import { environmentBadge } from '../../shared/domain/deployment';
import { countTeamOpenTickets, formatSidebarCount, formatSidebarRailCount } from '../../shared/domain/ticket-counts';
import { resolvePersonTeamId } from '../../shared/domain/work-views';

/** Workspace-wide filters (WorkspaceFilter) that follow the user from page to page. */
const GLOBAL_NAV_QUERY_KEYS = ['teamId', 'project', 'type', 'priority', 'person', 'statusScope', 'track', 'cycle', 'from', 'to', 'year'] as const;

import { GlobalSearchService } from './core/global-search.service';
import { GlobalSearchDialogComponent } from './shared/ui/global-search-dialog/global-search-dialog';
import { ProfileMenuDialogComponent } from './shared/ui/profile-menu-dialog/profile-menu-dialog';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    GlobalSearchDialogComponent,
    ProfileMenuDialogComponent,
    WorkspaceFilterBarComponent,
    RouterOutlet,
    RouterLink,
    TabScrollerDirective,
    SidebarModule,
    AppBarModule,
    ToastModule,
    SfButtonComponent,
    AiAssistantComponent,
    TicketDetailDialogComponent,
    AssigneeDialogComponent,
    ChartDrillDrawerComponent,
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
  private readonly globalSearchSvc = inject(GlobalSearchService);
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  protected readonly ticketDetail = inject(TicketDetailService);
  protected readonly assigneeChange = inject(AssigneeChangeService);
  protected readonly chartDrill = inject(ChartDrillService);
  protected readonly aiAssistant = inject(AiAssistantService);
  protected readonly theme = inject(ThemeService);
  protected readonly workspaceFilter = inject(WorkspaceFilter);
  private readonly viewport = inject(ViewportService);
  protected readonly bell = inject(BellService);
  protected readonly teamStaging = teamStagingMode;
  protected readonly envBadge = computed(() => environmentBadge(deploymentInfo().env));
  protected readonly appVersion = computed(() => deploymentInfo().version ?? '');
  protected readonly filterFields = { text: 'text', value: 'value' };

  @ViewChild('toast') private toast?: ToastComponent;
  @ViewChild('navSidebar') private navSidebar?: SidebarComponent;
  @ViewChild(FeedbackComposeComponent) private feedbackCompose?: FeedbackComposeComponent;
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

  /** ⌘K / AppBar search opens the search dialog (app-global-search-dialog). */
  protected readonly profileMenuOpen = signal(false);

  protected openSearch(): void {
    this.globalSearchSvc.show('all');
  }

  protected readonly filterProfile = computed(() => pageFilterProfile(this.url()));

  protected readonly showGlobalFilterBar = computed(() => !this.filterProfile().hideBar);

  protected openTicketFromAlert(id: string): void {
    if (!id) return;
    this.ticketDetail.open(id);
    this.closeAlerts();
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
  /** The bell counts digest groups with something unread (see BellService.unreadGroups). */
  protected readonly alertsBadge = computed(() => {
    const n = this.bell.unreadGroups();
    return n > 99 ? '99+' : String(n);
  });
  protected readonly alertsTitle = computed(() => {
    const groups = this.bell.unreadGroups();
    const items = this.bell.unreadTotal();
    return groups > 0
      ? `ยังไม่อ่าน ${groups} กลุ่ม (รวม ${items.toLocaleString('th-TH')} รายการ)`
      : 'แจ้งเตือน — อ่านครบแล้ว';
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
  protected readonly toastTimeOut = SHELL_NOTICE_TIMEOUT_MS;
  protected readonly sidebarSections = computed<SidebarSection[]>(() =>
    buildSidebarSections(this.role()),
  );

  // Hover Flyout Submenu state (works in both expanded 244px and collapsed 64px modes)
  protected readonly flyoutItem = signal<SidebarNavItem | null>(null);
  protected readonly flyoutPos = signal<{ top: number; left: number }>({ top: 72, left: 268 });
  private flyoutCloseTimer: ReturnType<typeof setTimeout> | null = null;
  /** The hub link the flyout hangs off; keyboard focus returns here when the flyout closes. */
  private flyoutAnchor: HTMLElement | null = null;
  /** True while focus is handed back to the hub link, so that focus does not reopen the flyout. */
  private flyoutFocusReturning = false;

  protected onNavItemEnter(item: SidebarNavItem, event: Event): void {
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
      const estimatedHeight = 56 + item.children.length * 38;
      const maxTop = Math.max(62, window.innerHeight - estimatedHeight - 16);
      const top = Math.min(Math.max(62, rect.top - 8), maxTop);
      this.flyoutPos.set({ top, left: Math.round(rect.right + 10) });
      this.flyoutAnchor = target;
    }
    this.flyoutItem.set(item);
  }

  /** Keyboard focus opens the flyout like hover does. A mouse click also focuses the link, but must not reopen it. */
  protected onNavItemFocus(item: SidebarNavItem, event: FocusEvent): void {
    if (this.flyoutFocusReturning) return;
    const target = event.currentTarget as HTMLElement | null;
    if (target?.matches(':focus-visible')) this.onNavItemEnter(item, event);
  }

  /** → steps from a hub into its flyout; Esc closes it. Enter still opens the hub itself. */
  protected onNavItemKeydown(item: SidebarNavItem, event: KeyboardEvent): void {
    if (this.narrow() || !item.children?.length) return;
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.onNavItemEnter(item, event);
      setTimeout(() => this.flyoutLinks()[0]?.focus());
    } else if (event.key === 'Escape' && this.flyoutItem()) {
      event.preventDefault();
      this.closeFlyout();
    }
  }

  /** ↑/↓/Home/End move inside the flyout; ← goes back to the hub and Esc also closes the flyout. */
  protected onFlyoutKeydown(event: KeyboardEvent): void {
    const links = this.flyoutLinks();
    const at = links.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | null | undefined;
    switch (event.key) {
      case 'ArrowDown':
        next = links[(at + 1) % links.length];
        break;
      case 'ArrowUp':
        next = links[(at - 1 + links.length) % links.length];
        break;
      case 'Home':
        next = links[0];
        break;
      case 'End':
        next = links[links.length - 1];
        break;
      case 'ArrowLeft':
      case 'Escape':
        next = this.flyoutAnchor;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (event.key === 'Escape') {
      this.closeFlyout();
      return;
    }
    next?.focus();
  }

  private flyoutLinks(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.nav-flyout a'));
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
    // Closing removes the flyout from the page: a keyboard user inside it would be dropped at the top of the document.
    if (this.flyoutAnchor && document.activeElement?.closest('.nav-flyout')) {
      this.flyoutFocusReturning = true;
      this.flyoutAnchor.focus({ preventScroll: true });
      this.flyoutFocusReturning = false;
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
    const allowed = this.workspaceFilter.allowedTeams();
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
    let pendingMr = 0;

    for (const t of tickets) {
      if (t.closed) continue;
      const inScope = !allowedPeopleIds || !t.assigneeId || allowedPeopleIds.has(t.assigneeId);
      if (t.assigneeId === meId) {
        myOpen++;
      }
      if (inScope && (t.workflowStatus === 'Code Review' || (t.mrLink && t.workflowStatus !== 'Done'))) {
        pendingMr++;
      }
    }

    // Same counter as the「เปิด」chip on /work «ของทีม»: the teams in scope (the viewer's own team
    // when unrestricted), including tickets in the team's track that nobody owns yet.
    const me = this.scorecard.roster().find((person) => person.id === meId);
    const myTeamId = me ? resolvePersonTeamId(me) : '';
    const badgeTeams = allowed?.length ? allowed : myTeamId ? [myTeamId] : null;
    const teamOpen = badgeTeams ? countTeamOpenTickets(tickets, this.scorecard.people(), badgeTeams).total : 0;

    const counts: Record<string, number> = {};
    // Members have the same number on งานของฉัน just below: once is enough.
    if (myOpen > 0 && this.role() !== 'member') counts['hub-home'] = myOpen;
    // งานทีม opens on «ของทีม», so the badge matches that chip rather than every open ticket.
    // Members see this hub as「งานของฉัน」and land on «เฉพาะฉัน» — count their own open work,
    // not every open ticket in scope (showed 99+ for a member with 0 tickets).
    const workBadge = this.role() === 'member' ? myOpen : teamOpen;
    if (workBadge > 0) counts['hub-work'] = workBadge;
    if (pendingMr > 0) counts['hub-git'] = pendingMr;
    return counts;
  });

  /** What each sidebar count is counting: the three hubs count different things, so the number alone is a guess. */
  protected readonly sidebarCountTips = computed<Record<string, string>>(() => {
    const counts = this.sidebarCounts();
    const tips: Record<string, string> = {};
    const mine = (count: number) => `ใบงานที่ฉันรับผิดชอบและยังไม่ปิด ${formatSidebarCount(count)} ใบ`;
    if (counts['hub-home']) tips['hub-home'] = mine(counts['hub-home']);
    if (counts['hub-work']) {
      tips['hub-work'] =
        this.role() === 'member'
          ? mine(counts['hub-work'])
          : `ใบงานของทีมที่ยังไม่ปิด ${formatSidebarCount(counts['hub-work'])} ใบ`;
    }
    if (counts['hub-git']) tips['hub-git'] = `ใบงานที่รอตรวจโค้ดหรือมี MR ค้าง ${formatSidebarCount(counts['hub-git'])} ใบ`;
    return tips;
  });

  /** Expanded menu and mobile drawer show the real count. */
  protected sidebarCountLabel(count: number): string {
    return formatSidebarCount(count);
  }

  /** Collapsed icon rail is too narrow for thousands, so counts over 99 stay 99+. */
  protected sidebarRailCountLabel(count: number): string {
    return formatSidebarRailCount(count);
  }

  /** Accessible name of a hub link on the icon rail: the hub name plus what its count means. */
  protected navItemAriaLabel(item: SidebarNavItem): string | null {
    const tip = this.sidebarCountTips()[item.id];
    if (!this.narrow() && this.collapsed()) return tip ? `${item.text} · ${tip}` : item.text;
    return null;
  }

  /** Team line under the profile name. Team labels mostly start with「ทีม」already. */
  protected readonly profileTeamLine = computed(() => {
    const label = this.workspaceFilter.selfTeamLabel();
    if (!label) return '';
    return label.startsWith('ทีม') ? label : `ทีม ${label}`;
  });

  /** Compact personal Scorecard pulse card above Sidebar footer */
  private lastSidebarScore: {
    indexLabel: string;
    passed: boolean;
    /** ยังไม่มีใบปิด — ดัชนียังไม่มีความหมาย ไม่โชว์ 0.0 + 「เร่งสปีด」 */
    noClosed: boolean;
    pending: boolean;
    freeMd: string;
    openCount: number | string;
  } | null = null;

  protected readonly sidebarScoreSummary = computed(() => {
    const person = this.currentPerson();
    if (!person) return null;
    const quota = weeklyQuotas()[person.level];
    const tickets = this.scorecard.tickets();
    // Same year window as /me: in January the tickets closed last year are still loaded.
    const dash = personDashboard(person, withoutOlderClosed(tickets, todayInBangkok()), {
      weights: trackWeights(),
      quota,
      serverScore: this.scorecard.serverPersonScoreFor(person.id),
      leaves: this.scorecard.leaves(),
    });
    // Same rule and numbers as /me and the queue (weekLoadFor); over quota reads "เกิน", not 0.
    const week = weekLoadFor(person, tickets, weeklyQuotas(), this.scorecard.leaves(), todayInBangkok());
    const freeMd =
      week.freeMd < 0 ? `เกินโควตา ${Math.abs(week.freeMd).toFixed(1)} MD` : `เหลือ ${week.freeMd.toFixed(1)} MD`;
    const loading = this.scorecard.bootstrapState() === 'loading';
    if (tickets.length === 0 && this.lastSidebarScore) {
      return this.lastSidebarScore;
    }
    // Before the server score is in, the browser would score from a part of the tickets.
    const pending = loading || tickets.length === 0 || this.scorecard.ticketsLoading() || !this.scorecard.ledgerSettled();
    const noClosed = !pending && dash.closedCount === 0;
    const next = {
      indexLabel: pending || noClosed ? '—' : dash.indexLabel,
      passed: !pending && dash.index >= dash.target,
      noClosed,
      pending,
      freeMd: pending ? 'เหลือ — MD' : freeMd,
      openCount: pending ? '—' : week.count,
    };
    if (!pending) {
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

  /** Path key so shell can restart enter cascade when the route changes. */
  protected readonly navKey = computed(() => this.url().split('?')[0] || '/');
  protected readonly isOnMyHome = computed(() => this.navKey() === '/me');

  /** The logo opens the page every role lands on after sign-in. */
  protected goHomeHub(): void {
    void this.workspaceFilter.navigateWithFilter(['/me']);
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
    // Pages (e.g. /me/privacy) open the shell's feedback dialog through FeedbackLauncher.
    inject(FeedbackLauncher).bind((route) => this.feedbackCompose?.open(route || '/'));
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
        if (this.globalSearchSvc.open()) this.globalSearchSvc.close();
        else this.openSearch();
      } else if (event.key === 'Escape') {
        if (this.globalSearchSvc.open()) {
          this.globalSearchSvc.close();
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
      const action = payload.action;
      if (!action) {
        // show() keeps the last model on the component, so a plain toast resets what an
        // action toast set (button, longer timeout).
        this.toast?.show({
          title: shellNoticeTitle(type, payload.title),
          content: payload.text,
          cssClass: shellNoticeCssClass(type),
          timeOut: SHELL_NOTICE_TIMEOUT_MS,
          buttons: [],
        });
        return;
      }
      let used = false;
      this.toast?.show({
        title: shellNoticeTitle(type, payload.title),
        content: payload.text,
        cssClass: `${shellNoticeCssClass(type)} shell-toast--action`,
        timeOut: SHELL_NOTICE_ACTION_TIMEOUT_MS,
        buttons: [
          {
            model: { content: action.label, cssClass: 'e-small e-outline shell-toast__action' },
            click: (event: Event) => {
              if (used) return;
              used = true;
              const toastEl = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('.e-toast');
              if (toastEl) this.toast?.hide(toastEl);
              this.zone.run(() => action.run());
            },
          },
        ],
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
