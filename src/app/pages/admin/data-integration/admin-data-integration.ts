import { pageCrumb, pageName } from '../../../core/page-name';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import {
  DATA_SOURCE_KIND_LABEL,
  DataSourceKind,
  DataSourcePreset,
  DataSourceTestResult,
  DataSourceView,
  HrEmployeeMapping,
  endpointProblem,
} from '../../../../../shared/domain/data-sources';
import { ApiClient } from '../../../core/api-client';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { SfCheckboxComponent } from '../../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDialogComponent } from '../../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';
import {
  BadgeTone,
  ConfirmDialogComponent,
  FormFieldComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  formatDateTime,
  formatDateOnly,
} from '../../../shared/ui';

interface SourceForm {
  /** '' = new source whose type the admin has not picked yet (header button). */
  kind: DataSourceKind | '';
  name: string;
  endpointUrl: string;
  token: string;
  clearToken: boolean;
  enabled: boolean;
  autoSync: boolean;
}

const KIND_TONE: Record<DataSourceKind, BadgeTone> = { holidays: 'coral', leaves: 'violet' };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatWhen(iso: string | null): string {
  if (!iso) return 'ยังไม่เคยซิงก์';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return formatDateTime(d);
}

@Component({
  selector: 'app-admin-data-integration',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    ConfirmDialogComponent,
    FormFieldComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    SfCheckboxComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './admin-data-integration.html',
  styleUrl: './admin-data-integration.scss',
})
export class AdminDataIntegrationPage implements OnInit {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly scorecard = inject(ScorecardService);

  protected readonly kindLabel = DATA_SOURCE_KIND_LABEL;
  protected readonly kindTone = KIND_TONE;
  protected readonly formatWhen = formatWhen;
  protected readonly formatDateOnly = formatDateOnly;

  protected readonly loading = signal(true);
  protected readonly sources = signal<DataSourceView[]>([]);
  protected readonly presets = signal<DataSourcePreset[]>([]);
  protected readonly employees = signal<HrEmployeeMapping[]>([]);
  protected readonly envHolidayFallback = signal(false);
  /** Source id → action running on it ('test' | 'sync'). */
  protected readonly busy = signal<Record<string, 'test' | 'sync'>>({});
  protected readonly testResults = signal<Record<string, DataSourceTestResult>>({});
  protected readonly mappingBusy = signal('');

  protected readonly dialogOpen = signal(false);
  protected readonly saving = signal(false);
  /** Id of the source being edited; '' when adding. */
  protected readonly editingId = signal('');
  protected readonly form = signal<SourceForm>(this.blankForm('leaves'));
  protected readonly deletingId = signal('');

  protected readonly kindItems = [
    { text: DATA_SOURCE_KIND_LABEL.leaves, value: 'leaves' },
    { text: DATA_SOURCE_KIND_LABEL.holidays, value: 'holidays' },
  ];

  protected readonly editing = computed(() => this.sources().find((s) => s.id === this.editingId()) ?? null);
  protected readonly endpointError = computed(() => endpointProblem(this.form().endpointUrl));
  protected readonly formValid = computed(
    () => !!this.form().kind && this.form().name.trim().length > 0 && !this.endpointError(),
  );
  protected readonly presetHint = computed(() =>
    this.form().kind
      ? (this.presets().find((p) => p.kind === this.form().kind)?.hint ?? '')
      : 'เลือกชนิดข้อมูลก่อน ระบบจะเติมชื่อและ endpoint ตัวอย่างให้',
  );

  protected readonly stats = computed(() => {
    const list = this.sources();
    const people = this.employees();
    const activePeopleCount = this.scorecard.people().filter((p) => p.active !== false).length;
    const mapped = people.filter((e) => e.personId).length;
    const unmatchedFromSync = people.filter((e) => !e.personId && e.records > 0).length;
    const unmappedPeople = activePeopleCount > 0 ? Math.max(unmatchedFromSync, activePeopleCount - mapped) : unmatchedFromSync;
    return {
      sources: list.length,
      active: list.filter((s) => s.enabled && s.hasToken).length,
      errors: list.filter((s) => s.lastStatus === 'error').length,
      mapped,
      unmatched: unmappedPeople,
      activePeopleCount,
    };
  });

