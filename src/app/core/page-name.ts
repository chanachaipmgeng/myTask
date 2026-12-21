import { effectiveRole } from './admin-settings';
import { navCrumb, navLabel } from './navigation';

/**
 * Page header title for the signed-in viewer: the menu name of hub child `childId` (see navigation.ts),
 * so the header always reads the same as the tab and sidebar entry that open the page.
 * Reads a signal — call it from a template or a computed.
 */
export function pageName(childId: string): string {
  return navLabel(childId, effectiveRole());
}

/** Page header breadcrumb「hub > page」with the same names as the sidebar. */
export function pageCrumb(childId: string): string {
  return navCrumb(childId, effectiveRole());
}
