import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/database.module';
import { MatchingService } from '../../matching/application/matching.service';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_TARGET_TYPES,
} from '../domain/admin-audit-actions';
import { adminInvalidInput, adminNotFound } from '../domain/admin.errors';
import type { CurrentAdminContext } from '../domain/admin.types';
import { AdminAuditService } from './admin-audit.service';

const REASON_MAX = 255;

export type AdminAssignOfferView = {
  orderId: string;
  deliveryId: string;
  assignmentId: string;
  driverId: string;
  assignmentStatus: string;
  deliveryStatus: string;
  supersededPreviousOffer: boolean;
};

/**
 * Admin Order Operations v1.0 mutations (assign-offer).
 * Actor identity always from CurrentAdmin — never from body.
 */
@Injectable()
export class AdminOrderCommandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
    private readonly audit: AdminAuditService,
  ) {}

  async assignOffer(
    admin: CurrentAdminContext,
    orderId: string,
    driverId: string,
    reasonRaw: string,
  ): Promise<AdminAssignOfferView> {
    const reason = this.requireReason(reasonRaw);
    const exists = await this.prisma
      .getDb()
      .orm.public.Order.where({ id: orderId })
      .first();
    if (!exists) {
      throw adminNotFound('Order not found');
    }

    const offered = await this.matching.adminCreateOfferForOrder(
      orderId,
      driverId,
    );

    const view: AdminAssignOfferView = {
      orderId,
      deliveryId: offered.deliveryId,
      assignmentId: offered.assignment.id,
      driverId: offered.assignment.driverId,
      assignmentStatus: offered.assignment.status,
      deliveryStatus: offered.deliveryStatus,
      supersededPreviousOffer: offered.supersededPreviousOffer,
    };

    // Offer commits in Matching TX first; AuditLog follows (retry is idempotent
    // when the same driver already holds the open offer).
    await this.prisma.getDb().transaction(async (tx) => {
      await this.audit.recordInTx(tx, {
        adminId: admin.adminProfileId,
        action: ADMIN_AUDIT_ACTIONS.ORDER_ASSIGN_OFFER,
        targetType: ADMIN_AUDIT_TARGET_TYPES.ORDER,
        targetId: orderId,
        afterJson: { ...view, reason },
        sessionId: admin.sessionId,
      });
    });

    return view;
  }

  private requireReason(raw: string): string {
    const trimmed = (raw ?? '').trim();
    if (trimmed.length === 0) {
      throw adminInvalidInput('reason is required');
    }
    if (trimmed.length > REASON_MAX) {
      throw adminInvalidInput(`reason must be at most ${REASON_MAX} characters`);
    }
    for (let i = 0; i < trimmed.length; i += 1) {
      const code = trimmed.charCodeAt(i);
      if (code < 32 || code === 127 || trimmed[i] === '<' || trimmed[i] === '>') {
        throw adminInvalidInput(
          'reason must not contain HTML or control characters',
        );
      }
    }
    return trimmed;
  }
}
