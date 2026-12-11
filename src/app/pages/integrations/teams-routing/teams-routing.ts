import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import { ApiClient, TeamsAlertRoutes } from '../../../core/api-client';
import { canEditAdmin } from '../../../core/admin-settings';
import { ShellNotice } from '../../../core/shell-notice';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';
import { SectionCardComponent, StatusBadgeComponent } from '../../../shared/ui';

/**
 * P22-3 part 1: each team's own Teams webhook + which team gets a project's alerts.
 * A team without a webhook keeps using the central webhook, so this is opt-in per team.
 */
@Component({
  selector: 'app-teams-routing',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, SectionCardComponent, StatusBadgeComponent, SfDropdownComponent, SfTextBoxComponent],
  templateUrl: './teams-routing.html',
})
export class TeamsRoutingComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  protected readonly canEdit = canEditAdmin;
  protected readonly data = signal<TeamsAlertRoutes | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly loadError = signal('');

  /** Unsaved edits per team id. */
  protected readonly channelDraft = signal<Record<string, string>>({});
  protected readonly webhookDraft = signal<Record<string, string>>({});

  protected readonly newProjectId = signal<string>('');
  protected readonly newTeamId = signal<string>('');

  protected readonly teamOptions = computed(() =>
    (this.data()?.teams ?? []).map((t) => ({ text: t.name, value: t.id })),
  );
  protected readonly teamName = computed(() => {
    const map = new Map((this.data()?.teams ?? []).map((t) => [t.id, t.name]));
    return (id: string) => map.get(id) ?? id;
  });
  protected readonly projectOptions = computed(() => {
    const routed = new Set((this.data()?.routes ?? []).map((r) => r.projectId));
    return (this.data()?.projects ?? [])
      .filter((p) => p.active && !routed.has(p.id))
      .map((p) => ({ text: `${p.name} (${p.identifier || p.id})`, value: String(p.id) }));
  });
  protected readonly teamsWithWebhook = computed(() => (this.data()?.teams ?? []).filter((t) => t.hasWebhook).length);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');
    try {
      this.data.set(await this.api.getTeamsAlertRoutes());
    } catch (err) {
      this.loadError.set(err instanceof Error ? err.message : 'โหลดปลายทางแจ้งเตือนไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }

  protected channelValue(teamId: string, saved: string | null): string {
    return this.channelDraft()[teamId] ?? saved ?? '';
  }

  protected webhookValue(teamId: string): string {
    return this.webhookDraft()[teamId] ?? '';
  }

  protected setChannel(teamId: string, value: string): void {
    this.channelDraft.update((d) => ({ ...d, [teamId]: value ?? '' }));
  }

  protected setWebhook(teamId: string, value: string): void {
    this.webhookDraft.update((d) => ({ ...d, [teamId]: value ?? '' }));
  }

  protected hasDraft(teamId: string): boolean {
    return this.channelDraft()[teamId] !== undefined || Boolean(this.webhookDraft()[teamId]?.trim());
  }

  private clearDraft(teamId: string): void {
    this.channelDraft.update(({ [teamId]: _c, ...rest }) => rest);
    this.webhookDraft.update(({ [teamId]: _w, ...rest }) => rest);
  }

  protected async saveTeam(teamId: string): Promise<void> {
    const channel = this.channelDraft()[teamId];
    const webhookUrl = this.webhookDraft()[teamId]?.trim();
    await this.run(
      () => this.api.saveTeamAlertTarget(teamId, { ...(channel !== undefined ? { channel } : {}), ...(webhookUrl ? { webhookUrl } : {}) }),
      `บันทึกปลายทางของทีม ${this.teamName()(teamId)} แล้ว`,
      () => this.clearDraft(teamId),
    );
  }

  protected async clearWebhook(teamId: string): Promise<void> {
    await this.run(
      () => this.api.saveTeamAlertTarget(teamId, { clearWebhook: true }),
      `ลบ webhook ของทีม ${this.teamName()(teamId)} แล้ว — แจ้งเตือนของทีมนี้กลับไปใช้ webhook กลาง`,
      () => this.clearDraft(teamId),
    );
  }

  protected async addRoute(): Promise<void> {
    const projectId = Number(this.newProjectId());
    const teamId = this.newTeamId();
    if (!projectId || !teamId) return;
    await this.run(
      () => this.api.saveProjectAlertRoute(projectId, teamId),
      `ส่งแจ้งเตือนของโปรเจกต์นี้ไปทีม ${this.teamName()(teamId)} แล้ว`,
      () => {
        this.newProjectId.set('');
        this.newTeamId.set('');
      },
    );
  }

  protected async removeRoute(projectId: number): Promise<void> {
    await this.run(() => this.api.saveProjectAlertRoute(projectId, null), 'ลบเส้นทางของโปรเจกต์แล้ว');
  }

  private async run(call: () => Promise<TeamsAlertRoutes>, success: string, after?: () => void): Promise<void> {
    this.busy.set(true);
    try {
      this.data.set(await call());
      after?.();
      this.notice.success(success);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      this.busy.set(false);
    }
  }
}
