import { Injectable } from '@nestjs/common';
import {
  PrismaService,
  type SpeedyGoDb,
} from '../../../infrastructure/database/database.module';
import {
  pgNow,
  pgVarchar,
} from '../../../infrastructure/database/pg-values';
import { OtpService } from '../../auth/application/otp.service';
import { SessionService } from '../../auth/application/session.service';
import type { AuthChannel } from '../../auth/domain/auth.types';
import { TrackingGateway } from '../../tracking/infrastructure/tracking.gateway';
import {
  customerAccountDeleteConfirmationRequired,
  customerAccountDeleteForbidden,
  customerProfileNotFound,
} from '../domain/customer.errors';
import {
  CUSTOMER_DELETED_FULL_NAME,
  CUSTOMER_DELETION_PENDING_FULL_NAME,
  buildDeletionResult,
  hasOpenCustomerOrders,
  type CustomerAccountDeletionResult,
} from '../domain/customer-account-deletion.policy';

function orm(client: { orm: SpeedyGoDb['orm'] }) {
  return client.orm.public;
}

type Colocated = {
  hasAdminProfile: boolean;
  hasDriverProfile: boolean;
  hasMerchantMembership: boolean;
};

@Injectable()
export class CustomerAccountDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly tracking: TrackingGateway,
  ) {}

  async deleteAuthenticatedAccount(input: {
    accountId: string;
    code: string;
  }): Promise<CustomerAccountDeletionResult> {
    const code = input.code?.trim() ?? '';
    if (!code) {
      throw customerAccountDeleteConfirmationRequired();
    }
    const account = await orm(this.prisma.getDb())
      .Account.where({ id: input.accountId })
      .first();
    if (!account?.phone) {
      throw customerProfileNotFound();
    }
    // Resolve identity from the authenticated Account only (ignore client phone).
    await this.otp.consume({
      channel: 'PHONE',
      identifier: account.phone,
      purpose: 'AUTHENTICATE',
      code,
    });
    return this.executeDeletion(input.accountId);
  }

  async requestPublicDeletionOtp(input: {
    channel: AuthChannel;
    identifier: string;
    ip: string;
  }): Promise<{ accepted: true }> {
    await this.otp.request({
      channel: input.channel,
      identifier: input.identifier,
      purpose: 'AUTHENTICATE',
      ip: input.ip,
    });
    return { accepted: true };
  }

  async confirmPublicDeletion(input: {
    channel: AuthChannel;
    identifier: string;
    code: string;
    ip: string;
  }): Promise<CustomerAccountDeletionResult> {
    const code = input.code?.trim() ?? '';
    if (!code) {
      throw customerAccountDeleteConfirmationRequired();
    }
    const normalized = await this.otp.consume({
      channel: input.channel,
      identifier: input.identifier,
      purpose: 'AUTHENTICATE',
      code,
    });
    const account = await orm(this.prisma.getDb())
      .Account.where({ phone: pgVarchar<32>(normalized) })
      .first();
    if (!account) {
      // Do not reveal whether the phone exists beyond OTP acceptance.
      throw customerProfileNotFound();
    }
    const profile = await orm(this.prisma.getDb())
      .CustomerProfile.where({ accountId: account.id })
      .first();
    if (!profile) {
      throw customerProfileNotFound();
    }
    return this.executeDeletion(account.id);
  }

  private async executeDeletion(
    accountId: string,
  ): Promise<CustomerAccountDeletionResult> {
    const committed = await this.prisma.getDb().transaction(async (tx) => {
      const account = await orm(tx).Account.where({ id: accountId }).first();
      if (!account) {
        throw customerProfileNotFound();
      }

      const colocated = await this.loadColocated(tx, accountId);
      if (
        colocated.hasAdminProfile ||
        colocated.hasDriverProfile ||
        colocated.hasMerchantMembership
      ) {
        throw customerAccountDeleteForbidden(
          'This Account is shared with Merchant, Driver, or Admin. Contact SpeedyGo support to delete it.',
        );
      }

      const profile = await orm(tx)
        .CustomerProfile.where({ accountId })
        .first();
      if (!profile) {
        throw customerProfileNotFound();
      }

      const orderRows = await orm(tx)
        .Order.where({ customerId: profile.id })
        .select('status')
        .all();
      const openStatuses = orderRows
        .map((row) => String(row.status))
        .filter((status) => !isTerminalSafe(status));
      const openOrderCount = openStatuses.length;
      const pendingOpen = hasOpenCustomerOrders(
        orderRows.map((row) => String(row.status)),
      );

      const alreadyCompleted =
        account.status === 'DISABLED' &&
        (account.phone === null || account.phone === undefined) &&
        profile.fullName === CUSTOMER_DELETED_FULL_NAME;

      if (alreadyCompleted) {
        return {
          result: buildDeletionResult({
            status: 'COMPLETED',
            alreadyApplied: true,
            sessionsRevoked: 0,
            openOrderCount: 0,
          }),
          revokedSessionIds: [] as string[],
          accountId,
        };
      }

      await this.clearEphemeralCustomerData(tx, profile.id, accountId);

      const revokedSessionIds =
        await this.sessions.revokeAllSessionsForAccountInTx(tx, accountId);

      if (pendingOpen) {
        await orm(tx)
          .Account.where({ id: accountId })
          .update({
            status: pgVarchar<64>('DISABLED'),
            updatedAt: pgNow(),
          });
        await orm(tx)
          .CustomerProfile.where({ id: profile.id })
          .update({
            fullName: pgVarchar<255>(CUSTOMER_DELETION_PENDING_FULL_NAME),
            avatarUrl: null,
            updatedAt: pgNow(),
          });
        return {
          result: buildDeletionResult({
            status: 'ACCEPTED_PENDING',
            alreadyApplied: account.status === 'DISABLED',
            sessionsRevoked: revokedSessionIds.length,
            openOrderCount,
          }),
          revokedSessionIds,
          accountId,
        };
      }

      await orm(tx)
        .Account.where({ id: accountId })
        .update({
          status: pgVarchar<64>('DISABLED'),
          phone: null,
          email: null,
          updatedAt: pgNow(),
        });
      await orm(tx)
        .CustomerProfile.where({ id: profile.id })
        .update({
          fullName: pgVarchar<255>(CUSTOMER_DELETED_FULL_NAME),
          avatarUrl: null,
          updatedAt: pgNow(),
        });

      return {
        result: buildDeletionResult({
          status: 'COMPLETED',
          alreadyApplied: false,
          sessionsRevoked: revokedSessionIds.length,
          openOrderCount: 0,
        }),
        revokedSessionIds,
        accountId,
      };
    });

    if (committed.revokedSessionIds.length > 0) {
      await this.sessions.finalizeSessionRevocations(
        [committed.accountId],
        committed.revokedSessionIds,
      );
      this.tracking.disconnectSessions(committed.revokedSessionIds);
    }
    return committed.result;
  }

  private async loadColocated(
    client: { orm: SpeedyGoDb['orm'] },
    accountId: string,
  ): Promise<Colocated> {
    const db = orm(client);
    const [adminRow, driver, member] = await Promise.all([
      db.AdminProfile.where({ accountId }).first(),
      db.DriverProfile.where({ accountId }).first(),
      db.MerchantMember.where({ accountId }).first(),
    ]);
    return {
      hasAdminProfile: Boolean(adminRow),
      hasDriverProfile: Boolean(driver),
      hasMerchantMembership: Boolean(member),
    };
  }

  private async clearEphemeralCustomerData(
    client: { orm: SpeedyGoDb['orm']; query?: (plan: unknown) => unknown },
    customerId: string,
    accountId: string,
  ): Promise<void> {
    const db = orm(client);
    // Favorites: raw SQL (same table as CustomerFavoritesRepository).
    await this.deleteCustomerFavorites(client, customerId);
    const addresses = await db.Address.where({ customerId }).select('id').all();
    for (const row of addresses) {
      await db.Address.where({ id: row.id }).delete();
    }
    const carts = await db.Cart.where({ customerId }).select('id').all();
    for (const cart of carts) {
      const items = await db.CartItem.where({ cartId: cart.id })
        .select('id')
        .all();
      for (const item of items) {
        const opts = await db.CartItemOption.where({ cartItemId: item.id })
          .select('id')
          .all();
        for (const opt of opts) {
          await db.CartItemOption.where({ id: opt.id }).delete();
        }
        await db.CartItem.where({ id: item.id }).delete();
      }
      await db.Cart.where({ id: cart.id }).delete();
    }
    const tokens = await db.DeviceToken.where({ accountId, active: true })
      .select('id')
      .all();
    for (const token of tokens) {
      await db.DeviceToken.where({ id: token.id }).update({
        active: false,
        updatedAt: pgNow(),
      });
    }
  }

  private async deleteCustomerFavorites(
    client: { query?: (plan: unknown) => unknown },
    customerId: string,
  ): Promise<void> {
    const root = this.prisma.getDb();
    if (!root.raw || typeof client.query !== 'function') {
      return;
    }
    const favoritesPlan = root.raw.sql`
      DELETE FROM customer_favorites
      WHERE customer_id = ${customerId}::uuid
      RETURNING id
    `
      .returnsRow({ id: 'pg/uuid@1' })
      .build();
    const result = client.query(favoritesPlan) as unknown;
    if (result && typeof result === 'object' && Symbol.asyncIterator in result) {
      for await (const _row of result as AsyncIterable<unknown>) {
        // drain
      }
    }
  }
}

function isTerminalSafe(status: string): boolean {
  return (
    status === 'COMPLETED' || status === 'CANCELLED' || status === 'FAILED'
  );
}