  protected readonly unmatched = computed(() => this.employees().filter((e) => !e.personId));
  protected readonly mapped = computed(() => this.employees().filter((e) => e.personId));

  protected readonly personItems = computed(() =>
    [...this.scorecard.people()]
      .filter((p) => p.active !== false)
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
      .map((p) => ({ text: p.fullName ? `${p.nickname} · ${p.fullName}` : p.nickname, value: p.id })),
  );

  async ngOnInit(): Promise<void> {
    await this.reload();
  }

  protected kindTitle(kind: DataSourceKind): string {
    return DATA_SOURCE_KIND_LABEL[kind];
  }

  protected statusTone(source: DataSourceView): BadgeTone {
    if (!source.enabled) return 'secondary';
    if (!source.hasToken) return 'warning';
    if (source.lastStatus === 'error') return 'danger';
    if (source.lastStatus === 'ok') return 'success';
    return 'info';
  }

  protected statusLabel(source: DataSourceView): string {
    if (!source.enabled) return 'ปิดใช้';
    if (!source.hasToken) return 'ยังไม่ใส่ token';
    if (source.lastStatus === 'error') return 'ซิงก์ล่าสุดผิดพลาด';
    if (source.lastStatus === 'ok') return 'พร้อมใช้งาน';
    return 'ยังไม่เคยซิงก์';
  }

  protected isBusy(id: string): boolean {
    return Boolean(this.busy()[id]);
  }

  protected busyAction(id: string): 'test' | 'sync' | undefined {
    return this.busy()[id];
  }

  /** No kind → blank dialog; the admin picks the type in "ข้อมูลที่จะซิงก์". */
  protected openCreate(kind: DataSourceKind | '' = ''): void {
    this.editingId.set('');
    this.form.set(this.blankForm(kind));
    this.dialogOpen.set(true);
  }

  protected openEdit(source: DataSourceView): void {
    this.editingId.set(source.id);
    this.form.set({
      kind: source.kind,
      name: source.name,
      endpointUrl: source.endpointUrl,
      token: '',
      clearToken: false,
      enabled: source.enabled,
      autoSync: source.autoSync,
    });
    this.dialogOpen.set(true);
  }

  protected closeDialog(): void {
    this.dialogOpen.set(false);
  }

  protected patchForm(patch: Partial<SourceForm>): void {
    this.form.update((f) => ({ ...f, ...patch }));
  }

  /** Changing the kind of a new source swaps in that kind's preset, unless the admin typed their own. */
  protected setKind(value: string): void {
    const kind = value === 'holidays' ? 'holidays' : 'leaves';
    const current = this.form();
    const wasPreset = !current.endpointUrl || this.presets().some((p) => p.endpointUrl === current.endpointUrl);
    const preset = this.presets().find((p) => p.kind === kind);
    this.patchForm({
      kind,
      ...(wasPreset && preset ? { endpointUrl: preset.endpointUrl } : {}),
      ...(preset && (!current.name || this.presets().some((p) => p.name === current.name)) ? { name: preset.name } : {}),
    });
  }

  protected async save(): Promise<void> {
    if (!this.formValid() || this.saving()) return;
    const f = this.form();
    if (!f.kind) return;
    this.saving.set(true);
    try {
      const body = {
        kind: f.kind,
        name: f.name.trim(),
        endpointUrl: f.endpointUrl.trim(),
        token: f.token.trim() || undefined,
        clearToken: f.clearToken && !f.token.trim(),
        enabled: f.enabled,
        autoSync: f.autoSync,
      };
      const id = this.editingId();
      const { source } = id ? await this.api.updateDataSource(id, body) : await this.api.createDataSource(body);
      this.sources.update((list) =>
        id ? list.map((s) => (s.id === id ? source : s)) : [...list, source],
      );
      this.dialogOpen.set(false);
      this.notice.success(`บันทึก“${source.name}”แล้ว${source.hasToken ? '' : ' · ยังไม่มี API token'}`);
    } catch (error) {
      this.notice.error(errorMessage(error), 'บันทึกแหล่งข้อมูลไม่สำเร็จ');
    } finally {
      this.saving.set(false);
    }
  }

  protected askDelete(source: DataSourceView, confirm: { open(): void }): void {
    this.deletingId.set(source.id);
    confirm.open();
  }

