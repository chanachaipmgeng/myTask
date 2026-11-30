import { openprojectProjectCatalog } from './admin-settings';

/** คืนคำสั่งเราเตอร์ไปหน้ารายละเอียดโปรเจกต์เมื่อคีย์ตรง id / identifier / ชื่อในแคตตาล็อก */
export function projectDetailCommands(key: string | null | undefined): string[] | null {
  const raw = (key ?? '').trim();
  if (!raw || raw === '—' || raw === 'ไม่มีโปรเจกต์') return null;
  const needle = raw.toLowerCase();
  const hit = openprojectProjectCatalog().find(
    (project) =>
      String(project.id ?? '') === raw ||
      (project.identifier ?? '').toLowerCase() === needle ||
      (project.name ?? '').toLowerCase() === needle,
  );
  const id = hit?.id;
  if (id == null || String(id).trim() === '') return null;
  return ['/org/projects', String(id)];
}
