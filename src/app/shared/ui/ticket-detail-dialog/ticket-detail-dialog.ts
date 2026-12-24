import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet, SlicePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { projectDetailCommands } from '../../../core/project-link';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SidebarModule, type EventArgs as SidebarEventArgs } from '@syncfusion/ej2-angular-navigations';
import { canAssignWork, openprojectProjectCatalog } from '../../../core/admin-settings';
import { testResultText } from '../../../../../shared/domain/op-fields';
import {
  ApiClient,
  ScoreHistoryDto,
  TicketAttachmentDto,
  TicketDetailResponse,
  TicketInlineImageDto,
} from '../../../core/api-client';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { AssigneeChangeService } from '../../../core/assignee-change.service';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { ViewportService } from '../../../core/viewport.service';
import { buildDeliveryTimeline, toDeliveryTimelineModels } from '../../../core/delivery-timeline';
import { suggestBranchNameFromTicket } from '../../../../../shared/domain/git-branch';
import {
  findCatalogProject,
  GIT_REPO_ROLE_LABELS,
  projectRepoIds,
  suggestReposForTicket,
} from '../../../../../shared/domain/git-repo-mapping';
import {
  GitActivityKind,
  GitActivityRow,
  gitActivityKindLabel,
} from '../../../../../shared/domain/gitlab-activity';
import { isExemptVariance, scoreTicket } from '../../../../../shared/domain/scoring';
import { type LateOpeningDecision, lateOpeningState } from '../../../../../shared/domain/late-opening';
import type { Size, Ticket } from '../../../../../shared/domain/models';
import { type EstimateOffer, shouldOfferSuggestedSize, suggestEstimateMd } from '../../../../../shared/domain/size-suggest';
import { evaluatePolicySla, PolicySlaEvaluation } from '../../../../../shared/domain/policy-sla';
import { todayInBangkok, workflowStatusOf } from '../../../../../shared/domain/workflow';
import { SfTimelineComponent } from '../../sf/sf-timeline/sf-timeline';
import { SfCheckboxComponent } from '../../sf/sf-checkbox/sf-checkbox';
import { SfMultiSelectComponent } from '../../sf/sf-multiselect/sf-multiselect';
import { SfTabItem, SfTabsComponent } from '../../sf/sf-tabs/sf-tabs';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { SfTooltipComponent } from '../../sf/sf-tooltip/sf-tooltip';
import { DateOnlyPipe, formatDateOnly, formatDateTime } from '../date-format';
import { BadgeTone, toneForPriority, workflowStatusToneMap } from '../badge';
import { FormFieldComponent } from '../form-field/form-field';
import { AssigneeButtonComponent } from '../assignee-button/assignee-button';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';
import { StatusBadgeComponent } from '../status-badge/status-badge';
import { TicketOpFieldsEditorComponent } from '../ticket-op-fields-editor/ticket-op-fields-editor';
import { TicketQuickActionsComponent } from '../ticket-quick-actions/ticket-quick-actions';
import { TicketTimeFormComponent } from '../ticket-time-form/ticket-time-form';

interface BranchRepoOption {
  text: string;
  value: string;
  roleLabel: string | null;
}

interface BranchRepoResult {
  repoId: string;
  repoName: string;
  status: 'created' | 'exists' | 'failed';
  ref: string;
  webUrl: string | null;
  message?: string;
}