  protected deletingName(): string {
    return this.sources().find((s) => s.id === this.deletingId())?.name ?? '';
  }

  protected async remove(): Promise<void> {
    const id = this.deletingId();
    if (!id) return;
    try {
      await this.api.deleteDataSource(id);
      this.sources.update((list) => list.filter((s) => s.id !== id));
      this.dialogOpen.set(false);
      this.notice.success('ลบแหล่งข้อมูลแล้ว');
      await this.reload();
      await this.scorecard.reloadFromApi();
    } catch (error) {
      this.notice.error(errorMessage(error), 'ลบไม่สำเร็จ');
    }
  }

  protected async test(source: DataSourceView): Promise<void> {
    if (this.isBusy(source.id)) return;
    this.setBusy(source.id, 'test');
    try {
      const { result } = await this.api.testDataSource(source.id);
      this.testResults.update((m) => ({ ...m, [source.id]: result }));
    } catch (error) {
      this.testResults.update((m) => ({
        ...m,
        [source.id]: { ok: false, status: null, records: 0, totalRecords: null, employees: null, message: errorMessage(error) },
      }));
    } finally {
      this.setBusy(source.id, null);
    }
  }

  protected async sync(source: DataSourceView): Promise<void> {
    if (this.isBusy(source.id)) return;
    this.setBusy(source.id, 'sync');
    try {
      const response = await this.api.syncDataSource(source.id);
      if (response.kind === 'leaves') {
        const r = response.result;
        this.notice.success(
          `ดึง ${r.fetched} รายการ · ลงปฏิทินลา ${r.leaveDays} วัน · ${r.employees} คน` +
            (r.unmatchedEmployees > 0 ? ` · รอจับคู่รหัสพนักงาน ${r.unmatchedEmployees} รหัส` : '') +
            (r.removed > 0 ? ` · ลบที่ยกเลิก ${r.removed}` : ''),
          'ซิงก์วันลาแล้ว',
        );
      } else {
        const r = response.result;
        this.notice.success(
          `ดึง ${r.fetched} วัน · เพิ่ม ${r.added} · แก้ ${r.updated} · ลบ ${r.removed}`,
          'ซิงก์วันหยุดแล้ว',
        );
      }
      await this.reload();
      await this.scorecard.reloadFromApi();
    } catch (error) {
      this.notice.error(errorMessage(error), 'ซิงก์ไม่สำเร็จ');
      await this.reload();
    } finally {
      this.setBusy(source.id, null);
    }
  }

  protected async mapEmployee(employeeId: string, personId: string | null): Promise<void> {
    if (this.mappingBusy()) return;
    this.mappingBusy.set(employeeId);
    try {
      const result = await this.api.mapHrEmployee(employeeId, personId || null);
      this.employees.set(result.employees);
      this.notice.success(
        personId ? `จับคู่รหัส ${employeeId} แล้ว · วันลาที่ซิงก์ไว้ลงปฏิทินแล้ว` : `ยกเลิกการจับคู่รหัส ${employeeId}`,
      );
      await this.scorecard.reloadFromApi();
    } catch (error) {
      this.notice.error(errorMessage(error), 'จับคู่ไม่สำเร็จ');
    } finally {
      this.mappingBusy.set('');
    }
  }

  private setBusy(id: string, action: 'test' | 'sync' | null): void {
    this.busy.update((m) => {
      const next = { ...m };
      if (action) next[id] = action;
      else delete next[id];
      return next;
    });
  }

  private blankForm(kind: DataSourceKind | ''): SourceForm {
    const preset = kind ? this.presets?.().find((p) => p.kind === kind) : undefined;
    return {
      kind,
      name: preset?.name ?? '',
      endpointUrl: preset?.endpointUrl ?? '',
      token: '',
      clearToken: false,
      enabled: true,
      autoSync: true,
    };
  }

  private async reload(): Promise<void> {
    try {
      const result = await this.api.listDataSources();
      this.sources.set(result.sources);
      this.presets.set(result.presets);
      this.employees.set(result.employees);
      this.envHolidayFallback.set(result.envHolidayFallback);
    } catch (error) {
      this.notice.error(errorMessage(error), 'โหลดแหล่งข้อมูลไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }
}
