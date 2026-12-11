import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { ApiClient } from '../../../core/api-client';
import { ShellNotice } from '../../../core/shell-notice';
import {
  autoSlaDates,
  OP_EDITABLE_GROUP_LABELS,
  type OpEditableFieldGroup,
  type OpEditableFieldKey,
  type OpEditableFieldsResponse,
  type OpEditableFieldValue,
  type OpEditableFieldView,
  type OpFieldEdits,
} from '../../../../../shared/domain/op-fields';
import type { OpCreateExtraField, OpCreateFieldValue } from '../../../../../shared/domain/op-create';
import { SfCheckboxComponent } from '../../sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfMultiSelectComponent } from '../../sf/sf-multiselect/sf-multiselect';
import { SfNumberComponent } from '../../sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';
import { ConfirmDialogComponent } from '../confirm-dialog/confirm-dialog';

type Draft = Partial<Record<OpEditableFieldKey, OpEditableFieldValue>>;

const GROUP_ORDER: OpEditableFieldGroup[] = ['core', 'cause', 'test', 'sla', 'effort'];
const SLA_KEYS = ['receiptDate', 'policyDate', 'alertDate', 'replyDate'] as const;

function sameValue(a: OpEditableFieldValue | undefined, b: OpEditableFieldValue | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = [...((a as number[] | null) ?? [])].sort((p, q) => p - q);
    const y = [...((b as number[] | null) ?? [])].sort((p, q) => p - q);
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  const norm = (v: OpEditableFieldValue | undefined) => (v === '' || v === undefined ? null : v);
  return norm(a) === norm(b);
}

/** Edits myProject fields of one ticket (core properties and custom fields) and writes them back, validated by myProject first. */
@Component({
  selector: 'app-ticket-op-fields-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    ConfirmDialogComponent,
    SfCheckboxComponent,
    SfDatePickerComponent,
    SfDropdownComponent,
    SfMultiSelectComponent,
    SfNumberComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './ticket-op-fields-editor.html',
  styleUrl: './ticket-op-fields-editor.scss',
})
export class TicketOpFieldsEditorComponent {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  readonly ticketId = input.required<string>();
  /** Show only these fields (e.g. assignee + Programmer from the People tab). Empty = all fields. */
  readonly onlyKeys = input<readonly string[]>([]);
  readonly heading = input('แก้ไขฟิลด์ใน myProject');
  /** Emitted after a successful save so the drawer can reload the ticket. */
  readonly saved = output<void>();
  readonly closed = output<void>();

  private readonly confirmDialog = viewChild<ConfirmDialogComponent>('confirmSaveDlg');

  protected readonly loading = signal(true);
  protected readonly busy = signal<'check' | 'save' | null>(null);
  protected readonly res = signal<OpEditableFieldsResponse | null>(null);
  protected readonly draft = signal<Draft>({});
  protected readonly errors = signal<string[]>([]);
  protected readonly checkedOk = signal(false);
  /** Required fields the newly picked type leaves empty, and the values typed for them (by cfKey). */
  protected readonly typeReq = signal<OpCreateExtraField[]>([]);
  protected readonly typeReqLoading = signal(false);
  protected readonly extraDraft = signal<Record<string, OpCreateFieldValue>>({});
  private typeReqSeq = 0;

  protected readonly groups = computed(() => {
    const only = this.onlyKeys();
    const fields = (this.res()?.fields ?? []).filter((f) => only.length === 0 || only.includes(f.key));
    return GROUP_ORDER.map((g) => ({
      id: g,
      label: OP_EDITABLE_GROUP_LABELS[g],
      fields: fields.filter((f) => f.group === g),
    })).filter((g) => g.fields.length > 0);
  });

  protected readonly edits = computed<OpFieldEdits>(() => {
    const out: OpFieldEdits = {};
    const draft = this.draft();
    for (const f of this.res()?.fields ?? []) {
      if (f.key in draft && !sameValue(draft[f.key], f.value)) {
        out[f.key] = draft[f.key] ?? null;
      }
    }
    return out;
  });

  protected readonly changedCount = computed(() => Object.keys(this.edits()).length + this.typeReq().length);
  protected readonly readOnly = computed(() => !this.res()?.canEdit);
  protected readonly hasSla = computed(() =>
    Boolean(this.res()?.slaContext) && (this.res()?.fields ?? []).some((f) => f.group === 'sla' && f.writable),
  );
  protected readonly changedLabels = computed(() => {
    const keys = new Set(Object.keys(this.edits()));
    return [
      ...(this.res()?.fields ?? []).filter((f) => keys.has(f.key)).map((f) => f.label),
      ...this.typeReq().map((f) => f.name),
    ].join(', ');
  });
  /** Required fields of the new type that still have no value (save stays blocked until filled). */
  protected readonly typeReqMissing = computed(() => {
    const values = this.extraDraft();
    return this.typeReq().filter((f) => f.kind !== 'bool' && isEmptyExtra(values[f.cfKey]));
  });

