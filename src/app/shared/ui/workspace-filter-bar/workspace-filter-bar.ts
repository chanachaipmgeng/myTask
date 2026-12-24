import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  NgZone,
  afterNextRender,
  effect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { effectiveRole } from '../../../core/admin-settings';
import { PageFilterProfile, profileHas, type OrgFilterKey } from '../../../core/page-filter-profile';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { TicketBrowseBridge } from '../../../core/ticket-browse-bridge';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfDatePickerComponent } from '../../sf/sf-datepicker/sf-datepicker';
import { SfDropdownComponent } from '../../sf/sf-dropdown/sf-dropdown';
import { SfMultiSelectComponent } from '../../sf/sf-multiselect/sf-multiselect';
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
    SfMultiSelectComponent,
  ],
  templateUrl: './workspace-filter-bar.html',
  styleUrl: './workspace-filter-bar.scss',
  host: {
    class: 'workspace-filter-bar',
    'aria-label': 'ตัวกรองข้อมูลตามสิทธิ์',
    '(click)': '$event.stopPropagation()',
    '[class.is-compact]': 'compact()',
  },
})
export class WorkspaceFilterBarComponent {
  protected readonly workspaceFilter = inject(WorkspaceFilter);
  private readonly browseBridge = inject(TicketBrowseBridge);

  /**
   * One scope at a time: 「เฉพาะฉัน」 ignores the group, so the group picker hides then
   * (unless a group is still set, so it stays visible and clearable). A chosen group
   * already fixes the people, so the track chips only show without one.
   */
  protected readonly showGroup = computed(
    () =>
      this.role() !== 'member' &&
      this.orgOn('team') &&
      (this.browseBridge.state()?.peopleScope() !== 'mine' || this.workspaceFilter.groupFilterValue() !== ''),
  );
  protected readonly showTrack = computed(
    () =>
      this.role() !== 'member' &&
      this.orgOn('track') &&
      (this.workspaceFilter.groupFilterValue() === '' || this.workspaceFilter.track() !== 'All'),
  );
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
    if (on('project') && f.opProjects().length > 0) count++;
    if (on('type') && f.opTypes().length > 0) count++;
    if (on('priority') && f.priorities().length > 0) count++;
    if (on('track') && this.role() !== 'member' && f.track() && f.track() !== 'All') count++;
    return count;
  });

  /**
   * แถบแถวเดียวเสมอ: วางตัวกรองเพิ่มในแถบเมื่อพอที่ · ไม่พอ → พับเข้าปุ่ม「ตัวกรอง」
   * จำความกว้างที่ต้องใช้ตอนวางครบ แล้วกางกลับเมื่อแถบกว้างพอ
   */
  protected readonly compact = signal(false);
  private readonly controls = viewChild<ElementRef<HTMLElement>>('controls');
  private neededWidth = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const zone = inject(NgZone);
    const sub = inject(Router)
      .events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.filterPopoverOpen.set(false));
    destroyRef.onDestroy(() => sub.unsubscribe());
    this.workspaceFilter.loadGroups();

    // ตัวกรองของหน้าเปลี่ยน (หรือสาย/ทีมเปลี่ยนจำนวนชิป) → ลองวางครบแถวใหม่
    effect(() => {
      void this.profile();
      void this.workspaceFilter.trackChipOptions();
      this.neededWidth = 0;
      this.compact.set(false);
      requestAnimationFrame(() => this.measure());
    });

    afterNextRender(() => {
      const el = this.controls()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      zone.runOutsideAngular(() => {
        const ro = new ResizeObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(() => zone.run(() => this.measure()), 60);
        });
        // วัดใหม่ทั้งเมื่อแถบเปลี่ยนขนาด และเมื่อของข้างในกว้างขึ้น/แคบลง (เช่น สลับ「เลือกคน」)
        const observeAll = () => {
          ro.disconnect();
          ro.observe(el);
          for (const child of Array.from(el.querySelectorAll(':scope > *, :scope > .workspace-filter-bar__desktop > *'))) {
            ro.observe(child);
          }
        };
        observeAll();
        const mo = new MutationObserver(() => observeAll());
        mo.observe(el, { childList: true, subtree: true });
        destroyRef.onDestroy(() => {
          clearTimeout(timer);
          ro.disconnect();
          mo.disconnect();
        });
      });
    });
  }

  private measure(): void {
    const el = this.controls()?.nativeElement;
    if (!el || window.matchMedia('(max-width: 640px)').matches) return;
    // ความกว้างของตัวกรองเพิ่ม (วัดตอนวางในแถบ) — ใช้คำนวณว่ากางกลับได้หรือยัง
    const extras = el.querySelector<HTMLElement>('.workspace-filter-bar__extras');
    const widthOf = (node: Element | null) =>
      node ? Array.from(node.children).reduce((sum, c) => sum + (c as HTMLElement).offsetWidth + 10, 0) : 0;
    if (!this.compact()) {
      if (el.scrollWidth > el.clientWidth + 1) {
        this.neededWidth = widthOf(extras);
        this.compact.set(true);
      }
      return;
    }
    // ความกว้างของที่เหลือในแถบ (ไม่นับปุ่ม「ตัวกรอง」) — กล่องแสดงผลแบบ contents ให้นับลูกแทน
    const items: HTMLElement[] = [];
    for (const child of Array.from(el.children) as HTMLElement[]) {
      if (child.classList.contains('filter-popover-anchor')) continue;
      if (getComputedStyle(child).display === 'contents') {
        items.push(...(Array.from(child.children) as HTMLElement[]));
      } else {
        items.push(child);
      }
    }
    const rest = items.reduce((sum, item) => sum + (item.offsetWidth ? item.offsetWidth + 10 : 0), 0);
    if (this.neededWidth > 0 && rest + this.neededWidth <= el.clientWidth) {
      this.compact.set(false);
      requestAnimationFrame(() => this.measure());
    }
  }

  protected orgOn(key: OrgFilterKey): boolean {
    return profileHas(this.profile(), key);
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.filterPopoverOpen()) this.filterPopoverOpen.set(false);
  }

  /** คลิกนอกแถบปิดป็อปโอเวอร์ (เว้นคลิกบน popup ของ Syncfusion ที่อยู่นอก host) */
  @HostListener('document:click', ['$event'])
  protected onOutsideClick(event?: Event): void {
    if (!this.filterPopoverOpen()) return;
    const target = event?.target as HTMLElement | null;
    if (target?.closest('.e-ddl.e-popup, .e-popup-open, .e-multiselect.e-popup')) {
      return;
    }
    this.filterPopoverOpen.set(false);
  }

  /** Open the popover leftward from the button when its 480px would run past the screen edge. */
  protected readonly popoverAlignEnd = signal(false);

  protected toggleFilterPopover(event?: Event): void {
    event?.stopPropagation();
    const anchor = (event?.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    if (anchor && typeof window !== 'undefined') {
      this.popoverAlignEnd.set(anchor.left + Math.min(480, window.innerWidth - 32) > window.innerWidth - 16);
    }
    this.filterPopoverOpen.update((open) => !open);
  }
  protected closeFilterPopover(): void {
    this.filterPopoverOpen.set(false);
  }

  protected onWorkspaceGroup(value: string): void {
    this.workspaceFilter.setGroupFilter(value ?? '');
  }
  protected onWorkspaceProjects(values: string[]): void {
    this.workspaceFilter.setProjects(values);
  }
  protected onWorkspaceTypes(values: string[]): void {
    this.workspaceFilter.setTypes(values);
  }
  protected onWorkspacePriorities(values: string[]): void {
    this.workspaceFilter.setPriorities(values);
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
