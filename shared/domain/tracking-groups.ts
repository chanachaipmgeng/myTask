/**
 * myProject user groups (e.g. RD-FrontEnd) used as a "follow these people" filter.
 * A group only narrows the people a viewer already sees: it never grants access to anyone.
 */
export interface TrackingGroup {
  /** master_groups.id */
  id: string;
  name: string;
  /** Members the viewer can see (active people only). */
  personIds: string[];
}

/**
 * Keeps each group's members the viewer may see (null = everyone) and drops groups left empty.
 * Sorted by name so the list reads the same for everyone.
 */
export function visibleTrackingGroups(
  groups: readonly { id: string; name: string; personIds: readonly string[] }[],
  visiblePersonIds: ReadonlySet<string> | null,
): TrackingGroup[] {
  return groups
    .map((g) => ({
      id: g.id,
      name: g.name,
      personIds: [...new Set(g.personIds)].filter((id) => !visiblePersonIds || visiblePersonIds.has(id)).sort(),
    }))
    .filter((g) => g.personIds.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The group whose members are exactly the selection, so the filter can show its name. */
export function trackingGroupMatching(
  groups: readonly TrackingGroup[],
  selectedIds: readonly string[],
): TrackingGroup | null {
  if (selectedIds.length === 0) return null;
  const picked = new Set(selectedIds);
  return groups.find((g) => g.personIds.length === picked.size && g.personIds.every((id) => picked.has(id))) ?? null;
}
