import { Injectable, signal } from '@angular/core';

export type GlobalSearchMode = 'all' | 'tickets' | 'people' | 'projects' | 'menus' | 'live';

/** Opens the ⌘K search dialog from the AppBar, the keyboard or anywhere else. */
@Injectable({ providedIn: 'root' })
export class GlobalSearchService {
  readonly open = signal(false);
  readonly mode = signal<GlobalSearchMode>('all');

  show(mode: GlobalSearchMode = 'all'): void {
    this.mode.set(mode);
    this.open.set(true);
  }

  close(): void {
    this.open.set(false);
  }
}
