import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, TemplateRef, computed, effect, inject, input, output, viewChild } from '@angular/core';
import {
  ChangeEventArgs,
  DropDownListComponent,
  DropDownListModule,
  FieldSettingsModel,
  type DropDownListModel,
} from '@syncfusion/ej2-angular-dropdowns';
import { Person } from '../../../core/models';
import { ScorecardService } from '../../../core/scorecard.service';
import { PersonAvatarComponent } from '../../ui/person-avatar/person-avatar';
import { applySfModel, sfFields, sfModelExtra, sfOption } from '../sf-options';

const NON_PERSON_VALUES = new Set(['', '__unassigned__', '__none__', 'all', 'none', 'unassigned']);

interface ResolvedPersonOption {
  showAvatar: boolean;
  personId: string | null;
  name: string;
  avatarUrl: string | null;
  label: string;
}

export interface SfDropdownOptions extends Partial<DropDownListModel> {
  placeholder?: string;
  filterBarPlaceholder?: string;
  allowFiltering?: boolean;
  showClearButton?: boolean;
  enableVirtualization?: boolean;
  width?: string;
  popupHeight?: string;
  popupWidth?: string;
  cssClass?: string;
  /** Merged into `fields.groupBy`. Existing `[fields]` stay in place when this is unset. */
  groupBy?: string;
}

const BOUND = [
  'dataSource',
  'fields',
  'value',
  'placeholder',
  'allowFiltering',
  'filterType',
  'showClearButton',
  'enableVirtualization',
  'enabled',
  'cssClass',
  'width',
  'popupHeight',
  'popupWidth',
  'filterBarPlaceholder',
  'itemTemplate',
  'valueTemplate',
  'groupBy',
] as const;

/**
 * Adapted from the enterprise-shell dropdown. Pages still pass `items`,
 * `personMode`, and a TemplateRef `itemTemplate`. Values stay strings.
 */
@Component({
  selector: 'app-sf-dropdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, DropDownListModule, PersonAvatarComponent],
  template: `
    <ejs-dropdownlist
      [dataSource]="view().dataSource"
      [fields]="view().fields"
      [value]="view().value"
      [enabled]="view().enabled"
      [placeholder]="view().placeholder"
      [allowFiltering]="view().allowFiltering"
      filterType="Contains"
      [filterBarPlaceholder]="view().filterBarPlaceholder"
      [showClearButton]="view().showClearButton"
      [enableVirtualization]="view().enableVirtualization"
      [width]="view().width"
      [popupHeight]="view().popupHeight"
      [popupWidth]="view().popupWidth"
      [cssClass]="view().cssClass"
      (change)="onChange($event)"
    >
      @if (itemTemplate(); as tpl) {
        <ng-template #itemTemplate let-data>
          <ng-container *ngTemplateOutlet="tpl; context: { $implicit: data }"></ng-container>
        </ng-template>
      } @else if (personMode()) {
        <ng-template #itemTemplate let-data>
          @if (resolvePersonRow(data); as row) {
            <span class="sf-ddl-person">
              @if (row.showAvatar) {
                <app-person-avatar
                  [personId]="row.personId"
                  [name]="row.name"
                  [avatarUrl]="row.avatarUrl"
                  size="xs"
                  [linkToWorkspace]="false"
                />
              }
              <span class="sf-ddl-person__label">{{ row.label }}</span>
            </span>
          }
        </ng-template>
        <ng-template #valueTemplate let-data>
          @if (resolvePersonRow(data); as row) {
            <span class="sf-ddl-person sf-ddl-person--value">
              @if (row.showAvatar) {
                <app-person-avatar
                  [personId]="row.personId"
                  [name]="row.name"
                  [avatarUrl]="row.avatarUrl"
                  size="xs"
                  [linkToWorkspace]="false"
                />
              }
              <span class="sf-ddl-person__label">{{ row.label }}</span>
            </span>
          }
        </ng-template>
      }
    </ejs-dropdownlist>
  `,
  styles: `
    :host {
      display: inline-block;
      min-width: 0;
    }
  `,
})
export class SfDropdownComponent {
  private readonly scorecard = inject(ScorecardService);
  private readonly control = viewChild(DropDownListComponent);

