import { Injectable, inject } from '@angular/core';
import { Ticket } from './models';
import { ApiClient } from './api-client';

/**
 * Runs the Nest OpenProject sync, then reloads tickets from the API.
 * A failed sync throws; there is no offline fallback.
 */
export interface MyProjectPullResult {
  tickets: Ticket[];
  source: 'api';
  sync?: { added: number; updated: number; unchanged: number; errors: string[] };
}

@Injectable({ providedIn: 'root' })
export class MyProjectSyncAdapter {
  private readonly api = inject(ApiClient);

  async pullDetailed(): Promise<MyProjectPullResult> {
    const sync = await this.api.syncOpenProject();
    const bootstrap = await this.api.bootstrap();
    return {
      tickets: bootstrap.tickets,
      source: 'api',
      sync: {
        added: sync.added,
        updated: sync.updated,
        unchanged: sync.unchanged,
        errors: sync.errors,
      },
    };
  }
}
