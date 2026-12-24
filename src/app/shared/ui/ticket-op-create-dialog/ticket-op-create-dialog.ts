import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { currentViewer, effectiveRole, openprojectProjectCatalog } from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { IntegrationStatusService } from '../../../core/integration-status.service';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import {
  autoCreateSlaDates,
  mergeAutoDates,
  type OpCreateExtraField,
  type OpCreateFieldValue,
  type OpCreateFormResponse,
  type OpCreateTicketRequest,
} from '../../../../../shared/domain/op-create';
import { todayInBangkok } from '../../../../../shared/domain/workflow';
import { SIZE_ORDER, sizeFromEstimateMd } from '../../../../../shared/domain/size-suggest';
import type { SizingSizeKey } from '../../../../../shared/domain/rubrics';
import { SfCheckboxComponent } from '../../sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../sf/sf-datepicker/sf-datepicker';
import { SfDialogComponent } from '../../sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfMultiSelectComponent } from '../../sf/sf-multiselect/sf-multiselect';
import { SfNumberComponent } from '../../sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';
import { FilterChipsComponent, type FilterChipOption } from '../filter-chips/filter-chips';

type DateKey = 'startDate' | 'dueDate' | 'receiptDate' | 'policyDate' | 'alertDate';

const DATE_LABELS: Record<DateKey, string> = {
  startDate: 'วันเริ่ม',
  dueDate: 'วันครบกำหนด',
  receiptDate: 'Receipt Date (วันรับเรื่อง)',
  policyDate: 'Policy Date',
  alertDate: 'Alert Date (วันเตือน)',
};

/**
 * Creates a work package on myProject from Scorecard. Required custom fields come from the live
 * create form of the chosen project + type; SLA dates can be filled by the Auto-SLA rules.
 */
@Component({
  selector: 'app-ticket-op-create-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    ConfirmDialogComponent,
    SfCheckboxComponent,
    SfDatePickerComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfMultiSelectComponent,
    SfNumberComponent,
    SfTextBoxComponent,
    FilterChipsComponent,
  ],
  templateUrl: './ticket-op-create-dialog.html',
  styleUrl: './ticket-op-create-dialog.scss',
})
export class TicketOpCreateDialogComponent {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly integrationStatus = inject(IntegrationStatusService);
  private readonly router = inject(Router);

  /** Known before any form loads, so the dialog says up front whether creating can work. */
  protected readonly availability = this.integrationStatus.opCreate;
  protected readonly availabilityNote = this.integrationStatus.opCreateReason;
  protected readonly blocked = computed(() => this.availability() === 'not-connected');
  protected readonly isAdmin = computed(() => effectiveRole() === 'admin');

  private readonly dialog = viewChild<SfDialogComponent>('dialog');
  private readonly confirmDialog = viewChild<ConfirmDialogComponent>('confirmCreateDlg');

  readonly created = output<{ ticketId: string }>();

  protected readonly projectId = signal('');
  protected readonly typeId = signal<number | null>(null);
  protected readonly subject = signal('');
  protected readonly description = signal('');
  protected readonly priorityId = signal<number | null>(null);
  protected readonly assigneeId = signal('');
  protected readonly programmerId = signal('');
  protected readonly estimateMd = signal<number | null>(null);
  protected readonly sizeChipOptions = computed<FilterChipOption[]>(() => {
    const base = this.scorecard.sizingBaseMd();
    return [
      { id: 'NONE', label: 'ยังไม่ระบุ' },
      ...SIZE_ORDER.map((size) => ({ id: size, label: `${size} (${base[size]})` })),
    ];
  });
  protected readonly selectedSizeChip = computed<string>(() => {
    const md = this.estimateMd();
    if (md == null || !Number.isFinite(md) || md <= 0) return 'NONE';
    return sizeFromEstimateMd(md, this.scorecard.sizingBaseMd());
  });
  protected readonly dates = signal<Record<DateKey, string>>(this.emptyDates());
  /** What Auto-SLA last filled in, so a new type or priority can replace it without touching typed dates. */
  private autoDates: Partial<Record<DateKey, string>> = {};
  protected readonly extras = signal<Record<string, OpCreateFieldValue>>({});