  readonly items = input<object[] | string[]>([]);
  /** Template pages use `data`. Scorecard pages keep `items`. */
  readonly data = input<object[] | string[] | undefined>(undefined);
  readonly fields = input<FieldSettingsModel>({ text: 'text', value: 'value' });
  readonly value = input<string | number | null>('');
  readonly placeholder = input<string>('เลือก...');
  readonly allowFiltering = input<boolean>(false);
  readonly filterBarPlaceholder = input<string>('ค้นหา...');
  readonly showClearButton = input<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly width = input<string>('100%');
  readonly popupWidth = input<string>('100%');
  readonly cssClass = input<string>('');
  /** แสดงรูปโปรไฟล์พนักงานในทั้งรายการตัวเลือกและช่องค่าที่เลือกเป็นมาตรฐานเดียวกัน */
  readonly personMode = input<boolean>(false);
  readonly groupBy = input<string | undefined>(undefined);
  /** Custom row. Pass an `ng-template` ref. Unset keeps the default item text. */
  readonly itemTemplate = input<TemplateRef<{ $implicit: unknown }> | null>(null);
  readonly options = input<SfDropdownOptions>({});

  readonly valueChange = output<string>();
  readonly rawChange = output<ChangeEventArgs>();

  protected readonly view = computed(() => {
    const options = this.options();
    const pick = <T>(key: string, fallback: T): T => sfOption(options, key, fallback);
    const source = this.data() ?? this.items();
    return {
      dataSource: pick('dataSource', source),
      fields: sfFields(this.fields(), options, this.groupBy()),
      value: pick('value', this.value()),
      placeholder: pick('placeholder', this.placeholder()),
      allowFiltering: pick('allowFiltering', this.allowFiltering()),
      showClearButton: pick('showClearButton', this.showClearButton()),
      enableVirtualization: pick('enableVirtualization', false),
      enabled: pick('enabled', !this.disabled()),
      width: pick('width', this.width()),
      popupHeight: pick('popupHeight', '280px'),
      popupWidth: pick('popupWidth', this.popupWidth()),
      filterBarPlaceholder: pick('filterBarPlaceholder', this.filterBarPlaceholder()),
      cssClass: this.resolvedCssClass(),
    };
  });

  protected readonly resolvedCssClass = computed(() => {
    const base = (this.options().cssClass ?? this.cssClass() ?? '').trim();
    if (!this.personMode()) return base;
    return base ? `${base} sf-ddl-person-host` : 'sf-ddl-person-host';
  });

  private readonly personIndex = computed(() => {
    const byId = new Map<string, Person>();
    const byOpId = new Map<string, Person>();
    for (const p of this.scorecard.people()) {
      byId.set(p.id, p);
      if (p.openprojectUserId != null) {
        byOpId.set(String(p.openprojectUserId), p);
      }
    }
    return { byId, byOpId };
  });

  constructor() {
    effect(() => {
      applySfModel(this.control(), sfModelExtra(this.options(), BOUND));
    });
  }

  protected resolvePersonRow(data: unknown): ResolvedPersonOption | null {
    if (!data || typeof data !== 'object') return null;
    const row = data as Record<string, unknown>;
    const textField = this.view().fields.text || 'text';
    const valueField = this.view().fields.value || 'value';
    const label = String(row[textField] ?? row['text'] ?? '').trim();
    const rawVal = row['personId'] ?? row[valueField] ?? row['value'] ?? '';
    const valStr = String(rawVal ?? '').trim();
    if (!label && !valStr) return null;

    if (NON_PERSON_VALUES.has(valStr.toLowerCase())) {
      return { showAvatar: false, personId: null, name: label, avatarUrl: null, label };
    }

    const { byId, byOpId } = this.personIndex();
    const person = byId.get(valStr) ?? byOpId.get(valStr) ?? null;
    const explicitAvatar = typeof row['avatarUrl'] === 'string' ? row['avatarUrl'] : null;

    return {
      showAvatar: true,
      personId: person?.id ?? null,
      name: person?.nickname || person?.fullName || label,
      avatarUrl: explicitAvatar ?? person?.avatarUrl ?? null,
      label: label || person?.nickname || person?.fullName || valStr,
    };
  }

  protected onChange(event: ChangeEventArgs): void {
    this.rawChange.emit(event);
    this.valueChange.emit(event.value == null ? '' : String(event.value));
  }
}