  constructor() {
    queueMicrotask(() => void this.load());
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.errors.set([]);
    this.checkedOk.set(false);
    this.clearTypeReq();
    try {
      const res = await this.api.getOpFields(this.ticketId());
      this.res.set(res);
      this.draft.set(Object.fromEntries(res.fields.map((f) => [f.key, f.value])) as Draft);
      if (!res.ok && res.message) {
        this.errors.set([res.message]);
      }
    } catch (err) {
      this.errors.set([err instanceof Error ? err.message : String(err)]);
    } finally {
      this.loading.set(false);
    }
  }

  protected valueOf(f: OpEditableFieldView): OpEditableFieldValue {
    const d = this.draft();
    return f.key in d ? (d[f.key] ?? null) : f.value;
  }

  protected textValue(f: OpEditableFieldView): string {
    const v = this.valueOf(f);
    return v === null || v === undefined ? '' : String(v);
  }

  /** Description that embeds myProject attachments (images): warn before the user edits those lines away. */
  protected hasInlineImages(f: OpEditableFieldView): boolean {
    return /\/api\/v3\/attachments\/\d+/.test(this.textValue(f));
  }

  protected numberValue(f: OpEditableFieldView): number | null {
    const v = this.valueOf(f);
    return typeof v === 'number' ? v : null;
  }

  protected optionIds(f: OpEditableFieldView): string[] {
    const v = this.valueOf(f);
    return Array.isArray(v) ? v.map(String) : [];
  }

  /** Same array per field, so dropdowns don't rebuild (and re-emit) on every change detection. */
  private readonly itemsCache = new WeakMap<object, { text: string; value: string }[]>();

  protected optionItems(f: OpEditableFieldView): { text: string; value: string }[] {
    let items = this.itemsCache.get(f);
    if (!items) {
      items = (f.options ?? []).map((o) => ({ text: o.label, value: String(o.id) }));
      this.itemsCache.set(f, items);
    }
    return items;
  }

  protected isChanged(f: OpEditableFieldView): boolean {
    return f.key in this.edits();
  }

  protected set(key: OpEditableFieldKey, value: OpEditableFieldValue): void {
    const draft = this.draft();
    // Inputs echo their current value back (e.g. a dropdown whose list was rebuilt): not an edit.
    if (key in draft && sameValue(draft[key], value)) return;
    this.draft.update((d) => ({ ...d, [key]: value }));
    this.checkedOk.set(false);
    this.errors.set([]);
  }

  protected setNumber(key: OpEditableFieldKey, value: number | null | undefined): void {
    this.set(key, typeof value === 'number' && Number.isFinite(value) ? value : null);
  }

  protected setOptions(key: OpEditableFieldKey, ids: string[]): void {
    this.set(key, ids.map(Number).filter(Number.isFinite));
  }

  protected setSingleOption(key: OpEditableFieldKey, id: string): void {
    this.set(key, id ? [Number(id)] : []);
  }

  /** Selected id of a single-choice myProject list (priority, type) as the dropdown's string value. */
  protected linkValue(f: OpEditableFieldView): string | null {
    const v = this.valueOf(f);
    return typeof v === 'number' ? String(v) : null;
  }

  protected setLink(key: OpEditableFieldKey, id: string | null): void {
    const before = this.draft()[key];
    this.set(key, id ? Number(id) : null);
    if (key === 'opType' && !sameValue(before, this.draft()[key])) {
      void this.loadTypeRequirements();
    }
  }

  /** After a type change: asks myProject which required fields of the new type are still empty. */
  private async loadTypeRequirements(): Promise<void> {
    const typeId = this.edits().opType;
    const seq = ++this.typeReqSeq;
    if (typeof typeId !== 'number') {
      this.clearTypeReq();
      return;
    }
    this.typeReqLoading.set(true);
    try {
      const res = await this.api.getOpTypeRequirements(this.ticketId(), typeId);
      if (seq !== this.typeReqSeq) return;
      if (!res.ok) {
        this.errors.set([res.message ?? 'ตรวจฟิลด์บังคับของประเภทใหม่ไม่สำเร็จ']);
      }
      this.applyTypeReq(res.fields ?? []);
    } catch (err) {
      if (seq === this.typeReqSeq) {
        this.errors.set([err instanceof Error ? err.message : String(err)]);
      }
    } finally {
      if (seq === this.typeReqSeq) {
        this.typeReqLoading.set(false);
      }
    }
  }

  /** Shows the required fields, keeping values already typed and starting the rest at the form default. */
  private applyTypeReq(fields: OpCreateExtraField[]): void {
    const prev = this.extraDraft();
    const current = this.typeReq();
    if (current.length === fields.length && current.every((f, i) => f.cfKey === fields[i].cfKey)) {
      return; // same fields: keep the inputs (and what was typed) as they are
    }
    this.typeReq.set(fields);
    this.extraDraft.set(
      Object.fromEntries(fields.map((f) => [f.cfKey, f.cfKey in prev ? prev[f.cfKey] : f.defaultValue])),
    );
  }

