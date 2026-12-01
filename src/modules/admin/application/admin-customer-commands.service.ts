import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/database.module';
import { SessionService } from '../../auth/application/session.service';
import { TrackingGateway } from '../../tracking/infrastructure/tracking.gateway';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_TARGET_TYPES,
} from '../domain/admin-audit-actions';
import {
  CUSTOMER_ACCOUNT_STATUS_ACTIVE,
  CUSTOMER_ACCOUNT_STATUS_SUSPENDED,
  normalizeCustomerNoteBody,
  normalizeLifecycleAuditNote,
  parseCustomerNoteCategory,
} from '../domain/admin-customer.policy';
import { adminCustomerAccountConflict } from '../domain/admin.errors';
import type {
  AdminCustomerInternalNoteItem,
  AdminCustomerLifecycleResult,
  CurrentAdminContext,
} from '../domain/admin.types';
import {
  AdminCustomerRepository,
  type AdminCustomerDbClient,
} from '../infrastructure/admin-customer.repository';
import { AdminAuditService } from './admin-audit.service';

type LifecycleDirection = 'suspend' | 'reactivate';

/**
 * Customer Account lifecycle (CUSTOMER_ACCOUNT_LIFECYCLE_ADMIN.md).
 *
 * Mutates Account.status ACTIVE ↔ SUSPENDED (no CustomerProfile status exists).
 * Account row lock + status change + session revoke + AuditLog commit in ONE TX.
 * Redis + Socket.IO cleanup runs after commit (P1-G, same as Merchant/Driver).
 * Active Orders are NOT touched. Shared Admin Accounts are refused so
 * `admins.manage` RBAC rules cannot be bypassed.
 */
@Injectable()
export class AdminCustomerCommandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customers: AdminCustomerRepository,
    private readonly sessions: SessionService,
    private readonly tracking: TrackingGateway,
    private readonly audit: AdminAuditService,
  ) {}

  suspend(
    admin: CurrentAdminContext,
    customerId: string,
    input: { auditNote?: string | null } = {},
  ): Promise<AdminCustomerLifecycleResult> {
    return this.transition(admin, customerId, 'suspend', input.auditNote);
  }

  reactivate(
    admin: CurrentAdminContext,
    customerId: string,
    input: { auditNote?: string | null } = {},
  ): Promise<AdminCustomerLifecycleResult> {
    return this.transition(admin, customerId, 'reactivate', input.auditNote);
  }

  async createNote(
    admin: CurrentAdminContext,
    customerId: string,
    input: { category: string; body: string },
  ): Promise<AdminCustomerInternalNoteItem> {
    const category = parseCustomerNoteCategory(input.category);
    const body = normalizeCustomerNoteBody(input.body);
    return this.prisma
      .getDb()
      .transaction(async (tx: AdminCustomerDbClient) => {
        await this.customers.requireCustomerAccountId(tx, customerId);
        const note = await this.customers.insertNote(tx, {
          customerId,
          admin: {
            adminProfileId: admin.adminProfileId,
            displayName: admin.displayName,
          },
          category,
          body,
        });
        await this.audit.recordInTx(tx, {
          adminId: admin.adminProfileId,
          action: ADMIN_AUDIT_ACTIONS.CUSTOMER_INTERNAL_NOTE,
          targetType: ADMIN_AUDIT_TARGET_TYPES.CUSTOMER,
          targetId: customerId,
          afterJson: {
            noteId: note.id,
            category: note.category,
            bodyLength: body.length,
          },
          sessionId: admin.sessionId,
        });
        return note;
      });
  }

  private async transition(
    admin: CurrentAdminContext,
    customerId: string,
    direction: LifecycleDirection,
    rawAuditNote: string | null | undefined,
  ): Promise<AdminCustomerLifecycleResult> {
    const auditNote = normalizeLifecycleAuditNote(rawAuditNote);
    const committed = await this.prisma
      .getDb()
      .transaction(async (tx: AdminCustomerDbClient) => {
        const accountId = await this.customers.requireCustomerAccountId(
          tx,
          customerId,
        );
        const current = await this.customers.lockAccountStatus(tx, accountId);
        const colocated = await this.customers.colocated(tx, accountId);
        if (colocated.hasAdminProfile) {
          throw adminCustomerAccountConflict(
            'Account is shared with an Admin profile; manage it through Admin RBAC (admins.manage).',
          );
        }
        if (
          current !== CUSTOMER_ACCOUNT_STATUS_ACTIVE &&
          current !== CUSTOMER_ACCOUNT_STATUS_SUSPENDED
        ) {
          throw adminCustomerAccountConflict(
            `Account status ${current} is not manageable from customer routes`,
          );
        }

        const target =
          direction === 'suspend'
            ? CUSTOMER_ACCOUNT_STATUS_SUSPENDED
            : CUSTOMER_ACCOUNT_STATUS_ACTIVE;
        const alreadyApplied = current === target;
        if (!alreadyApplied) {
          await this.customers.setAccountStatus(tx, accountId, target);
        }

        // Leaving ACTIVE (or re-asserting SUSPENDED) always cuts live sessions.
        const revokedSessionIds =
          direction === 'suspend'
            ? await this.sessions.revokeAllSessionsForAccountInTx(tx, accountId)
            : [];

        await this.audit.recordInTx(tx, {
          adminId: admin.adminProfileId,
          action:
            direction === 'suspend'
              ? ADMIN_AUDIT_ACTIONS.CUSTOMER_SUSPEND
              : ADMIN_AUDIT_ACTIONS.CUSTOMER_REACTIVATE,
          targetType: ADMIN_AUDIT_TARGET_TYPES.CUSTOMER,
          targetId: customerId,
          beforeJson: { accountStatus: current },
          afterJson: {
            customerId,
            accountId,
            accountStatus: target,
            alreadyApplied,
            sessionsRevoked: revokedSessionIds.length,
            affectedAccountCount: 1,
            ...(auditNote ? { auditNote } : {}),
          },
          sessionId: admin.sessionId,
        });

        const result: AdminCustomerLifecycleResult = {
          customerId,
          accountId,
          accountStatus: target,
          alreadyApplied,
          sessionsRevoked: revokedSessionIds.length,
          colocated,
        };
        return { result, revokedSessionIds, accountId };
      });

    if (direction === 'suspend') {
      await this.sessions.finalizeSessionRevocations(
        [committed.accountId],
        committed.revokedSessionIds,
      );
      this.tracking.disconnectSessions(committed.revokedSessionIds);
    }
    return committed.result;
  }
}
