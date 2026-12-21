import { Injectable, computed, inject, signal } from '@angular/core';
import {
  IntegrationStatusSummary,
  integrationUsable,
  opCreateAvailability,
  opCreateBlockedReason,
} from '../../../shared/domain/integration-status';
import { effectiveRole } from './admin-settings';
import { ApiClient } from './api-client';

/**
 * Connection summary every role can read, so a button that depends on myProject can say
 * up front whether it can work — using the same definition as the integrations page.
 */
@Injectable({ providedIn: 'root' })
export class IntegrationStatusService {
  private readonly api = inject(ApiClient, { optional: true });
  private readonly state = signal<IntegrationStatusSummary | null>(null);
  private pending: Promise<void> | null = null;

  readonly summary = this.state.asReadonly();
  /** `unknown` until the first successful load (offline / mock mode never blocks the user). */
  readonly opCreate = computed(() => opCreateAvailability(this.state()?.openproject));
  readonly opCreateReason = computed(() => opCreateBlockedReason(this.opCreate(), effectiveRole() === 'admin'));

  /** `null` until known. `false` = GitLab is not set up or switched off, so GitLab-only controls have nothing to do. */
  readonly gitlabUsable = computed(() => integrationUsable(this.state()?.gitlab));

  refresh(): Promise<void> {
    if (!this.api) {
      return Promise.resolve();
    }
    this.pending ??= this.api
      .getIntegrationStatus()
      .then((summary) => this.state.set(summary))
      .catch(() => undefined)
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }
}
