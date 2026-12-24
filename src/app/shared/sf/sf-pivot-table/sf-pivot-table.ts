import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  viewChild,
} from '@angular/core';
import {
  CalculatedFieldService,
  ConditionalFormattingService,
  DrillThroughService,
  ExcelExportService,
  FieldListService,
  GroupingBarService,
  PDFExportService,
  PivotChartService,
  PivotViewComponent,
  PivotViewModule,
  ToolbarService,
  VirtualScrollService,
  type DisplayOptionModel,
  type IDataOptions,
  type PivotViewModel,
  type ToolbarItems,
  type View,
} from '@syncfusion/ej2-angular-pivotview';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { sfOption, watchSfOptions } from '../sf-options';

export type SfPivotView = View;

export interface SfPivotTableOptions extends Partial<PivotViewModel> {
  height?: string | number;
  width?: string | number;
  motion?: MotionInput;
  /** Requires `SF_PIVOT_FIELD_LIST_PROVIDERS`. */
  showFieldList?: boolean;
  /** Requires `SF_PIVOT_GROUPING_BAR_PROVIDERS`. */
  showGroupingBar?: boolean;
  /** Requires `SF_PIVOT_CALCULATED_FIELD_PROVIDERS`. */
  allowCalculatedField?: boolean;
  /** Requires `SF_PIVOT_CONDITIONAL_FORMATTING_PROVIDERS`. */
  allowConditionalFormatting?: boolean;
  /** Value-cell drill-through. Requires `SF_PIVOT_DRILL_THROUGH_PROVIDERS`. */
  allowDrillThrough?: boolean;
  /** Requires `SF_PIVOT_VIRTUAL_SCROLL_PROVIDERS`. Ignored while the chart view is showing. */
  virtualScroll?: boolean;
  /** Table, chart, or both. Chart views require `SF_PIVOT_CHART_PROVIDERS`. */
  view?: SfPivotView;
  /** Requires `SF_PIVOT_EXCEL_EXPORT_PROVIDERS` and `SF_PIVOT_TOOLBAR_PROVIDERS`. */
  excelExport?: boolean;
  /** Requires `SF_PIVOT_PDF_EXPORT_PROVIDERS` and `SF_PIVOT_TOOLBAR_PROVIDERS`. */
  pdfExport?: boolean;
  /** Turns on both Excel and PDF export. */
  export?: boolean;
}

/** Opt-in services. Register them on the screen that turns the feature on. */
export const SF_PIVOT_FIELD_LIST_PROVIDERS = [FieldListService];
export const SF_PIVOT_GROUPING_BAR_PROVIDERS = [GroupingBarService];
export const SF_PIVOT_CALCULATED_FIELD_PROVIDERS = [CalculatedFieldService];
export const SF_PIVOT_CONDITIONAL_FORMATTING_PROVIDERS = [ConditionalFormattingService];
export const SF_PIVOT_DRILL_THROUGH_PROVIDERS = [DrillThroughService];
export const SF_PIVOT_VIRTUAL_SCROLL_PROVIDERS = [VirtualScrollService];
export const SF_PIVOT_CHART_PROVIDERS = [PivotChartService];
export const SF_PIVOT_EXCEL_EXPORT_PROVIDERS = [ExcelExportService];
export const SF_PIVOT_PDF_EXPORT_PROVIDERS = [PDFExportService];
export const SF_PIVOT_TOOLBAR_PROVIDERS = [ToolbarService];

const PIVOT_BOUND = [
  'dataSourceSettings',
  'showFieldList',
  'showGroupingBar',
  'allowCalculatedField',
  'allowConditionalFormatting',
  'allowDrillThrough',
  'enableVirtualization',
  'displayOption',
  'chartSettings',
  'allowExcelExport',
  'allowPdfExport',
  'showToolbar',
  'toolbar',
  'height',
  'width',
  'motion',
  'virtualScroll',
  'view',
  'excelExport',
  'pdfExport',
  'export',
] as const;

/**
 * Adapted from the enterprise-shell pivot. Pages bind `dataSourceSettings` and
 * `options`; `options` wins over the first-class flags. Field list, grouping,
 * calculated fields, drill-through, chart, and export stay opt-in.
 */
