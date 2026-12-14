import { Injectable, computed, signal } from '@angular/core';

/** Lets any page open the shell's feedback dialog (the dialog itself lives in the app shell). */
@Injectable({ providedIn: 'root' })
export class FeedbackLauncher {
  private readonly handler = signal<((route: string) => void) | null>(null);
  /** False until the shell has bound the dialog. */
  readonly available = computed(() => this.handler() !== null);

  bind(handler: (route: string) => void): void {
    this.handler.set(handler);
  }

  /** Opens the feedback dialog for `route`; returns false when the shell is not ready. */
  open(route: string): boolean {
    const handler = this.handler();
    if (!handler) return false;
    handler(route);
    return true;
  }
}
