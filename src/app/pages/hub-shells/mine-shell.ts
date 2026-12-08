import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';

@Component({
  selector: 'app-mine-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, TabScrollerDirective],
  templateUrl: './hub-shell.html',
  styleUrl: './hub-shell.scss',
})
export class MineShell {
  protected readonly heading = computed(() => 'พื้นที่ของฉัน');
  protected readonly basePath = '/me';
  protected readonly tabs = computed(() => [] as { text: string; path: string; icon: string }[]);
  protected readonly showTabs = computed(() => false);
  protected readonly activePath = computed(() => '');

  protected tabLink(path: string): string[] {
    return path ? [this.basePath, path] : [this.basePath];
  }
}