@Component({
  selector: 'app-ticket-detail-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    SidebarModule,
    FormFieldComponent,
    AssigneeButtonComponent,
    PersonAvatarComponent,
    StatusBadgeComponent,
    NgTemplateOutlet,
    RouterLink,
    SlicePipe,
    DateOnlyPipe,
    SfCheckboxComponent,
    SfMultiSelectComponent,
    SfTabsComponent,
    SfTextBoxComponent,
    SfTimelineComponent,
    SfTooltipComponent,
    TicketOpFieldsEditorComponent,
    TicketQuickActionsComponent,
    TicketTimeFormComponent,
  ],
  templateUrl: './ticket-detail-dialog.html',
  styleUrl: './ticket-detail-dialog.scss',
})
export class TicketDetailDialogComponent {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly detail = inject(TicketDetailService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly viewport = inject(ViewportService);
  private readonly sanitizer = inject(DomSanitizer);

  /** For an urgent (MD) ticket: the tickets it paused, so the link reads both ways. */
  protected readonly pausedByThis = computed(() => {
    const id = this.data()?.ticket?.id;
    if (!id) return [] as { id: string; active: boolean }[];
    return this.scorecard
      .tickets()
      .filter((t) => t.pausedByTicketId === id)
      .map((t) => ({ id: t.id, active: Boolean(t.isPaused) }));
  });

  /** Interrupts recorded in myProject: urgent tickets that broke into this work, and work this one broke into. */
  protected readonly interrupts = computed(() => this.data()?.interrupts ?? { by: [], of: [] });

  /** Closed late without an exemption: the interrupt is then a reason to ask for a score review. */
  protected readonly canAskReview = computed(() => {
    const t = this.data()?.ticket;
    return !!t?.closed && t.weekOffset > 0 && !isExemptVariance(t.varianceCode) && !(t.pausedDays ?? 0);
  });

  protected readonly detailTabs = computed<SfTabItem[]>(() => {
    const d = this.data();
    const fileCount = d?.attachments?.length ?? 0;
    const gitCount = (d?.branches?.length ?? 0) + (d?.mrs?.length ?? 0);
    return [
      { id: 'overview', header: 'ภาพรวม' },
      { id: 'activity', header: 'ความเคลื่อนไหว' },
      { id: 'files', header: fileCount > 0 ? `ไฟล์ (${fileCount})` : 'ไฟล์' },
      { id: 'relations', header: 'ความสัมพันธ์' },
      { id: 'people', header: 'คนเกี่ยวข้อง' },
      { id: 'time', header: 'เวลา' },
      { id: 'mr', header: gitCount > 0 ? `โค้ด & MR (${gitCount})` : 'โค้ด & MR' },
    ];
  });

  protected readonly previewItem = signal<TicketAttachmentDto | null>(null);
  protected readonly previewTextContent = signal<string>('');
  protected readonly previewTextLoading = signal<boolean>(false);
  protected readonly previewZoom = signal<number>(1);

  protected readonly imageAttachments = computed<TicketAttachmentDto[]>(() =>
    (this.data()?.attachments ?? []).filter((a) => a.previewKind === 'image'),
  );

  protected readonly otherAttachments = computed<TicketAttachmentDto[]>(() =>
    (this.data()?.attachments ?? []).filter((a) => a.previewKind !== 'image'),
  );

  /**
   * The description with each「[รูปภาพ]」placeholder replaced by the matching inline image
   * (the API lists them in the order they appear). Images without a placeholder stay in the strip.
   */
  protected readonly descriptionParts = computed(() => {
    const d = this.data();
    const text = d?.description ?? '';
    const images = d?.descriptionImages ?? [];
    const pieces = text.split(/\s*\[รูปภาพ\]\s*/);
    const parts: { text?: string; image?: TicketInlineImageDto }[] = [];
    pieces.forEach((piece, i) => {
      if (piece.trim()) parts.push({ text: piece.trim() });
      if (i < pieces.length - 1 && images[i]) parts.push({ image: images[i] });
    });
    const placed = Math.min(pieces.length - 1, images.length);
    return { parts, leftover: images.slice(placed) };
  });

  protected readonly previewableFiles = computed<TicketAttachmentDto[]>(() => {
    const d = this.data();
    if (!d) return [];
    const seen = new Set<number>();
    const list: TicketAttachmentDto[] = [];
    for (const a of this.imageAttachments()) {
      seen.add(a.id);
      list.push(a);
    }
    const addInline = (img: TicketInlineImageDto) => {
      if (seen.has(img.id)) return;
      seen.add(img.id);
      list.push({
        id: img.id,
        fileName: img.fileName,
        fileSize: 0,
        contentType: 'image/png',
        downloadUrl: img.downloadProxyUrl,
        previewUrl: img.previewUrl,
        downloadProxyUrl: img.downloadProxyUrl,
        previewKind: 'image',
      });
    };
    for (const img of d.descriptionImages ?? []) addInline(img);
    for (const act of d.activities ?? []) {
      for (const img of act.inlineImages ?? []) addInline(img);
    }
    for (const a of this.otherAttachments()) {
      if (a.previewKind && a.previewKind !== 'none' && !seen.has(a.id)) {
        seen.add(a.id);
        list.push(a);
      }
    }
    return list;
  });

  protected readonly safePreviewResourceUrl = computed<SafeResourceUrl | null>(() => {
    const pv = this.previewItem();
    const url = pv?.previewUrl ?? '';
    if (!url || !url.startsWith('/api/work-items/')) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });

  protected readonly previewIndex = computed<number>(() => {
    const pv = this.previewItem();
    if (!pv) return -1;
    return this.previewableFiles().findIndex((x) => x.id === pv.id);
  });

  protected readonly projectKey = computed(() => {
    const detail = this.data();
    const ticket = detail?.ticket;
    return (detail?.projectTitle || ticket?.opProject || ticket?.module || '').trim();
  });

  protected readonly projectCommands = computed(() => projectDetailCommands(this.projectKey()));

  protected readonly projectLabel = computed(() => {
    const key = this.projectKey();
    if (!key || key === '—' || key === 'ไม่มีโปรเจกต์') return '';
    const commands = this.projectCommands();
    if (!commands) return this.data()?.projectTitle || this.data()?.ticket?.opProject || '';
    const id = commands[1];
    const hit = openprojectProjectCatalog().find((project) => String(project.id) === String(id));
    return hit?.name || key;
  });

  protected readonly projectHref = computed(() => {
    const commands = this.projectCommands();
    if (!commands) return '';
    const parts = commands.flatMap((part) => String(part).split('/').filter(Boolean));
    return `/${parts.map((part) => encodeURIComponent(part)).join('/')}`;
  });

  protected openProject(event: Event): void {
    const commands = this.projectCommands();
    if (!commands) return;
    event.preventDefault();
    event.stopPropagation();
    this.detail.close();
    void this.workspace.navigateWithFilter(commands);
  }

  protected readonly loading = signal(false);
  protected readonly data = signal<TicketDetailResponse | null>(null);
  /** Score Ledger history for the open ticket (newest first); empty offline. */
  protected readonly scoreHistory = signal<ScoreHistoryDto[]>([]);
  protected readonly replyComment = signal('');
  protected readonly workflowStatusToneMap = workflowStatusToneMap;
  protected readonly displayDate = formatDateOnly;

  /** Repos offered for the branch: the project's mapped repos, or every repo when none is mapped. */
  protected readonly gitlabProjects = signal<BranchRepoOption[]>([]);
  /** True when the ticket's project has repos mapped (the list is limited to them). */
  protected readonly branchReposMapped = signal(false);
  protected readonly branchRepoIds = signal<string[]>([]);
  protected readonly branchName = signal('');
  /** Empty → each repo's own default branch. */
  protected readonly branchRef = signal('');
  protected readonly creatingBranch = signal(false);
  protected readonly createdBranchUrl = signal<string | null>(null);
  protected readonly branchResults = signal<BranchRepoResult[]>([]);
  protected readonly ticketGitEvents = signal<GitActivityRow[]>([]);
  protected readonly loadingTicketGit = signal(false);
  private ticketGitLoadedFor = '';
  private loadSeq = 0;
  private static gitlabProjectsCache: { text: string; value: string }[] | null = null;
  protected readonly branchStatusTone: Record<BranchRepoResult['status'], BadgeTone> = {
    created: 'success',
    exists: 'info',
    failed: 'danger',
  };
  protected readonly branchStatusLabel: Record<BranchRepoResult['status'], string> = {
    created: 'สร้างแล้ว',
    exists: 'มีอยู่แล้ว · ผูกใบงาน',
    failed: 'ไม่สำเร็จ',
  };

  protected readonly canCreateBranch = computed(() => {
    const ticket = this.data()?.ticket;
    return !!ticket?.opId;
  });

  /** P22-1: ขนาดที่ระบบเสนอ (เฉพาะเมื่อขนาดยังไม่ได้มาจาก myProject/Lead และต่างจากตอนนี้) */
  protected readonly sizeOffer = computed<Size | null>(() => {
    const t = this.data()?.ticket;
    return t && shouldOfferSuggestedSize(t) ? (t.suggestedSize ?? null) : null;
  });
  protected readonly canConfirmSize = canAssignWork;
  protected readonly confirmingSize = signal(false);

  /** Estimate MD ที่ระบบเสนอ (ใบเปิดที่ยังไม่มีชั่วโมงประมาณ) = base_md ของขนาด — ยังไม่เข้าสูตรจนกว่า Lead ยืนยัน */
  protected readonly estimateOffer = computed(() => {
    const t = this.data()?.ticket;
    return t ? suggestEstimateMd(t, this.scorecard.sizingBaseMd(), this.scorecard.estimateHistory()) : null;
  });
  protected readonly confirmingEstimate = signal(false);

  protected estimateOfferReason(offer: EstimateOffer, t: Ticket): string {
    let from: string;
    switch (offer.via) {
      case 'size':
        from = `ขนาด ${offer.size} ของใบงานตามเกณฑ์ขนาด`;
        break;
      case 'suggested':
        from = `ขนาด ${offer.size} ที่ระบบเสนอจากชื่อใบงานตามเกณฑ์ขนาด`;
        break;
      case 'history-module':
        from = `ค่ากลางของใบ ${t.type} ในโปรเจกต์ ${t.module} ${offer.n} ใบ`;
        break;
      default:
        from = `ค่ากลางของใบ ${t.type} สาย ${t.track} ${offer.n} ใบ`;
    }
    return `คิดจาก${from} · ยังไม่นับในคะแนนจนกว่า Lead จะกดยืนยัน`;
  }

  protected async confirmSuggestedEstimate(): Promise<void> {
    const res = this.data();
    const offer = this.estimateOffer();
    if (!res?.ticket || !offer || this.confirmingEstimate()) return;
    this.confirmingEstimate.set(true);
    try {
      const saved = await this.scorecard.setTicketEstimate(res.ticket.id, offer.md);
      if (saved) {
        this.showSaved(saved);
        this.notice.success(`${saved.id} ใช้ Estimate ${saved.estimateMd} MD แล้ว`, 'ยืนยัน Estimate แล้ว');
      }
    } finally {
      this.confirmingEstimate.set(false);
    }
  }

  protected readonly lateState = computed(() => {
    const t = this.data()?.ticket;
    return t ? lateOpeningState(t) : null;
  });
  protected readonly decidingLateOpening = signal(false);

  /** Someone other than the person the score belongs to decides; the server refuses it as well. */
  protected readonly canDecideLateOpening = computed(() => {
    const t = this.data()?.ticket;
    return !!t?.lateOpening?.sentOn && canAssignWork() && t.assigneeId !== this.workspace.selfPersonId();
  });

  protected readonly lateOpeningHint = computed(() => {
    const late = this.data()?.ticket?.lateOpening;
    switch (this.lateState()) {
      case 'counted':
        return `${late?.decision ? 'หัวหน้ายืนยันแล้ว ' : ''}วัดตรงเวลาจากวันส่งจริง`;
      case 'rejected':
        return 'หัวหน้าไม่ใช้วันนี้ วัดตรงเวลาจากสถานะของใบตามปกติ';
      case 'waiting':
        return late?.conflicting
          ? 'วันส่งจริงอยู่ก่อนวันรับเรื่อง ตรวจว่าวันไหนกรอกผิด แล้วให้หัวหน้ายืนยัน'
          : 'รอหัวหน้ายืนยันก่อนใช้วันส่งจริงวัดตรงเวลา';
      default:
        return 'ถ้าส่งงานก่อนเปิดใบ ให้กรอกวันส่งจริงในช่อง Reply Date (กด「แก้ไข」ในแท็บภาพรวม)';
    }
  });

  protected async decideLateOpening(decision: LateOpeningDecision): Promise<void> {
    const id = this.data()?.ticket?.id;
    if (!id || this.decidingLateOpening()) return;
    this.decidingLateOpening.set(true);
    try {
      const saved = await this.scorecard.decideLateOpening(id, decision);
      if (saved) {
        this.showSaved(saved);
        this.notice.success(
          decision === 'accepted' ? `${saved.id} วัดตรงเวลาจากวันส่งจริงแล้ว` : `${saved.id} ไม่ใช้วันส่งจริงนี้`,
          'บันทึกแล้ว',
        );
        // The score shown comes with the ticket.
        if (this.data()?.ticket?.id === saved.id) await this.refresh();
      }
    } finally {
      this.decidingLateOpening.set(false);
    }
  }

  /** Another ticket may have been opened while this one was being saved. */
  private showSaved(saved: Ticket): void {
    this.data.update((now) => (now?.ticket?.id === saved.id ? { ...now, ticket: saved } : now));
  }

  protected sizeSourceHint(t: Ticket): string {
    switch (t.sizeSource) {
      case 'cf':
        return 'จากฟิลด์ขนาดบน myProject';
      case 'lead':
        return 'Lead ยืนยันแล้ว';
      case 'estimate':
        return 'คิดจากชั่วโมงประมาณ';
      default:
        return '';
    }
  }

  protected sizeOfferReason(t: Ticket): string {
    const why = t.suggestedSizeVia === 'example' ? 'ตรงกับตัวอย่างใบงาน' : 'ตรงกับคำสำคัญ';
    return t.suggestedSizeMatch ? `${why}“${t.suggestedSizeMatch}”ในเกณฑ์ขนาด` : `${why}ในเกณฑ์ขนาด`;
  }

  protected async confirmSuggestedSize(): Promise<void> {
    const res = this.data();
    const size = this.sizeOffer();
    if (!res?.ticket || !size || this.confirmingSize()) return;
    this.confirmingSize.set(true);
    try {
      const saved = await this.scorecard.setTicketSize(res.ticket.id, size);
      if (saved) {
        this.showSaved(saved);
        this.notice.success(`${saved.id} ใช้ขนาด ${saved.size} แล้ว`, 'ยืนยันขนาดแล้ว');
      }
    } finally {
      this.confirmingSize.set(false);
    }
  }

  protected readonly live = computed(() => this.data()?.live ?? null);
  /** Whether the values shown are what myProject has now; null for tickets made in myTask. */
  protected readonly freshness = computed<'latest' | 'stored' | null>(() => {
    const res = this.data();
    if (res?.ticket?.source !== 'openproject') return null;
    return res.ticketIsCurrent ? 'latest' : 'stored';
  });
  /** An empty field and one that could not be read must not look the same. */
  protected readonly unitTestText = testResultText;

  protected readonly liveBlank = computed(() =>
    this.data()?.ticket?.source === 'openproject' && !this.live() ? 'ดูไม่ได้ตอนนี้' : '—',
  );

  protected readonly isOpen = computed(() => !!this.detail.ticketId());
  protected readonly policySla = computed<PolicySlaEvaluation | null>(() => {
    const t = this.data()?.ticket;
    return t ? evaluatePolicySla(t, todayInBangkok()) : null;
  });
  /** milestone ส่งมอบชุดเดียวกับ dialog การ์ดบนบอร์ด */
  protected readonly deliveryTimeline = computed(() => {
    const ticket = this.data()?.ticket;
    if (!ticket) return [];
    return buildDeliveryTimeline(ticket, this.scorecard.stageLogs());
  });
  protected readonly deliveryTimelineItems = computed(() =>
    toDeliveryTimelineModels(this.deliveryTimeline()),
  );
  protected readonly drawerWidth = computed(() =>
    this.viewport.isMobile() ? '100%' : '640px',
  );

  constructor() {
    const saves = inject(AssigneeChangeService).saves;
    effect(() => {
      if (saves() > 0) untracked(() => void this.refresh());
    });
    effect((onCleanup) => {
      const id = this.detail.ticketId();
      if (id) {
        this.replyComment.set(this.detail.commentDraft(id));
        // load() reads signals (data, usingApi, …) before its first await; untracked keeps this
        // effect on ticketId alone, or every loaded response would start another load (a request loop).
        untracked(() => void this.load(id));
        if (typeof window !== 'undefined') {
          const prevOverflow = document.body.style.overflow;
          document.body.style.overflow = 'hidden';
          const onKey = (ev: KeyboardEvent) => {
            if (this.previewItem()) {
              if (ev.key === 'Escape') {
                ev.preventDefault();
                ev.stopPropagation();
                ev.stopImmediatePropagation();
                this.closePreview();
                return;
              }
              if (ev.key === 'ArrowLeft') {
                ev.preventDefault();
                ev.stopPropagation();
                ev.stopImmediatePropagation();
                this.stepPreview(-1);
                return;
              }
              if (ev.key === 'ArrowRight') {
                ev.preventDefault();
                ev.stopPropagation();
                ev.stopImmediatePropagation();
                this.stepPreview(1);
                return;
              }
            }
            if (ev.key !== 'Escape') return;
            const openPopup = document.querySelector(
              '.e-ddl.e-popup-open, .e-datepicker.e-popup-open, .e-daterangepicker.e-popup-open',
            );
            if (openPopup) return;
            const visibleDialog = Array.from(document.querySelectorAll('.e-dialog.e-popup-open')).some(
              (el) => (el as HTMLElement).offsetParent !== null,
            );
            if (visibleDialog) return;
            ev.preventDefault();
            this.onClose();
          };
          window.addEventListener('keydown', onKey, true);
          onCleanup(() => {
            window.removeEventListener('keydown', onKey, true);
            document.body.style.overflow = prevOverflow;
          });
        }
      } else {
        // Keep the last ticket while the drawer slides out; load() clears it for another ticket.
        this.closePreview();
      }
    });
  }

  protected onClose(): void {
    this.closePreview();
    this.detail.close();
  }

  protected personLabel(id: string | null | undefined): string {
    const clean = (id ?? '').trim();
    if (!clean) return '';
    const person = this.scorecard.peopleById().get(clean);
    return person?.nickname || person?.fullName || clean;
  }

  protected onDrawerClose(args?: SidebarEventArgs): void {
    // closeOnDocumentClick treats any click outside the sidebar element as 'outside', but dropdown /
    // date picker popups, confirm dialogs and toasts opened from the drawer are rendered under <body>.
    // The × of a chosen value is gone from the page by the time the click gets here, so it is in nothing at all.
    const target = (args?.event as Event | undefined)?.target;
    if (
      target instanceof Element &&
      (!target.isConnected || target.closest('.e-popup, .e-dlg-container, .e-toast-container, .e-tooltip-wrap'))
    ) {
      if (args) args.cancel = true;
      return;
    }
    if (this.previewItem()) {
      return;
    }
    if (this.detail.ticketId()) {
      this.closePreview();
      this.detail.close();
    }
  }

  protected fileKindLabel(att: TicketAttachmentDto): string {
    switch (att.previewKind) {
      case 'pdf':
        return 'PDF';
      case 'text':
        return 'TEXT';
      case 'video':
        return 'VIDEO';
      case 'audio':
        return 'AUDIO';
      case 'image':
        return 'IMAGE';
      default:
        return 'FILE';
    }
  }

  protected openInlineImage(img: TicketInlineImageDto): void {
    const existing = this.previewableFiles().find((x) => x.id === img.id);
    if (existing) {
      this.openPreview(existing);
      return;
    }
    this.openPreview({
      id: img.id,
      fileName: img.fileName,
      fileSize: 0,
      contentType: 'image/png',
      downloadUrl: img.downloadProxyUrl,
      previewUrl: img.previewUrl,
      downloadProxyUrl: img.downloadProxyUrl,
      previewKind: 'image',
    });
  }

  protected openPreview(item: TicketAttachmentDto): void {
    this.previewZoom.set(1);
    this.previewTextContent.set('');
    this.previewItem.set(item);
    if (item.previewKind === 'text' && item.previewUrl) {
      void this.loadTextPreview(item.previewUrl);
    }
  }

  protected closePreview(): void {
    this.previewItem.set(null);
    this.previewZoom.set(1);
    this.previewTextContent.set('');
    this.previewTextLoading.set(false);
  }

  protected toggleZoom(): void {
    this.previewZoom.update((z) => (z > 1 ? 1 : 1.35));
  }

  protected stepPreview(delta: -1 | 1): void {
    const files = this.previewableFiles();
    if (files.length <= 1) return;
    const idx = this.previewIndex();
    const baseIdx = idx >= 0 ? idx : 0;
    const nextIdx = (baseIdx + delta + files.length) % files.length;
    const next = files[nextIdx];
    if (next) {
      this.openPreview(next);
    }
  }

  private async loadTextPreview(url: string): Promise<void> {
    this.previewTextLoading.set(true);
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) {
        this.previewTextContent.set(`ไม่สามารถโหลดพรีวิวไฟล์ข้อความได้ (HTTP ${res.status})`);
        return;
      }
      const text = await res.text();
      const MAX_CHARS = 250_000;
      this.previewTextContent.set(
        text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n\n… (ตัดข้อความที่ 250,000 ตัวอักษร)` : text,
      );
    } catch {
      this.previewTextContent.set('โหลดไฟล์ข้อความไม่สำเร็จ กรุณากดดาวน์โหลดแทน');
    } finally {
      this.previewTextLoading.set(false);
    }
  }

  /** Ticket id whose myProject custom-field editor is open (null = closed). */
  protected readonly editingOpFieldsFor = signal<string | null>(null);

  /** Ticket id whose Programmer / Assignee editor (People tab) is open. */
  protected readonly editingOwnersFor = signal<string | null>(null);
  protected readonly ownerFieldKeys = ['programmer', 'assignee'] as const;

  protected async onOwnersSaved(): Promise<void> {
    this.editingOwnersFor.set(null);
    await this.refresh();
  }

  protected async onOpFieldsSaved(): Promise<void> {
    this.editingOpFieldsFor.set(null);
    await this.refresh();
  }

  protected async refresh(): Promise<void> {
    const id = this.detail.ticketId();
    if (id) {
      await this.load(id);
    }
  }

  protected formatStamp(raw: string | null | undefined): string {
    if (!raw) return '';
    const formatted = formatDateTime(raw);
    return formatted === '—' ? '' : formatted;
  }

  protected formatFileSize(bytes: number | null | undefined): string {
    const n = typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : 0;
    if (n <= 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  protected relatedTicketId(rel: {
    fromId: number | null;
    toId: number | null;
  }): string | null {
    const currentOp = this.data()?.ticket?.opId ?? null;
    const other =
      currentOp != null && rel.fromId === currentOp
        ? rel.toId
        : currentOp != null && rel.toId === currentOp
          ? rel.fromId
          : (rel.toId ?? rel.fromId);
    return other != null ? `OP-${other}` : null;
  }

  protected openRelated(ticketId: string): void {
    this.closePreview();
    this.detail.open(ticketId);
  }

  /** Typing a reply keeps it as this ticket's draft so a page change does not lose it. */
  protected onReplyInput(text: string): void {
    const value = text ?? '';
    this.replyComment.set(value);
    const id = this.detail.ticketId();
    if (id) this.detail.setCommentDraft(id, value);
  }

  /** Keystrokes only update the stored draft (the field keeps its own text until it commits). */
  protected onReplyDraft(text: string): void {
    const id = this.detail.ticketId();
    if (id) this.detail.setCommentDraft(id, text ?? '');
  }

  protected async submitComment(): Promise<void> {
    const id = this.detail.ticketId();
    const comment = this.replyComment().trim();
    if (!id || !comment) return;
    if (!this.data()?.writeback) {
      this.notice.warning('ผู้ดูแลระบบต้องเปิดการเขียนกลับ myProject ที่เซิร์ฟเวอร์ก่อน', 'การเขียนกลับยังปิดอยู่');
      return;
    }
    try {
      const res = await this.api.postWorkItemComment(id, comment);
      if (!res.ok) {
        this.notice.error(res.message ?? 'เกิดข้อผิดพลาด', 'ส่งคอมเมนต์ไม่สำเร็จ');
        return;
      }
      this.notice.success('โพสต์กลับ myProject สำเร็จ', 'ส่งคอมเมนต์แล้ว');
      this.replyComment.set('');
      this.detail.setCommentDraft(id, '');
      await this.load(id);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'ส่งคอมเมนต์ไม่สำเร็จ');
    }
  }

  protected async createBranch(): Promise<void> {
    const ticket = this.data()?.ticket;
    if (!ticket?.opId) {
      this.notice.warning('ใบงานต้องมีรหัส myProject ก่อน', 'สร้าง branch ไม่ได้');
      return;
    }
    const repoIds = this.branchRepoIds();
    if (repoIds.length === 0) {
      this.notice.warning('เลือก repo อย่างน้อย 1 รายการ', 'สร้าง branch');
      return;
    }
    const branchName = this.branchName().trim();
    if (!branchName) {
      this.notice.warning('ระบุชื่อ branch', 'สร้าง branch');
      return;
    }
    this.creatingBranch.set(true);
    this.branchResults.set([]);
    try {
      const res = await this.api.createBranchFromTicket({
        ticketId: ticket.id,
        gitlabProjectIds: repoIds,
        branchName,
        ref: this.branchRef().trim() || undefined,
      });
      this.branchResults.set(res.results ?? []);
      if (!res.ok) {
        this.notice.error(res.message ?? 'เกิดข้อผิดพลาด', 'สร้าง branch ไม่สำเร็จ');
        return;
      }
      this.createdBranchUrl.set(res.webUrl ?? null);
      const okCount = (res.results ?? []).filter((r) => r.status !== 'failed').length;
      if (res.partial) {
        this.notice.warning(res.message ?? '', `สร้าง branch ได้ ${okCount}/${repoIds.length} repo`);
      } else {
        this.notice.success(
          res.branchName ?? branchName,
          repoIds.length > 1 ? `สร้าง branch แล้ว ${okCount} repo` : 'สร้าง branch แล้ว',
        );
      }
      // One repo: open it straight away; several: the per-repo links below the form.
      if (repoIds.length === 1 && res.webUrl && typeof window !== 'undefined') {
        window.open(res.webUrl, '_blank', 'noopener');
      }
      void this.refresh();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : String(err), 'สร้าง branch ไม่สำเร็จ');
    } finally {
      this.creatingBranch.set(false);
    }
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

  protected activityKindLabel(kind: GitActivityKind): string {
    return gitActivityKindLabel(kind);
  }

  protected formatActivityTime(raw: string): string {
    if (!raw) return '';
    const formatted = formatDateTime(raw);
    return formatted === '—' ? raw : formatted;
  }

  protected priorityTone(label: string): BadgeTone {
    return toneForPriority(label);
  }

  private async loadScoreHistory(id: string, seq: number): Promise<void> {
    try {
      const res = await this.api.getScoreHistory(id);
      if (seq === this.loadSeq) {
        this.scoreHistory.set(res.history ?? []);
      }
    } catch {
      // History is supplementary; the drawer still works without it.
    }
  }

  protected scoreReasonLabel(reason: string): string {
    if (reason.endsWith(':new')) return 'บันทึกครั้งแรก';
    if (reason.endsWith(':version')) return 'สูตรหรือเกณฑ์เปลี่ยน';
    if (reason === 'dispute:input') return 'อนุมัติคำขอทบทวนคะแนน';
    if (reason.endsWith(':input')) return 'ข้อมูลใบงานเปลี่ยน';
    return reason;
  }

  protected formatHistoryTime(iso: string | null): string {
    if (!iso) return '—';
    return formatDateTime(iso);
  }

  private async load(id: string): Promise<void> {
    const seq = ++this.loadSeq;
    // A different ticket must not show the previous one while it loads.
    if (this.data()?.ticket?.id !== id) this.data.set(null);
    this.loading.set(true);
    this.createdBranchUrl.set(null);
    this.ticketGitEvents.set([]);
    this.scoreHistory.set([]);
    try {
      if (this.scorecard.usingApi()) {
        void this.loadScoreHistory(id, seq);
        const res = await this.api.getWorkItemDetail(id);
        if (seq !== this.loadSeq) return;
        this.data.set(res);
        if (res.ticket && res.source === 'live') this.scorecard.showLatest(res.ticket);
        if (!res.ok) {
          const local = this.offlineDetail(id);
          if (local) {
            this.data.set(local);
          } else {
            this.notice.warning(res.message ?? id, 'ไม่พบใบงาน');
          }
        }
      } else {
        const local = this.offlineDetail(id);
        this.data.set(
          local ?? {
            ok: false,
            source: 'offline',
            writeback: false,
            message: `ไม่พบใบงาน ${id}`,
          },
        );
      }
      this.prepareBranchForm(this.data()?.ticket ?? null);
      this.ticketGitLoadedFor = '';
      // Git projects + activity โหลดเมื่อเข้าแท็บ「โค้ด & MR」เท่านั้น
    } catch {
      if (seq !== this.loadSeq) return;
      const local = this.offlineDetail(id);
      this.data.set(
        local ?? {
          ok: false,
          source: 'offline',
          writeback: false,
          message: `ไม่พบใบงาน ${id}`,
        },
      );
      this.prepareBranchForm(this.data()?.ticket ?? null);
      this.ticketGitEvents.set([]);
      this.ticketGitLoadedFor = '';
    } finally {
      if (seq === this.loadSeq) {
        this.loading.set(false);
      }
    }
  }

  protected onDetailTabSelected(event: { selectedIndex?: number }): void {
    const idx = event.selectedIndex ?? -1;
    const tab = this.detailTabs()[idx];
    if (tab?.id === 'mr') {
      void this.ensureMrTabLoaded();
    }
  }

  private async ensureMrTabLoaded(): Promise<void> {
    const ticket = this.data()?.ticket;
    if (!ticket) return;
    if (ticket.opId) {
      void this.loadGitlabProjects(ticket);
    }
    await this.loadTicketGitActivity(ticket);
  }

  private async loadTicketGitActivity(
    ticket: TicketDetailResponse['ticket'] | null | undefined,
  ): Promise<void> {
    if (!ticket?.assigneeId || !this.scorecard.usingApi()) {
      this.ticketGitEvents.set([]);
      return;
    }
    if (this.ticketGitLoadedFor === ticket.id) return;
    this.loadingTicketGit.set(true);
    try {
      const res = await this.api.getPersonGitSummary(ticket.assigneeId, {
        ticketId: ticket.id,
        days: 90,
      });
      this.ticketGitEvents.set((res.events ?? []).slice(0, 20));
      this.ticketGitLoadedFor = ticket.id;
    } catch {
      this.ticketGitEvents.set([]);
    } finally {
      this.loadingTicketGit.set(false);
    }
  }

  private prepareBranchForm(
    ticket: TicketDetailResponse['ticket'] | null | undefined,
  ): void {
    this.branchResults.set([]);
    this.createdBranchUrl.set(null);
    if (!ticket?.opId) {
      this.branchName.set('');
      this.branchRepoIds.set([]);
      this.branchRef.set('');
      return;
    }
    try {
      this.branchName.set(
        suggestBranchNameFromTicket({
          opId: ticket.opId,
          title: ticket.title ?? ticket.module,
          type: ticket.opType ?? ticket.type,
        }),
      );
    } catch {
      this.branchName.set(`feat/OP-${ticket.opId}`);
    }
    this.branchRepoIds.set([]);
    this.branchRef.set('');
  }

  private async loadGitlabProjects(ticket: NonNullable<TicketDetailResponse['ticket']>): Promise<void> {
    try {
      let all = TicketDetailDialogComponent.gitlabProjectsCache;
      if (!all) {
        const res = await this.api.listGitLabProjects();
        all = (res.projects ?? []).map((p) => ({
          text: p.path || p.name || p.id,
          value: String(p.id),
        }));
        TicketDetailDialogComponent.gitlabProjectsCache = all;
      }
      const project = findCatalogProject(openprojectProjectCatalog(), ticket.opProject);
      const mappedIds = projectRepoIds(project);
      const roles = project?.gitRepoRoles ?? {};
      const byId = new Map(all.map((p) => [p.value, p.text]));
      const mappedNames = project?.gitRepoNames ?? [];
      if (mappedIds.length > 0) {
        // Keep mapped repos even when the token cannot list them, so the choice is still visible.
        const items: BranchRepoOption[] = mappedIds.map((id, idx) => ({
          value: id,
          text: byId.get(id) ?? (mappedNames[idx] || id),
          roleLabel: roles[id] ? GIT_REPO_ROLE_LABELS[roles[id]!] : null,
        }));
        this.gitlabProjects.set(items);
        this.branchReposMapped.set(true);
        if (this.branchRepoIds().length === 0) {
          this.branchRepoIds.set(suggestReposForTicket(mappedIds, roles, ticket.track));
        }
      } else {
        this.gitlabProjects.set(all.map((p) => ({ ...p, roleLabel: null })));
        this.branchReposMapped.set(false);
      }
    } catch {
      this.gitlabProjects.set([]);
      this.branchReposMapped.set(false);
    }
  }

  protected isBranchRepoSelected(repoId: string): boolean {
    return this.branchRepoIds().includes(repoId);
  }

  protected toggleBranchRepo(repoId: string, checked: boolean): void {
    this.branchRepoIds.update((ids) =>
      checked ? (ids.includes(repoId) ? ids : [...ids, repoId]) : ids.filter((id) => id !== repoId),
    );
  }

  private offlineDetail(id: string): TicketDetailResponse | null {
    const ticket = this.scorecard.tickets().find((t) => t.id.toUpperCase() === id.toUpperCase());
    if (!ticket) return null;
    const scores = scoreTicket(ticket, this.scorecard.rubricOptions());
    return {
      ok: true,
      source: 'offline',
      writeback: false,
      ticket: { ...ticket, workflowStatus: workflowStatusOf(ticket) },
      scores: {
        week: scores.week,
        accuracy: scores.accuracy,
        review: scores.review,
        reopen: scores.reopen,
        total: scores.total,
      },
      description: '',
      authorName: null,
      createdAt: null,
      updatedAt: null,
      projectTitle: ticket.opProject ?? null,
      relations: [],
      attachments: [],
      watchers: [],
      timeEntries: ticket.actualMd
        ? [
            {
              id: 0,
              spentOn: String(ticket.closedOn || ticket.dueOn || '').slice(0, 10),
              hours: Math.round(ticket.actualMd * 6 * 100) / 100,
              userTitle: ticket.assigneeId,
              comment: 'จากข้อมูลในสกอร์การ์ด (โหมดออฟไลน์)',
            },
          ]
        : [],
      activities: [],
      mrs: ticket.mrLink
        ? [
            {
              iid: 0,
              projectId: '',
              title: ticket.mrLink,
              webUrl: ticket.mrLink,
              state: 'linked',
              ciStatus: 'unknown',
              commitSpan: { firstCommitOn: null, lastCommitOn: null, commitCount: 0 },
              unresolvedThreads: 0,
              reviewRounds: ticket.reviewRounds ?? 1,
              reviewers: ticket.reviewers ?? [],
            },
          ]
        : [],
      opUrl: null,
      errors: [],
    };
  }
}
