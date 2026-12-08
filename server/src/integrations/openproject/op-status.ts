import { idFromHref } from './openproject.mapper';

interface StatusSchemaField {
  _embedded?: { allowedValues?: Array<{ id?: number }> };
  _links?: { allowedValues?: Array<{ href?: string }> };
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
