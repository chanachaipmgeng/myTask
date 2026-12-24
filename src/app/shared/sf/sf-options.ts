import { EffectRef, effect, type Signal } from '@angular/core';
import type { FieldSettingsModel } from '@syncfusion/ej2-angular-dropdowns';
import type { DataManager } from '@syncfusion/ej2-data';

/**
 * Everything a wrapper needs to fold its `options` bag into the Syncfusion control.
 * Read one key: `sfOption` (any object) or `sfPickOption` (typed bag, key checked) and `sfHas`.
 * Apply the rest: `bindSfOptions`, `applyUnboundSfOptions`, `bindUnboundSfOptions`, `watchSfOptions` and
 * `sfPassThrough` write keys the template does not bind; `sfModelExtra` + `applySfModel` do it for model objects.
 */

/**
 * Read `options[key]` when the caller set it, including empty string, false, and null.
 * A missing key or an explicit `undefined` keeps `fallback`.
 * Shared by the AI wrappers (`object` + string key) and the navigation wrappers.
 */
export function sfOption<T>(
  options: object | null | undefined,
  key: string,
  fallback: T,
): T {
  if (options != null && Object.prototype.hasOwnProperty.call(options, key)) {
    const value = (options as Record<string, unknown>)[key];
    if (value !== undefined) return value as T;
  }
  return fallback;
}

/**
 * Copy leftover `options` keys onto the Syncfusion instance after first-class
 * inputs have bound. Pass those input names in `skip`. The template applies
 * the same keys through `sfOption`, so `options` still wins there.
 */
export function bindSfOptions(
  control: Signal<object | undefined>,
  options: Signal<object>,
  skip: readonly string[] = [],
): void {
  const skipped = new Set(['motion', ...skip]);
  effect(() => {
    const target = control();
    if (!target) return;
    const patch = options() as Record<string, unknown>;
    const record = target as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || skipped.has(key)) continue;
      record[key] = value;
    }
  });
}

const BLOCKED = new Set(['dataBind', 'destroy', 'appendTo', 'element', 'motion', 'legend', 'accumulation']);

/**
 * Copies option keys that the template does not already bind.
 * Template bindings stay in charge of `bound` keys. Other keys reach the
 * Syncfusion instance so a caller can set any property without forking the wrapper.
 */
export function applyUnboundSfOptions(
  target: Signal<object | undefined>,
  options: Signal<object | null | undefined>,
  bound: readonly string[],
): EffectRef {
  const skip = new Set<string>([...BLOCKED, ...bound]);
  return effect(() => {
    const component = target();
    const extra = options();
    if (!component || !extra) return;
    const record = extra as Record<string, unknown>;
    const host = component as Record<string, unknown>;
    let dirty = false;
    for (const key of Object.keys(record)) {
      if (skip.has(key)) continue;
      const value = record[key];
      if (value === undefined) continue;
      if (!(key in component)) continue;
      host[key] = value;
      dirty = true;
    }
    if (!dirty) return;
    const bind = host['dataBind'];
    if (typeof bind === 'function') {
      bind.call(component);
    }
  });
}

interface SfPropertyHost {
  setProperties?: (props: object, muteOnChange?: boolean) => void;
  dataBind?: () => void;
  isDestroyed?: boolean;
  element?: HTMLElement;
}

/**
 * Applies Syncfusion properties that the template does not bind.
 * Template bindings stay the source for `bound` keys so options can win there via `sfOption`.
 */
export function bindUnboundSfOptions<T extends object>(
  component: Signal<SfPropertyHost | undefined>,
  options: Signal<Partial<T>>,
  bound: readonly string[],
): void {
  const skip = new Set(bound);
  let applied = new Map<string, unknown>();
  effect(() => {
    const host = component();
    const bag = options();
    if (!host?.setProperties || host.isDestroyed || !host.element) return;
    const next = new Map<string, unknown>();
    for (const key of Object.keys(bag)) {
      if (skip.has(key)) continue;
      const value = (bag as Record<string, unknown>)[key];
      if (value !== undefined) next.set(key, value);
    }
    if (sameMap(applied, next)) return;
    const props: Record<string, unknown> = {};
    for (const [key, value] of next) props[key] = value;
    host.setProperties(props, true);
    if (host.element.isConnected) host.dataBind?.();
    applied = next;
  });
}

function sameMap(left: Map<string, unknown>, right: Map<string, unknown>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of right) {
    if (!Object.is(left.get(key), value)) return false;
  }
  return true;
}

/**
 * Options win over a first-class input when the key is present.
 * Event callbacks stay on wrapper outputs, so functions are not copied through.
 */
export function sfPickOption<T, K extends keyof T>(
  options: Partial<T> | null | undefined,
  key: K,
  fallback: T[K],
): T[K] {
  if (options != null && Object.prototype.hasOwnProperty.call(options, key) && options[key] !== undefined) {
    return options[key] as T[K];
  }
  return fallback;
}

/** Local rows or a DataManager. Pair a DataManager with `query` for remote lists. */
export type SfListData = readonly object[] | readonly string[] | DataManager;

/** Syncfusion component that can take a property bag after it is created. */
export interface SfOptionHost {
  setProperties(props: object, muteOnChange?: boolean): void;
}

