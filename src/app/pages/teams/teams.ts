import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { alertRules, canAssignWork, canEditAdmin } from '../../core/admin-settings';
import { ApiClient, AiBriefingResponse, TeamsIntegration } from '../../core/api-client';
import { ShellNotice } from '../../core/shell-notice';
import { TeamsLogEntry, TeamsNotifyService, overrunPercentLabel } from '../../core/teams-notify';
import { ScorecardService } from '../../core/scorecard.service';
import {
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
} from '../../shared/ui';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { AlertRulesCardComponent } from './alert-rules-card';

@Component({
  selector: 'app-teams',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AlertRulesCardComponent,
    SfButtonComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    SfCheckboxComponent,
    SfTextBoxComponent,
    SfGridComponent,
    SfMessageComponent,
  ],
  templateUrl: './teams.html',
})
export class TeamsPage {
  protected readonly logColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'ใบงาน', width: 140, cellType: 'code' },
    { field: 'text', headerText: 'ข้อความ', width: 420 },
    { field: 'statusLabel', headerText: 'สถานะ', width: 180, cellType: 'badge' },
  ];
  protected readonly logGridOptions: SfGridOptions = listGridOptions({
    id: 'teams-log-grid',
    excelExport: true,
    height: '240px',
    exportFileName: 'teams-notifications',
  });
  protected readonly teams = inject(TeamsNotifyService);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly api = inject(ApiClient, { optional: true });

  protected readonly canSend = canAssignWork;
  /** Only admins save the channel as the system setting (P22-3). */
  protected readonly canSaveDefaults = canEditAdmin;
  protected readonly overrunLabel = computed(() => overrunPercentLabel(alertRules().overrunLimit));
  protected readonly savingDefaults = signal(false);
  private readonly savedChannel = signal('');
  protected readonly rules = alertRules;
  /** The channel differs from what the server has. */
  protected readonly channelDirty = computed(
    () => this.teamsInfo() !== null && !!this.channel().trim() && this.channel().trim() !== this.savedChannel(),
  );
  protected readonly webhookReady = computed(() => {
    const info = this.teamsInfo();
    return Boolean(info?.configured && info?.enabled);
  });
  /** ส่งจริงได้เฉพาะเมื่อมีสิทธิ์และเปิด Webhook แล้ว */
  protected readonly canSendLive = computed(() => this.canSend() && this.webhookReady());
  protected readonly channel = this.teams.channel;
  protected readonly deadline = this.teams.deadline;
  protected readonly overrun = this.teams.overrun;
  protected readonly log = this.teams.log;
  protected readonly sentEntries = signal<(TeamsLogEntry & { statusLabel: string })[] | null>(null);
  protected readonly logRows = computed(() => {
    const sent = this.sentEntries();
    if (sent) {
      return sent;
    }
    return this.log().map((entry) => ({ ...entry, statusLabel: 'บันทึกไว้ ยังไม่ส่ง' }));
  });
  protected readonly teamsInfo = signal<TeamsIntegration | null>(null);
  protected readonly sending = signal(false);
  protected readonly message = signal('');
  protected readonly error = signal('');

  protected readonly briefingPeriod = signal<'daily' | 'weekly'>('daily');
  protected readonly briefingPeriodOptions: FilterChipOption[] = [
    { id: 'daily', label: 'รายวัน' },
    { id: 'weekly', label: 'รายสัปดาห์' },
  ];
  protected readonly briefingLoading = signal(false);
  protected readonly briefingResult = signal<AiBriefingResponse | null>(null);
  protected readonly briefingLines = computed(() => {
    const raw = this.briefingResult()?.briefing ?? '';
    if (!raw) return [];
    return raw.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return { kind: 'spacer' as const, segments: [] as Array<{ text: string; bold: boolean }> };
      const kind = trimmed.startsWith('### ') || trimmed.startsWith('#### ')
        ? ('heading' as const)
        : trimmed.startsWith('- ') || /^\d+\.\s+/.test(trimmed)
          ? ('bullet' as const)
          : ('text' as const);
      const clean = trimmed.replace(/^#{3,4}\s+/, '').replace(/^(-\s+|\d+\.\s+)/, '');
      const segments = clean
        .split(/(\*\*[^*]+\*\*)/g)
        .filter((p) => p.length > 0)
        .map((p) =>
          p.startsWith('**') && p.endsWith('**')
            ? { text: p.slice(2, -2), bold: true }
            : { text: p, bold: false },
        );
      return { kind, segments };
    });
  });

  protected setBriefingPeriod(id: string): void {
    this.briefingPeriod.set(id === 'weekly' ? 'weekly' : 'daily');
  }

  protected async runAiBriefing(sendToTeams: boolean): Promise<void> {
    if (!this.api || !this.canSend() || this.briefingLoading()) return;
    if (sendToTeams && !this.canSendLive()) {
      this.notice.warning('ยังไม่ได้เปิด Webhook — สร้างสรุปในหน้านี้แทน');
      sendToTeams = false;
    }
    this.briefingLoading.set(true);
    try {
      const res = await this.api.generateAiBriefing({
        period: this.briefingPeriod(),
        channel: this.channel(),
        sendToTeams,
      });
      this.briefingResult.set(res);
      if (sendToTeams) {
        if (res.sent) {
          this.notice.success(res.teamsMessage || 'ส่ง AI Briefing เข้า Teams เรียบร้อย');
        } else {
          this.notice.warning(res.teamsMessage || 'ยังไม่ได้ตั้งค่า Teams Webhook');
        }
      } else {
        this.notice.success('สร้าง AI Executive Briefing สำเร็จ');
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : 'สร้าง AI Briefing ไม่สำเร็จ';
      this.notice.error(text);
    } finally {
      this.briefingLoading.set(false);
    }
  }

  constructor() {
    // «ชนิดที่จะส่งครั้งนี้» starts from the saved rules and follows them when they change on this page.
    effect(() => {
      const rules = alertRules();
      this.deadline.set(rules.deadline);
      this.overrun.set(rules.overrun);
    });
    void this.scorecard.whenReady().then(() => this.loadTeamsStatus());
  }

  protected async saveChannel(): Promise<void> {
    if (!this.api || !this.canSaveDefaults() || this.savingDefaults() || !this.channelDirty()) return;
    this.savingDefaults.set(true);
    try {
      const info = await this.api.saveTeams({ channel: this.channel().trim() });
      this.teamsInfo.set(info);
      this.savedChannel.set(info.channel || this.channel().trim());
      this.notice.success('บันทึกช่องหลักแล้ว — การแจ้งเตือนอัตโนมัติจะส่งเข้าช่องนี้');
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกช่องไม่สำเร็จ');
    } finally {
      this.savingDefaults.set(false);
    }
  }

  /** Everyone who can open this page (executive included, read-only) sees the Webhook status. */
  private async loadTeamsStatus(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi()) {
      return;
    }
    try {
      const info = await this.api.getTeams();
      this.teamsInfo.set(info);
      this.savedChannel.set(info.channel ?? '');
      if (info.channel) {
        this.channel.set(info.channel);
      }
    } catch {
      // ignore when offline
    }
  }

  protected onChannel(event: { value?: string | null }): void {
    this.channel.set(event.value ?? '');
  }

  protected onDeadline(event: { checked?: boolean }): void {
    this.deadline.set(Boolean(event.checked));
  }

  protected onOverrun(event: { checked?: boolean }): void {
    this.overrun.set(Boolean(event.checked));
  }

  protected testSend(): void {
    if (!this.canSend()) return;
    try {
      const entries = this.teams.testSend(this.scorecard.tickets());
      this.sentEntries.set(null);
      this.error.set('');
      const text =
        entries.length > 0
          ? `บันทึก ${entries.length} ข้อความที่จะส่ง ยังไม่ยิง webhook`
          : 'ไม่มีใบที่เข้าเงื่อนไข';
      this.message.set(text);
      this.notice.success(text);
    } catch (error) {
      this.message.set('');
      const text = error instanceof Error ? error.message : 'บันทึกไม่สำเร็จ';
      this.error.set(text);
      this.notice.error(text);
    }
  }

  protected async sendWebhook(): Promise<void> {
    if (!this.api || !this.canSend()) {
      return;
    }
    this.sending.set(true);
    this.error.set('');
    try {
      const result = await this.api.sendTeams({
        channel: this.channel(),
        deadline: this.deadline(),
        overrun: this.overrun(),
        policyAlert: this.deadline() && alertRules().policyAlert !== false,
        policyBreach: this.deadline() && alertRules().policyBreach !== false,
        dryRun: false,
      });
      const msgs = result.messages ?? [];
      const statusLabel = result.sent ? 'ส่งเข้า Teams แล้ว' : 'บันทึกไว้ ยังไม่ส่ง';
      this.sentEntries.set(
        msgs.map((entry, idx) => ({
          id: `${entry.kind}-${entry.ticketId}-${idx}`,
          channel: this.channel(),
          ...entry,
          status: 'stored-not-sent' as const,
          statusLabel,
        })),
      );
      if (!result.ok && result.message) {
        const text = `ส่งเข้า Teams ไม่สำเร็จ: ${result.message}`;
        this.error.set(text);
        this.notice.error(text);
      } else {
        const text = result.sent
          ? `ส่งเข้า Teams สำเร็จ (${msgs.length} ข้อความ)`
          : msgs.length === 0
            ? 'ไม่มีใบที่เข้าเงื่อนไขต้องแจ้งเตือน'
            : `ร่างข้อความ ${msgs.length} รายการ (ยังไม่ได้ตั้งค่า TEAMS_WEBHOOK_URL หรือปิดการส่ง)`;
        this.message.set(text);
        this.notice.show(text, result.sent ? 'success' : 'info');
      }
    } catch (err) {
      this.message.set('');
      const text = err instanceof Error ? err.message : 'ส่งเข้า Teams ไม่สำเร็จ';
      this.error.set(text);
      this.notice.error(text);
    } finally {
      this.sending.set(false);
    }
  }
}
