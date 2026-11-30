import { currentViewer, effectiveRole } from './admin-settings';
import { currentSession } from './session';

/** Lead/admin เปิด workspace ของคนในสิทธิ์ได้ · member เปิดได้เฉพาะของตัวเอง */
export function canOpenPersonWorkspace(personId: string | null | undefined): boolean {
  const id = personId?.trim() ?? '';
  if (!id) return false;
  const role = effectiveRole();
  if (role === 'admin' || role === 'executive' || role === 'manager' || role === 'lead') {
    return true;
  }
  const selfId = currentSession()?.person.id ?? currentViewer().id;
  return id === selfId;
}
