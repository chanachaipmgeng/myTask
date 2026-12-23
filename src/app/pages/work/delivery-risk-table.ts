import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import type { DeliveryRiskItem } from '../../core/analytics';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../shared/sf/sf-grid/sf-grid';
import { FilterChipOption, FilterChipsComponent, PersonAvatarComponent, SectionCardComponent } from '../../shared/ui';

type RiskFilter = 'HIGH' | 'MED_PLUS' | 'ALL';

/** Open tickets by how likely they are to slip, with the reasons. */
@Component({
  selector: 'app-delivery-risk-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChipsComponent, PersonAvatarComponent, SectionCardComponent, SfGridComponent],
  template: `
    <app-section-card
      title="งานเสี่ยงหลุดแผน"
      subtitle="ใบที่ยังไม่ปิด เรียงจากเสี่ยงมากไปน้อย (0–100) · คิดจากเวลาจริงเทียบประมาณการ วันทำการที่เหลือ งานในมือของผู้รับ และประวัติการตีกลับ"
    >
      <app-filter-chips [options]="filterOptions()" [value]="filter()" (valueChange)="setFilter($event)" />
      <ng-template #assigneeTpl let-data>
        <app-person-avatar [personId]="data.assigneeId" [name]="data.assignee" [showName]="true" size="xs" />
      </ng-template>
      <app-sf-grid
        [data]="rows()"
        [columns]="columns"
        [cellTemplates]="{ assignee: assigneeTpl }"
        [options]="gridOptions"
      />
    </app-section-card>
  `,
})
export class DeliveryRiskTableComponent {
  readonly risks = input.required<readonly DeliveryRiskItem[]>();

  protected readonly filter = signal<RiskFilter>('HIGH');
  protected readonly filterOptions = computed<FilterChipOption[]>(() => {
    const all = this.risks();
    return [
      { id: 'HIGH', label: 'ความเสี่ยงสูงมาก', count: all.filter((r) => r.riskLevel === 'สูงมาก').length },
      { id: 'MED_PLUS', label: 'ปานกลางขึ้นไป', count: all.filter((r) => r.riskLevel !== 'ต่ำ').length },
      { id: 'ALL', label: 'ทั้งหมด', count: all.length },
    ];
  });

  protected setFilter(id: string): void {
    if (id === 'HIGH' || id === 'MED_PLUS' || id === 'ALL') this.filter.set(id);
  }

  protected readonly rows = computed(() => {
    const mode = this.filter();
    return this.risks()
      .filter((r) => mode === 'ALL' || (mode === 'HIGH' ? r.riskLevel === 'สูงมาก' : r.riskLevel !== 'ต่ำ'))
      .map((r) => ({ ...r, reasonsText: r.reasons.join(' · ') }));
  });

  protected readonly columns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 102, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 185 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 145, cellType: 'person' },
    { field: 'status', headerText: 'สถานะ', width: 120, cellType: 'badge', filterLabels: WORKFLOW_STATUS_LABEL_TH },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 76, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 76, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'riskScore', headerText: 'คะแนนเสี่ยง', width: 90, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'riskLevel', headerText: 'ระดับ', width: 112, cellType: 'badge' },
    { field: 'reasonsText', headerText: 'สาเหตุความเสี่ยง', width: 230 },
  ];
  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'delivery-risk-grid-v4',
    excelExport: true,
    exportFileName: 'delivery-risks',
  });
}