@Component({
  selector: 'app-sf-pivot-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PivotViewModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper [config]="motionConfig()" variant="none">
      <ejs-pivotview
        #pivotRef
        width="100%"
        [height]="height()"
        [width]="width()"
        [dataSourceSettings]="settings()"
        [showFieldList]="showFieldList()"
        [showGroupingBar]="showGroupingBar()"
        [allowCalculatedField]="allowCalculatedField()"
        [allowConditionalFormatting]="allowConditionalFormatting()"
        [allowDrillThrough]="allowDrillThrough()"
        [enableVirtualization]="virtual()"
        [displayOption]="displayOption()"
        [chartSettings]="chartSettings()"
        [allowExcelExport]="excel()"
        [allowPdfExport]="pdf()"
        [showToolbar]="showToolbar()"
        [toolbar]="toolbar()"
      />
    </app-motion-wrapper>
  `,
  styles: `
    :host { display: block; width: 100%; min-width: 0; }
  `,
})
export class SfPivotTableComponent {
  private readonly pivot = viewChild<PivotViewComponent>('pivotRef');

  readonly dataSourceSettings = input<IDataOptions>({});
  readonly options = input<SfPivotTableOptions>({});
  readonly motion = input<MotionInput>('none');

  constructor() {
    watchSfOptions(this.pivot, this.options, PIVOT_BOUND);
  }

  protected readonly motionConfig = computed(() => sfOption(this.options(), 'motion', this.motion()));
  protected readonly view = computed<SfPivotView>(
    () => this.options().displayOption?.view ?? sfOption(this.options(), 'view', 'Table'),
  );
  protected readonly virtual = computed(() => {
    if (this.view() !== 'Table') return false;
    return this.options().enableVirtualization ?? sfOption(this.options(), 'virtualScroll', false);
  });
  protected readonly showFieldList = computed(() => sfOption(this.options(), 'showFieldList', false));
  protected readonly showGroupingBar = computed(() => sfOption(this.options(), 'showGroupingBar', false));
  protected readonly allowCalculatedField = computed(() => sfOption(this.options(), 'allowCalculatedField', false));
  protected readonly allowConditionalFormatting = computed(() =>
    sfOption(this.options(), 'allowConditionalFormatting', false),
  );
  protected readonly allowDrillThrough = computed(() => sfOption(this.options(), 'allowDrillThrough', false));
  protected readonly excel = computed(
    () => this.options().allowExcelExport ?? sfOption(this.options(), 'excelExport', sfOption(this.options(), 'export', false)),
  );
  protected readonly pdf = computed(
    () => this.options().allowPdfExport ?? sfOption(this.options(), 'pdfExport', sfOption(this.options(), 'export', false)),
  );
  protected readonly height = computed(() =>
    sfOption(this.options(), 'height', this.virtual() ? 360 : 'auto'),
  );
  protected readonly width = computed(() => sfOption(this.options(), 'width', '100%'));
  protected readonly settings = computed(() => sfOption(this.options(), 'dataSourceSettings', this.dataSourceSettings()));
  protected readonly displayOption = computed<DisplayOptionModel>(() => {
    const fromModel = this.options().displayOption;
    if (fromModel) return fromModel;
    const view = this.view();
    return { view, primary: view === 'Chart' ? 'Chart' : 'Table' };
  });
  protected readonly chartSettings = computed(() => {
    const fromModel = this.options().chartSettings;
    if (fromModel) return fromModel;
    return { chartSeries: { type: 'Column' as const } };
  });
  protected readonly toolbar = computed<ToolbarItems[]>(() => {
    const fromModel = this.options().toolbar;
    if (Array.isArray(fromModel)) return fromModel as ToolbarItems[];
    const items: ToolbarItems[] = [];
    if (this.allowConditionalFormatting()) items.push('ConditionalFormatting');
    if (this.view() !== 'Table') items.push('Grid', 'Chart');
    if (this.excel() || this.pdf()) items.push('Export');
    return items;
  });
  protected readonly showToolbar = computed(() => {
    const fromModel = this.options().showToolbar;
    if (fromModel !== undefined) return fromModel;
    return this.toolbar().length > 0;
  });
}