  protected readonly form = signal<OpCreateFormResponse | null>(null);
  protected readonly loadingForm = signal(false);
  protected readonly busy = signal<'check' | 'create' | null>(null);
  protected readonly errors = signal<string[]>([]);
  protected readonly checkedOk = signal(false);
  protected readonly autoFilledNote = signal<string | null>(null);
  private formSeq = 0;

  protected readonly dateLabels = DATE_LABELS;

  protected readonly projectOptions = computed(() =>
    openprojectProjectCatalog()
      .filter((p) => p.active !== false)
      .map((p) => ({ text: p.name || p.identifier, value: String(p.id) }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );

  protected readonly typeOptions = computed(() =>
    (this.form()?.types ?? []).map((t) => ({ text: t.name, value: t.id })),
  );

  protected readonly priorityOptions = computed(() =>
    (this.form()?.priorities ?? []).map((p) => ({ text: p.name, value: p.id })),
  );

  protected readonly peopleOptions = computed(() =>
    this.scorecard
      .people()
      .filter((p) => p.active !== false)
      .map((p) => ({
        text: `${p.nickname || p.fullName}${p.openprojectUserId ? '' : ' (ยังไม่ผูก myProject)'}`,
        value: p.id,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'th')),
  );

  /** Picked instead of a person to open the ticket for the queue, to be assigned later. */
  protected readonly unassigned = '__unassigned__';
  protected readonly assigneeOptions = computed(() => [
    { text: 'ยังไม่ระบุคน (ไว้จ่ายงานทีหลัง)', value: this.unassigned },
    ...this.peopleOptions(),
  ]);

  protected readonly assigneeLocked = computed(() => this.form()?.assigneeLocked ?? effectiveRole() === 'member');

  protected readonly dateKeys = computed<DateKey[]>(() => {
    const s = this.form()?.supports;
    if (!s) return [];
    const keys: DateKey[] = [];
    if (s.startDate) keys.push('startDate');
    if (s.dueDate) keys.push('dueDate');
    if (s.receiptDate) keys.push('receiptDate');
    if (s.policyDate) keys.push('policyDate');
    if (s.alertDate) keys.push('alertDate');
    return keys;
  });

  protected readonly canSubmit = computed(
    () => !!this.projectId() && !!this.typeId() && !!this.subject().trim() && !!this.form()?.ok && this.busy() === null,
  );

  open(prefill?: { projectId?: string | number; subject?: string }): void {
    this.subject.set(prefill?.subject ?? '');
    this.description.set('');
    this.estimateMd.set(null);
    this.dates.set(this.emptyDates());
    this.autoDates = {};
    this.extras.set({});
    this.errors.set([]);
    this.checkedOk.set(false);
    this.autoFilledNote.set(null);
    this.form.set(null);
    this.typeId.set(null);
    this.priorityId.set(null);
    const self = currentViewer().id;
    this.assigneeId.set(self || '');
    this.programmerId.set('');
    const project = prefill?.projectId != null ? String(prefill.projectId) : '';
    this.projectId.set(project);
    this.dialog()?.open();
    void this.integrationStatus.refresh().then(() => {
      if (project && !this.blocked()) {
        void this.loadForm(null);
      }
    });
  }

  close(): void {
    this.dialog()?.close();
  }

  protected goToIntegrations(): void {
    this.close();
    void this.router.navigate(['/integrations']);
  }

  protected onProject(value: string): void {
    if (!value || value === this.projectId()) return;
    this.projectId.set(value);
    this.typeId.set(null);
    void this.loadForm(null);
  }

  protected onType(value: number): void {
    const id = Number(value);
    if (!Number.isInteger(id) || id === this.typeId()) return;
    this.typeId.set(id);
    void this.loadForm(id);
  }

  private async loadForm(typeId: number | null): Promise<void> {
    const project = this.projectId();
    if (!project) return;
    const seq = ++this.formSeq;
    this.loadingForm.set(true);
    this.errors.set([]);
    this.checkedOk.set(false);
    try {
      const res = await this.api.getOpCreateForm(project, typeId);
      if (seq !== this.formSeq) return;
      this.form.set(res);
      if (!res.ok) {
        this.errors.set([res.message ?? 'โหลดฟอร์มจาก myProject ไม่สำเร็จ']);
        return;
      }
      if (typeId === null) {
        // First load for a project: pick a type, then load its required fields.
        const preferred = res.types.find((t) => /bugs? fix/i.test(t.name)) ?? res.types[0];
        if (preferred) {
          this.typeId.set(preferred.id);
          await this.loadForm(preferred.id);
        }
        return;
      }
      if (!res.priorities.some((p) => p.id === this.priorityId())) {
        this.priorityId.set(res.defaultPriorityId ?? res.priorities[0]?.id ?? null);
      }
      const extras: Record<string, OpCreateFieldValue> = {};
      for (const f of res.extraFields) {
        extras[f.cfKey] = this.extras()[f.cfKey] ?? f.defaultValue;
      }
      this.extras.set(extras);
      this.applyAutoSla(true);
    } catch (err) {
      if (seq === this.formSeq) {
        this.errors.set([err instanceof Error ? err.message : String(err)]);
      }
    } finally {
      if (seq === this.formSeq) this.loadingForm.set(false);
    }
  }

  /** Fills Receipt / Policy / Alert / due dates by the Auto-SLA rules (keepTyped leaves dates a person typed). */
  protected applyAutoSla(keepTyped = false): void {
    const f = this.form();
    if (!f?.slaContext) return;
    const today = todayInBangkok();
    const current = this.dates();
    const priority = f.priorities.find((p) => p.id === this.priorityId())?.name ?? null;
    const startDate = current.startDate || today;
    const sla = autoCreateSlaDates(f.slaContext, {
      priority,
      receiptDate: keepTyped ? current.receiptDate || null : null,
      startDate,
      today,
    });
    const filled: Partial<Record<DateKey, string>> = {};
    for (const [key, value] of Object.entries({ startDate, ...sla }) as [DateKey, string | null][]) {
      if (value && this.dateKeys().includes(key)) filled[key] = value;
    }
    this.dates.set(mergeAutoDates(current, keepTyped ? this.autoDates : current, filled));
    this.autoDates = filled;
    this.checkedOk.set(false);
    if (!keepTyped) {
      this.notice.success('เติมวันที่ตามกฎ Auto-SLA แล้ว');
    }
  }

  protected setDate(key: DateKey, value: string): void {
    this.dates.update((d) => ({ ...d, [key]: value || '' }));
    this.checkedOk.set(false);
  }

  protected setPriority(value: number): void {
    this.priorityId.set(Number(value) || null);
    this.applyAutoSla(true);
    this.checkedOk.set(false);
  }

  protected onSizeChipChange(sizeId: string): void {
    if (sizeId === 'NONE') {
      this.estimateMd.set(null);
    } else if ((SIZE_ORDER as readonly string[]).includes(sizeId)) {
      const md = this.scorecard.sizingBaseMd()[sizeId as SizingSizeKey];
      this.estimateMd.set(md);
    }
    this.checkedOk.set(false);
  }

  protected onEstimateMdChange(value: number | null): void {
    this.estimateMd.set(value != null && value > 0 ? value : null);
    this.checkedOk.set(false);
  }

  protected setExtra(field: OpCreateExtraField, value: OpCreateFieldValue): void {
    this.extras.update((e) => ({ ...e, [field.cfKey]: value }));
    this.checkedOk.set(false);
  }

  protected extraIds(field: OpCreateExtraField): number[] {
    const v = this.extras()[field.cfKey];
    return Array.isArray(v) ? v : [];
  }

  protected extraText(field: OpCreateExtraField): string {
    const v = this.extras()[field.cfKey];
    return typeof v === 'string' ? v : '';
  }

  protected extraNumber(field: OpCreateExtraField): number | null {
    const v = this.extras()[field.cfKey];
    return typeof v === 'number' ? v : null;
  }

  protected extraItems(field: OpCreateExtraField): { text: string; value: number }[] {
    return (field.options ?? []).map((o) => ({ text: o.label, value: o.id }));
  }

  /** Multiselect works with string values. */
  protected extraItemsText(field: OpCreateExtraField): { text: string; value: string }[] {
    return (field.options ?? []).map((o) => ({ text: o.label, value: String(o.id) }));
  }

  protected extraIdTexts(field: OpCreateExtraField): string[] {
    return this.extraIds(field).map(String);
  }

  protected setExtraOption(field: OpCreateExtraField, value: unknown): void {
    const id = value === null || value === undefined || value === '' ? null : Number(value);
    this.setExtra(field, id === null || !Number.isFinite(id) ? [] : [id]);
  }

  protected setExtraOptions(field: OpCreateExtraField, value: unknown): void {
    const list = Array.isArray(value) ? value.map((v) => Number(v)).filter((n) => Number.isFinite(n)) : [];
    this.setExtra(field, list);
  }

  private request(dryRun: boolean): OpCreateTicketRequest {
    const d = this.dates();
    return {
      projectId: this.projectId(),
      typeId: this.typeId() ?? 0,
      subject: this.subject().trim(),
      description: this.description().trim() || undefined,
      priorityId: this.priorityId(),
      assigneePersonId: this.assigneeLocked() ? null : this.assigneeId() || null,
      programmerPersonId: this.form()?.supports.programmer ? this.programmerId() || null : null,
      estimateMd: this.estimateMd(),
      startDate: d.startDate || null,
      dueDate: d.dueDate || null,
      receiptDate: d.receiptDate || null,
      policyDate: d.policyDate || null,
      alertDate: d.alertDate || null,
      extraFields: this.extras(),
      dryRun,
    };
  }

  protected async check(): Promise<void> {
    if (!this.canSubmit()) return;
    this.busy.set('check');
    this.errors.set([]);
    try {
      const res = await this.api.createOpTicket(this.request(true));
      this.checkedOk.set(res.ok);
      this.autoFilledNote.set(this.autoNote(res.autoFilled));
      if (res.ok) {
        this.notice.success('myProject ตรวจแล้ว ข้อมูลพร้อมสร้างใบงาน (ยังไม่ได้สร้าง)');
      } else {
        this.errors.set(res.errors?.length ? res.errors : [res.message ?? 'ตรวจไม่ผ่าน']);
      }
    } catch (err) {
      this.errors.set([err instanceof Error ? err.message : String(err)]);
    } finally {
      this.busy.set(null);
    }
  }

  protected askCreate(): void {
    if (!this.canSubmit() || !this.form()?.writeback) return;
    this.confirmDialog()?.open();
  }

  protected async confirmCreate(): Promise<void> {
    this.busy.set('create');
    this.errors.set([]);
    try {
      const res = await this.api.createOpTicket(this.request(false));
      if (res.ok && res.ticketId) {
        this.notice.success(`สร้างใบงาน ${res.ticketId} บน myProject แล้ว`, 'สร้างใบงานสำเร็จ');
        this.created.emit({ ticketId: res.ticketId });
        this.close();
        await this.scorecard.reloadFromApi();
        this.ticketDetail.open(res.ticketId);
      } else {
        this.errors.set(res.errors?.length ? res.errors : [res.message ?? 'สร้างใบงานไม่สำเร็จ']);
      }
    } catch (err) {
      this.errors.set([err instanceof Error ? err.message : String(err)]);
    } finally {
      this.busy.set(null);
    }
  }

  private autoNote(keys: string[] | undefined): string | null {
    const labels = (keys ?? []).map((k) => DATE_LABELS[k as DateKey] ?? k);
    return labels.length ? `ระบบเติมให้อัตโนมัติ: ${labels.join(', ')}` : null;
  }

  private emptyDates(): Record<DateKey, string> {
    return { startDate: '', dueDate: '', receiptDate: '', policyDate: '', alertDate: '' };
  }
}
