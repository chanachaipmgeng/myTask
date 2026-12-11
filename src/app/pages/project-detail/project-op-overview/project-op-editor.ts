import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import type {
  ProjectEditField,
  ProjectEditFormResponse,
  ProjectEditValue,
  ProjectFieldEdits,
} from '../../../../../shared/domain/project-overview';
import { ApiClient } from '../../../core/api-client';
import { ConfirmDialogComponent } from '../../../shared/ui/confirm-dialog/confirm-dialog';
import { SfCheckboxComponent } from '../../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDatePickerComponent } from '../../../shared/sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { SfMultiSelectComponent } from '../../../shared/sf/sf-multiselect/sf-multiselect';
import { SfNumberComponent } from '../../../shared/sf/sf-number/sf-number';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';

const CORE_KEYS = ['name', 'status', 'statusExplanation', 'description'];

/** Edits a project's fields in myProject: check with myProject first, then save (needs writeback). */
@Component({
  selector: 'app-project-op-editor',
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
  templateUrl: './project-op-editor.html',
  styleUrl: './project-op-editor.scss',
})
export class ProjectOpEditorComponent {
  readonly projectId = input.required<string | number>();
  readonly saved = output<void>();
  readonly closed = output<void>();

  private readonly api = inject(ApiClient);
  private readonly confirmDialog = viewChild<ConfirmDialogComponent>('confirmSaveDlg');

  protected readonly loading = signal(true);
  protected readonly res = signal<ProjectEditFormResponse | null>(null);
  protected readonly draft = signal<ProjectFieldEdits>({});
  protected readonly busy = signal<'check' | 'save' | null>(null);
  protected readonly result = signal<{ ok: boolean; text: string; errors?: string[] } | null>(null);

  protected readonly coreFields = computed(() =>
    (this.res()?.fields ?? [])
      .filter((f) => CORE_KEYS.includes(f.key))
      .sort((a, b) => CORE_KEYS.indexOf(a.key) - CORE_KEYS.indexOf(b.key)),
  );
  protected readonly attrFields = computed(() => (this.res()?.fields ?? []).filter((f) => !CORE_KEYS.includes(f.key)));
  protected readonly changedKeys = computed(() => {
    const fields = new Map((this.res()?.fields ?? []).map((f) => [f.key, f]));
    return Object.entries(this.draft())
      .filter(([k, v]) => {
        const f = fields.get(k);
        return f ? !this.same(f.value, v) : false;
      })
      .map(([k]) => k);
  });
  protected readonly changedLabels = computed(() => {
    const fields = new Map((this.res()?.fields ?? []).map((f) => [f.key, f.label]));
    return this.changedKeys()
      .map((k) => fields.get(k) ?? k)
      .join(', ');
  });

  /** Same array per field, so dropdowns don't rebuild on every change detection. */
  private readonly itemsCache = new WeakMap<object, { text: string; value: string }[]>();

  constructor() {
    effect(() => {
      const id = this.projectId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string | number): Promise<void> {
    this.loading.set(true);
    this.draft.set({});
    this.result.set(null);
    try {
      this.res.set(await this.api.getProjectOpEditForm(id));
    } catch (error) {
      this.res.set({ ok: false, message: error instanceof Error ? error.message : 'โหลดฟอร์มไม่สำเร็จ' });
    } finally {
      this.loading.set(false);
    }
  }

  private same(a: ProjectEditValue, b: ProjectEditValue): boolean {
    if (Array.isArray(a) || Array.isArray(b)) {
      const x = Array.isArray(a) ? [...a].sort() : [];
      const y = Array.isArray(b) ? [...b].sort() : [];
      return x.length === y.length && x.every((v, i) => v === y[i]);
    }
    const norm = (v: ProjectEditValue) => (v === '' || v === undefined ? null : v);
    return norm(a) === norm(b);
  }

  protected valueOf(f: ProjectEditField): ProjectEditValue {
    const d = this.draft();
    return f.key in d ? d[f.key] : f.value;
  }

  protected text(f: ProjectEditField): string {
    const v = this.valueOf(f);
    return v === null || v === undefined || Array.isArray(v) ? '' : String(v);
  }

  protected num(f: ProjectEditField): number | null {
    const v = this.valueOf(f);
    return typeof v === 'number' ? v : v === null || v === '' ? null : Number(v);
  }

  protected link(f: ProjectEditField): string | null {
    const v = this.valueOf(f);
    return typeof v === 'string' && v ? v : null;
  }

  protected links(f: ProjectEditField): string[] {
    const v = this.valueOf(f);
    return Array.isArray(v) ? v : [];
  }

  protected items(f: ProjectEditField): { text: string; value: string }[] {
    let items = this.itemsCache.get(f);
    if (!items) {
      items = (f.options ?? []).map((o) => ({ text: o.label, value: o.href }));
      this.itemsCache.set(f, items);
    }
    return items;
  }

  protected isChanged(f: ProjectEditField): boolean {
    return this.changedKeys().includes(f.key);
  }

  protected set(key: string, value: ProjectEditValue): void {
    this.result.set(null);
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected reset(): void {
    this.draft.set({});
    this.result.set(null);
  }

  private edits(): ProjectFieldEdits {
    const d = this.draft();
    return Object.fromEntries(this.changedKeys().map((k) => [k, d[k]]));
  }

  protected async check(): Promise<void> {
    await this.submit(true);
  }

  protected askSave(): void {
    if (this.changedKeys().length > 0) this.confirmDialog()?.open();
  }

  protected async confirmSave(): Promise<void> {
    await this.submit(false);
  }

  private async submit(dryRun: boolean): Promise<void> {
    this.busy.set(dryRun ? 'check' : 'save');
    this.result.set(null);
    try {
      const r = await this.api.saveProjectOpFields(this.projectId(), this.edits(), dryRun);
      if (r.ok) {
        this.result.set({
          ok: true,
          text: dryRun ? `myProject รับค่าได้ ${r.changed?.length ?? 0} ฟิลด์ · ยังไม่ได้บันทึก` : `บันทึกลง myProject แล้ว ${r.changed?.length ?? 0} ฟิลด์`,
        });
        if (!dryRun) this.saved.emit();
      } else {
        this.result.set({ ok: false, text: r.message ?? 'ไม่สำเร็จ', errors: r.errors });
      }
    } catch (error) {
      this.result.set({ ok: false, text: error instanceof Error ? error.message : 'ไม่สำเร็จ' });
    } finally {
      this.busy.set(null);
    }
  }
}
