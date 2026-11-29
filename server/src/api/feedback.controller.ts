import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  isFeedbackKind,
  isFeedbackStatus,
  normalizeFeedbackMessage,
  normalizeFeedbackRoute,
} from '../../../shared/domain/feedback';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import {
  getUserFeedback,
  insertUserFeedback,
  listUserFeedback,
  updateUserFeedbackStatus,
} from '../data/feedback.repo';
import { Db } from '../db/db.service';

@Controller('api/feedback')
export class FeedbackController {
  constructor(private readonly db: Db) {}

  /** ทุก role ที่ล็อกอินแล้วส่งได้ — ไม่มีไฟล์แนบ */
  @Post()
  async create(
    @Body() body: { kind?: unknown; message?: unknown; route?: unknown },
    @Req() req: AuthedRequest,
  ) {
    const user = req.authUser;
    if (!user) {
      throw new BadRequestException('กรุณาเข้าสู่ระบบก่อนส่งความเห็น');
    }
    if (!isFeedbackKind(body.kind)) {
      throw new BadRequestException('เลือกชนิดเป็น ปัญหา ข้อเสนอ หรือ คำถาม');
    }
    const message = normalizeFeedbackMessage(body.message);
    if (!message) {
      throw new BadRequestException('พิมพ์ข้อความไม่เกิน 4000 ตัวอักษร');
    }
    const route = normalizeFeedbackRoute(body.route);
    if (!route) {
      throw new BadRequestException('ไม่พบหน้าที่เปิดอยู่');
    }
    const person = user.person;
    const personName = person.fullName?.trim() || person.nickname?.trim() || person.id;
    const feedback = await insertUserFeedback(this.db, {
      id: `fb-${randomUUID()}`,
      kind: body.kind,
      message,
      route,
      personId: person.id,
      personName,
    });
    return { ok: true as const, feedback };
  }

  @Get()
  @Roles('admin')
  async list(@Query('kind') kind?: string, @Query('status') status?: string) {
    if (kind && !isFeedbackKind(kind)) {
      throw new BadRequestException('ชนิดไม่ถูกต้อง');
    }
    if (status && !isFeedbackStatus(status)) {
      throw new BadRequestException('สถานะไม่ถูกต้อง');
    }
    const feedback = await listUserFeedback(this.db, {
      kind: isFeedbackKind(kind) ? kind : null,
      status: isFeedbackStatus(status) ? status : null,
    });
    return { feedback };
  }

  @Patch(':id')
  @Roles('admin')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: { status?: unknown },
    @Req() req: AuthedRequest,
  ) {
    if (!isFeedbackStatus(body.status)) {
      throw new BadRequestException('สถานะไม่ถูกต้อง');
    }
    const current = await getUserFeedback(this.db, id);
    if (!current) {
      throw new NotFoundException('ไม่พบความเห็น');
    }
    if (current.status === body.status) {
      return { ok: true as const, feedback: current };
    }
    const feedback = await updateUserFeedbackStatus(this.db, id, body.status);
    if (!feedback) {
      throw new NotFoundException('ไม่พบความเห็น');
    }
    await this.db.audit(req.authUser?.person.id ?? null, 'feedback.status', id, {
      from: current.status,
      to: body.status,
    });
    return { ok: true as const, feedback };
  }
}
