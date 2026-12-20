import { ChangeDetectionStrategy, Component, ViewChild, computed, effect, inject, input, signal } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import { ACCESS_LABEL_TH, AccessPlan } from '../../../../../shared/domain/access-from-roles';
import type { AccessRole } from '../../../../../shared/domain/models';
import { ApiClient } from '../../../core/api-client';
import { ShellNotice } from '../../../core/shell-notice';
import { SfCheckboxComponent } from '../../../shared/sf/sf-checkbox/sf-checkbox';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../../shared/sf/sf-message/sf-message';
import { ConfirmDialogComponent } from '../../../shared/ui/confirm-dialog/confirm-dialog';
import type { BadgeTone } from '../../../shared/ui/badge';

const ACCESS_TONE: Record<string, BadgeTone> = {
  [ACCESS_LABEL_TH.admin]: 'danger',
  [ACCESS_LABEL_TH.executive]: 'violet',
  [ACCESS_LABEL_TH.manager]: 'primary',
  [ACCESS_LABEL_TH.lead]: 'teal',
  [ACCESS_LABEL_TH.member]: 'secondary',
};

const ACCESS_ORDER: AccessRole[] = ['admin', 'executive', 'manager', 'lead', 'member'];

/**
 * Roles tab: app access taken from myProject roles. Shows who would change (highest role
 * across projects, through the role → access mapping above), applies it on request, and turns
 * on following after each sync. People an admin set by hand are never changed here.
 */
