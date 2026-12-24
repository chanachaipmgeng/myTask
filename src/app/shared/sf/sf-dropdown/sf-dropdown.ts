import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, TemplateRef, computed, inject, input, output } from '@angular/core';
import { ChangeEventArgs, DropDownListModule, FieldSettingsModel } from '@syncfusion/ej2-angular-dropdowns';
import { Person } from '../../../core/models';
import { ScorecardService } from '../../../core/scorecard.service';
import { PersonAvatarComponent } from '../../ui/person-avatar/person-avatar';

const NON_PERSON_VALUES = new Set(['', '__unassigned__', '__none__', 'all', 'none', 'unassigned']);

interface ResolvedPersonOption {
  showAvatar: boolean;
  personId: string | null;
  name: string;
  avatarUrl: string | null;
  label: string;
}

export interface SfDropdownOptions {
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

@Component({
  selector: 'app-sf-dropdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, DropDownListModule, PersonAvatarComponent],
  template: `
    <ejs-dropdownlist
      [dataSource]="items()"
      [fields]="resolvedFields()"
      [value]="value()"
      [enabled]="!disabled()"
      [placeholder]="options().placeholder ?? placeholder()"
      [allowFiltering]="options().allowFiltering ?? allowFiltering()"
      filterType="Contains"
      [filterBarPlaceholder]="options().filterBarPlaceholder ?? filterBarPlaceholder()"
      [showClearButton]="options().showClearButton ?? showClearButton()"
      [enableVirtualization]="options().enableVirtualization ?? false"
      [width]="options().width ?? width()"
      [popupHeight]="options().popupHeight ?? '280px'"
      [popupWidth]="options().popupWidth ?? popupWidth()"
      [cssClass]="resolvedCssClass()"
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

  readonly items = input<object[] | string[]>([]);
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
  /** Group header field. Unset leaves the current flat list. */
  readonly groupBy = input<string | undefined>(undefined);
  /** Custom row. Pass an `ng-template` ref. Unset keeps the default item text. */
  readonly itemTemplate = input<TemplateRef<{ $implicit: unknown }> | null>(null);
  readonly options = input<SfDropdownOptions>({});

  protected readonly resolvedFields = computed<FieldSettingsModel>(() => {
    const base = this.fields();
    const groupBy = this.options().groupBy ?? this.groupBy();
    if (!groupBy) return base;
    return { ...base, groupBy };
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

  protected resolvePersonRow(data: unknown): ResolvedPersonOption | null {
    if (!data || typeof data !== 'object') return null;
    const row = data as Record<string, unknown>;
    const textField = this.resolvedFields().text || 'text';
    const valueField = this.resolvedFields().value || 'value';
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

  readonly valueChange = output<string>();
  readonly rawChange = output<ChangeEventArgs>();

  protected onChange(event: ChangeEventArgs): void {
    this.rawChange.emit(event);
    this.valueChange.emit(event.value == null ? '' : String(event.value));
  }
}
