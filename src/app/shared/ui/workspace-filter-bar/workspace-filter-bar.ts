import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { effectiveRole } from '../../../core/admin-settings';
import { PageFilterProfile, profileHas, type OrgFilterKey } from '../../../core/page-filter-profile';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfDatePickerComponent } from '../../sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { FilterChipsComponent } from '../filter-chips/filter-chips';
import { GlobalPersonFilterComponent } from '../global-person-filter/global-person-filter';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';

/**
 * แถบตัวกรองกลาง (ทีม · ขอบเขตคน · สถานะ · รอบ · ปี · โปรเจกต์ · ชนิดใบงาน · วันที่ · สายงาน)
 * อ่าน/เขียน WorkspaceFilter ตัวเดียวกันทั้งแอป · ตัวไหนแสดงขึ้นกับ `profile` ของหน้า
 * เดสก์ท็อปวางทุกตัวในแถบ · มือถือ (≤640px) รวมไว้ในปุ่ม「ตัวกรอง」
 */
@Component({
  selector: 'app-workspace-filter-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    GlobalPersonFilterComponent,
    FilterChipsComponent,
    PersonAvatarComponent,
    SfButtonComponent,
    SfDatePickerComponent,
    SfDropdownComponent,
  ],
  templateUrl: './workspace-filter-bar.html',
  styleUrl: './workspace-filter-bar.scss',
  host: {
    class: 'workspace-filter-bar',
    'aria-label': 'ตัวกรองข้อมูลตามสิทธิ์',
    '(click)': '$event.stopPropagation()',
  },
})
export class WorkspaceFilterBarComponent {
  protected readonly workspaceFilter = inject(WorkspaceFilter);
  protected readonly role = effectiveRole;

  /** ตัวกรองที่หน้านี้ใช้ (จาก pageFilterProfile) */
  readonly profile = input.required<PageFilterProfile>();
  /** ผู้ใช้ปัจจุบัน — ป้าย「มุมมองของฉัน」ของ Member */
  readonly selfId = input('');
  readonly selfName = input('');

  protected readonly filterPopoverOpen = signal(false);

  protected readonly statusScopeOptions: { text: string; value: string }[] = [
    { text: 'งานเปิดอยู่ (ยังไม่ปิด)', value: 'unclosed' },
    { text: 'งานที่ปิดแล้ว', value: 'closed' },
    { text: 'ทุกสถานะ', value: 'all' },
  ];

  /** จำนวนตัวกรองเพิ่มที่ตั้งไว้ (ป้ายบนปุ่ม「ตัวกรอง」บนมือถือ) */
  protected readonly extraFilterCount = computed(() => {
    const on = (key: OrgFilterKey) => this.orgOn(key);
    const f = this.workspaceFilter;
    let count = 0;
    if (on('status') && f.statusScope() !== 'unclosed') count++;
    if (on('cycle') && f.cycleId()) count++;
    if (on('year') && f.yearCe() != null) count++;
    if (on('dates') && (f.fromDate() || f.toDate())) count++;
    if (on('project') && f.opProject()) count++;
    if (on('type') && f.opType()) count++;
    if (on('track') && this.role() !== 'member' && f.track() && f.track() !== 'All') count++;
    return count;
  });

  constructor() {
    const sub = inject(Router)
      .events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.filterPopoverOpen.set(false));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  protected orgOn(key: OrgFilterKey): boolean {
    return profileHas(this.profile(), key);
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.filterPopoverOpen()) this.filterPopoverOpen.set(false);
  }

  /** คลิกนอกแถบปิดป็อปโอเวอร์ (คลิกในแถบไม่ขึ้นมาถึง document เพราะ host หยุด propagation) */
  @HostListener('document:click')
  protected onOutsideClick(): void {
    if (this.filterPopoverOpen()) this.filterPopoverOpen.set(false);
  }

  protected toggleFilterPopover(event?: Event): void {
    event?.stopPropagation();
    this.filterPopoverOpen.update((open) => !open);
  }
  protected closeFilterPopover(): void {
    this.filterPopoverOpen.set(false);
  }

  protected onWorkspaceTeam(value: string): void {
    this.workspaceFilter.setTeam(value ?? '');
  }
  protected onWorkspaceProject(value: string): void {
    this.workspaceFilter.setProject(value ?? '');
  }
  protected onWorkspaceType(value: string): void {
    this.workspaceFilter.setType(value ?? '');
  }
  protected onWorkspaceTrack(value: string): void {
    this.workspaceFilter.setTrack(value);
  }
  protected onWorkspaceCycle(value: string): void {
    this.workspaceFilter.setCycle(value ?? '');
  }
  protected onWorkspaceYear(value: string): void {
    this.workspaceFilter.setYear(value ?? '');
  }
  protected onWorkspaceFrom(iso: string): void {
    this.workspaceFilter.setFromDate(iso ?? '');
  }
  protected onWorkspaceTo(iso: string): void {
    this.workspaceFilter.setToDate(iso ?? '');
  }
  protected onWorkspaceStatusScope(value: string): void {
    if (value === 'unclosed' || value === 'closed' || value === 'all') {
      this.workspaceFilter.setStatusScope(value);
    }
  }
  protected applySystemCycle(): void {
    this.workspaceFilter.applySystemCycle();
  }
  protected clearWorkspaceFilter(): void {
    this.workspaceFilter.clear();
  }
}