  private clearTypeReq(): void {
    this.typeReqSeq += 1;
    this.typeReq.set([]);
    this.extraDraft.set({});
    this.typeReqLoading.set(false);
  }

  protected extraText(f: OpCreateExtraField): string {
    const v = this.extraDraft()[f.cfKey];
    return v === null || v === undefined ? '' : String(v);
  }

  protected extraNumber(f: OpCreateExtraField): number | null {
    const v = this.extraDraft()[f.cfKey];
    return typeof v === 'number' ? v : null;
  }

  protected extraIds(f: OpCreateExtraField): string[] {
    const v = this.extraDraft()[f.cfKey];
    return Array.isArray(v) ? v.map(String) : [];
  }

  protected extraItems(f: OpCreateExtraField): { text: string; value: string }[] {
    let items = this.itemsCache.get(f);
    if (!items) {
      items = (f.options ?? []).map((o) => ({ text: o.label, value: String(o.id) }));
      this.itemsCache.set(f, items);
    }
    return items;
  }

  protected setExtra(cfKey: string, value: OpCreateFieldValue): void {
    // Dropdowns re-emit their value when their list is rebuilt: that is not an edit.
    if (sameValue(this.extraDraft()[cfKey] ?? null, value)) return;
    this.extraDraft.update((d) => ({ ...d, [cfKey]: value }));
    this.checkedOk.set(false);
    this.errors.set([]);
  }

  protected setExtraNumber(cfKey: string, value: number | null | undefined): void {
    this.setExtra(cfKey, typeof value === 'number' && Number.isFinite(value) ? value : null);
  }

  protected setExtraIds(cfKey: string, ids: string[] | string | null): void {
    const list = Array.isArray(ids) ? ids : ids ? [ids] : [];
    this.setExtra(cfKey, list.map(Number).filter(Number.isFinite));
  }

  /** Fills SLA dates from the Auto-SLA rules, starting from the Receipt Date in the form. */
  protected applyAutoSla(): void {
    const ctx = this.res()?.slaContext;
    if (!ctx) return;
    const fields = new Map((this.res()?.fields ?? []).map((f) => [f.key, f]));
    const receipt = fields.has('receiptDate') ? (this.textValue(fields.get('receiptDate')!) || null) : null;
    const auto = autoSlaDates(ctx, receipt);
    let filled = 0;
    for (const key of SLA_KEYS) {
      const f = fields.get(key);
      const v = auto[key];
      if (f?.writable && v && !sameValue(this.valueOf(f), v)) {
        this.set(key, v);
        filled += 1;
      }
    }
    this.notice.info(
      filled > 0 ? `เติมวันที่ตามกฎ Auto-SLA ${filled} ช่อง · ตรวจก่อนบันทึก` : 'วันที่ตรงกับกฎ Auto-SLA อยู่แล้ว',
      'Auto-SLA',
    );
  }

  protected async check(): Promise<void> {
    await this.submit(true);
  }

  protected askSave(): void {
    if (this.changedCount() === 0) return;
    this.confirmDialog()?.open();
  }

  protected async confirmSave(): Promise<void> {
    await this.submit(false);
  }

  private async submit(dryRun: boolean): Promise<void> {
    const edits = this.edits();
    if (Object.keys(edits).length === 0) return;
    this.busy.set(dryRun ? 'check' : 'save');
    this.errors.set([]);
    try {
      const extras = this.typeReq().length > 0 ? this.extraDraft() : undefined;
      const res = await this.api.saveOpFields(this.ticketId(), edits, dryRun, extras);
      if (!res.ok) {
        if (res.requiredFields?.length && 'opType' in edits) {
          this.applyTypeReq(res.requiredFields);
        }
        this.errors.set(res.errors?.length ? res.errors : [res.message ?? 'บันทึกไม่สำเร็จ']);
        if (res.conflict) {
          this.notice.warning(res.message ?? 'ข้อมูลเปลี่ยนใน myProject', 'โหลดใหม่ก่อน');
        }
        return;
      }
      const count = (res.changed?.length ?? 0) + (res.extraChanged?.length ?? 0);
      if (dryRun) {
        this.checkedOk.set(true);
        this.notice.success(`myProject รับค่าได้ ${count} ฟิลด์ (ยังไม่บันทึก)`, 'ตรวจผ่าน');
        return;
      }
      this.notice.success(`บันทึก ${count} ฟิลด์ลง myProject แล้ว`, 'บันทึกสำเร็จ');
      this.saved.emit();
      await this.load();
    } catch (err) {
      this.errors.set([err instanceof Error ? err.message : String(err)]);
    } finally {
      this.busy.set(null);
    }
  }

  protected reset(): void {
    const res = this.res();
    if (!res) return;
    this.draft.set(Object.fromEntries(res.fields.map((f) => [f.key, f.value])) as Draft);
    this.errors.set([]);
    this.checkedOk.set(false);
    this.clearTypeReq();
  }
}

function isEmptyExtra(v: OpCreateFieldValue | undefined): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
}