export function sfHas(source: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key) && (source as Record<string, unknown>)[key] !== undefined;
}

/** Property bag for Syncfusion keys that are not already bound in the template. Functions are skipped so Angular event emitters stay intact. */
export function sfRest<T extends object>(options: Partial<T>, bound: readonly string[]): Partial<T> {
  const skip = new Set<string>(bound);
  const rest: Partial<T> = {};
  const record = options as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (skip.has(key)) continue;
    const value = record[key];
    if (value === undefined || typeof value === 'function') continue;
    (rest as Record<string, unknown>)[key] = value;
  }
  return rest;
}

/** Call from a constructor. Applies leftover `options` keys onto the Syncfusion component. */
export function watchSfOptions<T extends object>(
  host: Signal<SfOptionHost | undefined>,
  options: Signal<Partial<T>>,
  bound: readonly string[],
): void {
  effect(() => {
    const component = host();
    if (!component) return;
    const rest = sfRest(options(), bound);
    if (Object.keys(rest).length === 0) return;
    component.setProperties(rest, true);
  });
}

const SF_MODEL_EVENTS = new Set([
  'actionBegin',
  'actionComplete',
  'actionFailure',
  'beforeDrop',
  'beforeItemRender',
  'beforeOpen',
  'beforeSelectAll',
  'blur',
  'change',
  'chipSelection',
  'close',
  'closed',
  'created',
  'customValueSelection',
  'customValueSpecifier',
  'dataBound',
  'destroyed',
  'drag',
  'dragStart',
  'drop',
  'filtering',
  'focus',
  'keyPress',
  'open',
  'opened',
  'removed',
  'removing',
  'resizeStart',
  'resizeStop',
  'resizing',
  'select',
  'selectedAll',
  'tagging',
]);

/**
 * Model keys that the template does not bind. Event callbacks are dropped;
 * wrappers expose those as outputs.
 */
export function sfModelExtra(options: object, bound: readonly string[]): Record<string, unknown> {
  const skip = new Set<string>(bound);
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || skip.has(key) || SF_MODEL_EVENTS.has(key)) continue;
    extra[key] = value;
  }
  return extra;
}

export function applySfModel(
  control: { element?: unknown; setProperties?: (prop: object, muteOnChange?: boolean) => void } | undefined,
  extra: object,
): void {
  if (!control?.element || !control.setProperties || Object.keys(extra).length === 0) return;
  control.setProperties(extra);
}

export function sfStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

/** `options.fields` replaces the map. Otherwise groupBy and disabledField fold into it. */
export function sfFields(
  base: FieldSettingsModel,
  options: { fields?: FieldSettingsModel; groupBy?: string; disabledField?: string },
  groupBy?: string,
  disabledField?: string,
): FieldSettingsModel {
  if (options.fields) return options.fields;
  const group = options.groupBy ?? groupBy;
  const disabled = options.disabledField ?? disabledField;
  if (!group && !disabled) return base;
  return {
    ...base,
    ...(group ? { groupBy: group } : {}),
    ...(disabled ? { disabled } : {}),
  };
}

/** Icon CSS such as `e-search` becomes a prepend/append template. Unsafe tokens are dropped. */
export function sfIconTemplate(
  icon: string | undefined,
  template?: unknown,
): string | ((...args: never[]) => unknown) | undefined {
  if (typeof template === 'function' || (typeof template === 'string' && template.length > 0)) {
    return template as string | ((...args: never[]) => unknown);
  }
  if (!icon) return undefined;
  const tokens = icon.split(/\s+/).filter((part) => /^[A-Za-z0-9_-]+$/.test(part));
  if (!tokens.length) return undefined;
  const css = tokens.includes('e-icons') ? tokens.join(' ') : `e-icons ${tokens.join(' ')}`;
  return `<span class="${css}"></span>`;
}

/** Applies the keys of `options` that the template does not bind straight onto a control (see `sfRest`). */
export function sfPassThrough(
  control: SfOptionHost | undefined,
  options: object | null | undefined,
  bound: readonly string[],
): void {
  if (!control || !options) return;
  const rest = sfRest(options, bound);
  if (Object.keys(rest).length > 0) control.setProperties(rest, true);
}

/**
 * Copy option keys that the template does not bind, then ask Syncfusion to refresh.
 * Bound keys are skipped so the template remains the source for those properties.
 */
export function applyUnboundOptions(
  target: { dataBind?: () => void },
  options: object | null | undefined,
  bound: readonly string[],
): void {
  if (!options) return;
  const record = target as unknown as Record<string, unknown>;
  if (record['isDestroyed'] === true) return;
  const skip = new Set(bound);
  const extra = options as Record<string, unknown>;
  let dirty = false;
  for (const key of Object.keys(extra)) {
    const value = extra[key];
    if (value === undefined || skip.has(key) || !(key in record)) continue;
    if (typeof record[key] === 'function' || record[key] === value) continue;
    record[key] = value;
    dirty = true;
  }
  if (!dirty) return;
  try {
    target.dataBind?.();
  } catch {
    // The control can reject a bind that races its first render.
  }
}
