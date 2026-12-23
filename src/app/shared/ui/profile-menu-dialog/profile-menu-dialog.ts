import { ChangeDetectionStrategy, Component, ElementRef, effect, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Sidebar profile → small dialog of account actions (workspace, privacy, log out). */
@Component({
  selector: 'app-profile-menu-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './profile-menu-dialog.html',
  styleUrl: './profile-menu-dialog.scss',
  host: { '(document:keydown.escape)': 'open() && closed.emit()' },
})
export class ProfileMenuDialogComponent {
  readonly open = input(false);
  readonly name = input('');
  readonly subtitle = input('');
  readonly team = input('');
  readonly avatarUrl = input<string | null>(null);
  readonly initials = input('');
  readonly version = input('');

  readonly closed = output<void>();
  readonly openWorkspace = output<void>();
  readonly logout = output<void>();

  private readonly first = viewChild<ElementRef<HTMLElement>>('first');

  constructor() {
    effect(() => {
      if (this.open()) queueMicrotask(() => this.first()?.nativeElement.focus());
    });
  }

  protected act(kind: 'workspace' | 'logout' | 'link'): void {
    if (kind === 'workspace') this.openWorkspace.emit();
    if (kind === 'logout') this.logout.emit();
    this.closed.emit();
  }
}
