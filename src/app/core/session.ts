import { computed, signal } from '@angular/core';
import { AccessRole, Person } from './models';

export type DbProfile = 'primary' | 'demo';

export interface DbProfileOption {
  id: DbProfile;
  label: string;
  description: string;
}

export interface DbStateInfo {
  active: DbProfile;
  switchable: boolean;
  profiles: DbProfileOption[];
}

export interface SessionUser {
  person: Person;
  access: AccessRole;
}

const sessionUser = signal<SessionUser | null>(null);
const dbState = signal<DbStateInfo>({ active: 'primary', switchable: false, profiles: [] });

export const currentSession = sessionUser.asReadonly();

export const sessionAccess = computed(() => sessionUser()?.access ?? null);

export const activeDbProfile = computed(() => dbState().active);
export const dbSwitchable = computed(() => dbState().switchable);
export const dbProfileOptions = computed(() => dbState().profiles);

export function setDbState(info: DbStateInfo | null | undefined): void {
  if (!info) return;
  dbState.set({
    active: info.active === 'demo' ? 'demo' : 'primary',
    switchable: Boolean(info.switchable),
    profiles: Array.isArray(info.profiles) ? info.profiles : [],
  });
}

export function setSessionUser(person: Person | null, access: AccessRole | null): void {
  if (!person || !access) {
    sessionUser.set(null);
    return;
  }
  sessionUser.set({ person, access });
}
