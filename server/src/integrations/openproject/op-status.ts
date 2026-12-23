import type { OpAllowedStatus } from '../../../../shared/domain/ticket-writes';
import { idFromHref } from './openproject.mapper';

interface StatusSchemaField {
  _embedded?: { allowedValues?: Array<{ id?: number; name?: string }> };
  _links?: { allowedValues?: Array<{ href?: string; title?: string }> };
}

/** Statuses the work package may move to next, with their names; empty when the form does not list them. */
export function allowedStatusesFromSchema(schema: Record<string, unknown>): OpAllowedStatus[] {
  const field = schema['status'] as StatusSchemaField | undefined;
  const embedded = (field?._embedded?.allowedValues ?? []).map((v) => ({ id: v.id, name: v.name }));
  const listed = embedded.length
    ? embedded
    : (field?._links?.allowedValues ?? []).map((l) => ({ id: idFromHref(l.href) ?? undefined, name: l.title }));
  return listed.filter((s): s is OpAllowedStatus => typeof s.id === 'number' && typeof s.name === 'string' && s.name !== '');
}

/**
 * Status ids the work package's workflow allows next, read from a `POST /work_packages/:id/form`
 * schema. Null when the schema does not list them (OpenProject then decides on PATCH).
 */
export function allowedStatusIdsFromSchema(schema: Record<string, unknown>): Set<number> | null {
  const field = schema['status'] as StatusSchemaField | undefined;
  if (!field) {
    return null;
  }
  const embedded = field._embedded?.allowedValues;
  if (Array.isArray(embedded) && embedded.length > 0) {
    return new Set(embedded.map((v) => v.id).filter((id): id is number => typeof id === 'number'));
  }
  const links = field._links?.allowedValues;
  if (Array.isArray(links) && links.length > 0) {
    return new Set(
      links.map((l) => idFromHref(l.href)).filter((id): id is number => typeof id === 'number'),
    );
  }
  return null;
}
