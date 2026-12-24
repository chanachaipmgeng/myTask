import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { mapDepartmentToTeam } from '../../../shared/domain/op-team-staging';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { AppSettings } from '../data/types';
import { getSettings, mergeSettings, updateSettingsTransactional } from '../data/settings.repo';
import { Db } from '../db/db.service';

@Controller('api/settings')
export class SettingsController {
  constructor(private readonly db: Db) {}

  @Get()
  async get() {
    return { settings: await getSettings(this.db) };
  }

  @Put()
  @Roles('admin')
  async put(@Body() body: { settings?: Partial<AppSettings> }, @Req() req: AuthedRequest) {
    const actorId = req.authUser?.person.id ?? null;
    let prevOverrides: Record<string, string> = {};
    const saved = await updateSettingsTransactional(
      this.db,
      (current) => {
        prevOverrides = { ...(current.departmentTrackOverrides ?? {}) };
        return mergeSettings({ ...current, ...(body.settings ?? {}) });
      },
      actorId,
    );
    let tracksUpdated = 0;
    if (body.settings?.departmentTrackOverrides !== undefined) {
      const nextOverrides = saved.departmentTrackOverrides ?? {};
      const affected = new Set<string>();
      for (const dept of new Set([...Object.keys(prevOverrides), ...Object.keys(nextOverrides)])) {
        if (prevOverrides[dept] !== nextOverrides[dept]) {
          affected.add(dept);
        }
      }
      if (affected.size > 0) {
        const rows = await this.db.query<{
          id: string;
          track: string;
          department: string | null;
          unit: string | null;
          job_title: string | null;
        }>(
          `SELECT id, track, department, unit, job_title FROM people WHERE trim(department) = ANY($1::text[])`,
          [[...affected]],
        );
        for (const row of rows) {
          const mapped = mapDepartmentToTeam(row.department, row.unit, row.job_title, nextOverrides);
          if (row.track !== mapped.track) {
            await this.db.query(`UPDATE people SET track = $2 WHERE id = $1`, [row.id, mapped.track]);
            tracksUpdated += 1;
          }
        }
      }
    }
    await this.db.audit(actorId, 'settings.update', 'app', tracksUpdated ? { tracksUpdated } : {});
    return { ok: true, settings: saved, tracksUpdated };
  }
}