@Component({
  selector: 'app-access-from-roles-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, ConfirmDialogComponent, SfCheckboxComponent, SfGridComponent, SfMessageComponent],
  template: `
    <div class="flex flex-col gap-3 mb-4">
      <p class="m-0 text-sm">
        สิทธิ์ในแอปของแต่ละคนใช้ <strong>role สูงสุด</strong> ที่ได้ใน myProject จากทุกโปรเจกต์ (รวมที่ได้ผ่านกลุ่ม)
        แปลงด้วยคอลัมน์“สิทธิ์ฐาน”ในตารางด้านล่าง — แก้ role ใดให้ได้สิทธิ์ต่ำลงได้ เช่น role ที่แจกกว้าง
        · คนที่แอดมินตั้งสิทธิ์เองจะคงค่าเดิมเสมอ · เมนูเปิด/ปิดตามสิทธิ์ที่ได้เหมือนเดิม
      </p>

      @if (loadError()) {
        <app-sf-message [content]="loadError()" severity="Error" />
      }

      @if (plan(); as p) {
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span>ตาม myProject <strong class="tabular-nums">{{ p.followingCount }}</strong> คน</span>
          <span>ตั้งเอง (คงค่าเดิม) <strong class="tabular-nums">{{ p.manualCount }}</strong> คน</span>
          <span class="text-muted">ถ้าใช้ตาม myProject: {{ countsLabel() }}</span>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <app-sf-checkbox
            label="อัปเดตสิทธิ์ตาม myProject อัตโนมัติหลังซิงก์ผู้ใช้/สมาชิกโปรเจกต์ และเมื่อแก้สิทธิ์ฐานของ role"
            [checked]="enabled()"
            [disabled]="saving()"
            (checkedChange)="setEnabled($event)"
          />
          <div class="flex flex-wrap gap-2">
            <app-sf-button cssClass="e-info e-outline e-small" type="button" [disabled]="loading()" (click)="load()">
              รีเฟรช
            </app-sf-button>
            <app-sf-button
              cssClass="e-primary e-small"
              type="button"
              [disabled]="saving() || activeChanges() === 0"
              (click)="applyDialog?.open()"
            >
              ใช้สิทธิ์ตาม myProject ({{ activeChanges() }} คน)
            </app-sf-button>
          </div>
        </div>

        @if (rows().length === 0) {
          <app-sf-message content="สิทธิ์ของทุกคนที่ตาม myProject ตรงกับ role แล้ว" severity="Success" />
        } @else {
          <app-sf-grid [data]="rows()" [columns]="columns" [options]="gridOptions" />
          <p class="m-0 text-xs text-muted">
            คนที่สิทธิ์เปลี่ยนจะถูกออกจากระบบ และเห็นเมนูตามสิทธิ์ใหม่เมื่อเข้าสู่ระบบอีกครั้ง
            · ไม่อยากให้ใครเปลี่ยน ให้ตั้งสิทธิ์ของคนนั้นเองที่ สิทธิ์ &amp; บทบาท → สิทธิ์ &amp; พนักงาน
          </p>
        }
      } @else if (loading()) {
        <p class="m-0 text-sm text-muted">กำลังคำนวณสิทธิ์จาก role ใน myProject…</p>
      }
    </div>

    <app-confirm-dialog
      #applyDialog
      dialogId="accessFromRolesApplyDialog"
      header="ใช้สิทธิ์ตาม role ใน myProject"
      [message]="applyMessage()"
      confirmLabel="ใช้สิทธิ์ตาม myProject"
      confirmCssClass="e-primary"
      (confirmed)="apply()"
    />
  `,
})
export class AccessFromRolesPanelComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  /** Bumped by the parent after a role's mapping changes, so the preview reloads. */
  readonly refreshKey = input(0);

  @ViewChild('applyDialog') protected applyDialog?: ConfirmDialogComponent;

  protected readonly plan = signal<AccessPlan | null>(null);
  protected readonly enabled = signal(false);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly loadError = signal('');

  protected readonly rows = computed(() =>
    (this.plan()?.changes ?? []).map((c) => ({
      ...c,
      currentLabel: ACCESS_LABEL_TH[c.current],
      nextLabel: ACCESS_LABEL_TH[c.next],
      fromRoleLabel: c.fromRole ?? 'ไม่มี role ในโปรเจกต์ใด',
      projectsLabel: c.projectCount > 0 ? `${c.projectCount} โปรเจกต์` : '—',
      groupLabel: c.viaGroup ?? 'มอบหมายตรง',
      statusLabel: c.active ? 'ใช้งาน' : 'ปิดใช้งาน',
    })),
  );

  protected readonly activeChanges = computed(() => (this.plan()?.changes ?? []).length);

  protected readonly countsLabel = computed(() => {
    const counts = this.plan()?.countsByAccess;
    if (!counts) return '';
    return ACCESS_ORDER.filter((a) => counts[a] > 0)
      .map((a) => `${ACCESS_LABEL_TH[a]} ${counts[a]}`)
      .join(' · ');
  });

  protected readonly applyMessage = computed(() => {
    const changes = this.plan()?.changes ?? [];
    const up = changes.filter((c) => rank(c.next) > rank(c.current)).length;
    const down = changes.length - up;
    return (
      `จะเปลี่ยนสิทธิ์ ${changes.length} คน (เพิ่มขึ้น ${up} · ลดลง ${down}) ตาม role สูงสุดใน myProject ` +
      'คนที่เปลี่ยนจะถูกออกจากระบบ · คนที่แอดมินตั้งเองไม่ถูกแตะ · ย้อนกลับได้โดยตั้งสิทธิ์รายคน'
    );
  });

  protected readonly columns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 180 },
    { field: 'currentLabel', headerText: 'สิทธิ์ตอนนี้', width: 120, cellType: 'badge', toneMap: ACCESS_TONE },
    { field: 'nextLabel', headerText: 'สิทธิ์ตาม myProject', width: 150, cellType: 'badge', toneMap: ACCESS_TONE },
    { field: 'fromRoleLabel', headerText: 'จาก role', width: 220 },
    { field: 'projectsLabel', headerText: 'มี role นี้ใน', width: 120 },
    { field: 'groupLabel', headerText: 'ได้มาทาง', width: 180 },
    { field: 'statusLabel', headerText: 'สถานะพนักงาน', width: 120 },
  ];
  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'access-from-roles-grid-v1',
    height: '320px',
    pageSize: 25,
  });

  constructor() {
    effect(() => {
      this.refreshKey();
      void this.load();
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');
    try {
      const res = await this.api.getAccessFromRoles();
      this.enabled.set(res.enabled === true);
      this.plan.set({
        changes: res.changes ?? [],
        countsByAccess: res.countsByAccess,
        followingCount: res.followingCount,
        manualCount: res.manualCount,
      });
    } catch (err) {
      this.loadError.set(err instanceof Error ? err.message : 'คำนวณสิทธิ์จาก myProject ไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }

  protected async setEnabled(value: boolean): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      const res = await this.api.setAccessFromRolesEnabled(value);
      this.enabled.set(res.enabled);
      this.notice.success(
        res.enabled
          ? 'เปิดแล้ว: สิทธิ์จะอัปเดตตาม myProject หลังซิงก์ครั้งถัดไป (กด“ใช้สิทธิ์ตาม myProject”เพื่อใช้ตอนนี้)'
          : 'ปิดแล้ว: สิทธิ์จะไม่เปลี่ยนตาม myProject อัตโนมัติ',
      );
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected async apply(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      const res = await this.api.applyAccessFromRoles();
      this.notice.success(res.changed > 0 ? `เปลี่ยนสิทธิ์ตาม myProject แล้ว ${res.changed} คน` : 'ไม่มีใครต้องเปลี่ยนสิทธิ์');
      await this.load();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ใช้สิทธิ์ตาม myProject ไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }
}

function rank(access: AccessRole): number {
  return ACCESS_ORDER.length - ACCESS_ORDER.indexOf(access);
}
