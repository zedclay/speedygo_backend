import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/database.module';
import { PermissionService } from '../../authorization/permission.service';
import {
  adminInvalidInput,
  adminProfileRequired,
  adminRoleInactive,
} from '../domain/admin.errors';
import type { CurrentAdminContext } from '../domain/admin.types';

function normalizePreferredLocale(raw: unknown): 'fr' | 'ar' {
  return raw === 'ar' ? 'ar' : 'fr';
}

@Injectable()
export class AdminProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionService,
  ) {}

  async resolveCurrentAdmin(
    accountId: string,
    sessionId: string,
  ): Promise<CurrentAdminContext> {
    const db = this.prisma.getDb().orm.public;
    const profile = await db.AdminProfile.where({ accountId }).first();
    if (!profile) {
      throw adminProfileRequired();
    }
    const role = await db.Role.where({ id: profile.roleId }).first();
    if (!role) {
      throw adminProfileRequired('Admin role is missing');
    }
    if (!role.active) {
      throw adminRoleInactive();
    }
    const permissions = await this.permissions.codesForAccount(accountId);
    const preferredLocale = await this.readPreferredLocale(profile.id);
    return {
      adminProfileId: profile.id,
      accountId,
      sessionId,
      displayName: profile.displayName,
      roleId: role.id,
      roleName: role.name,
      permissions,
      preferredLocale,
    };
  }

  async updatePreferredLocale(
    admin: CurrentAdminContext,
    raw: string,
  ): Promise<CurrentAdminContext> {
    if (raw !== 'fr' && raw !== 'ar') {
      throw adminInvalidInput('preferredLocale must be fr or ar');
    }
    const db = this.prisma.getDb();
    const plan = db.raw
      .sql`
        UPDATE admin_profiles
        SET preferred_locale = ${raw},
            updated_at = NOW()
        WHERE id = ${admin.adminProfileId}::uuid
        RETURNING preferred_locale AS preferred_locale
      `
      .returnsRow({
        preferred_locale: 'pg/varchar@1',
      })
      .build();
    let next: 'fr' | 'ar' = 'fr';
    for await (const row of db.runtime().query(plan)) {
      next = normalizePreferredLocale(
        (row as { preferred_locale?: string }).preferred_locale,
      );
    }
    return {
      ...admin,
      preferredLocale: next,
    };
  }

  /**
   * preferred_locale exists on DB + ERD; Prisma contract emit on deployable HEAD
   * still omits the field — read via raw SQL until contract sync.
   */
  private async readPreferredLocale(adminProfileId: string): Promise<'fr' | 'ar'> {
    const db = this.prisma.getDb();
    const plan = db.raw
      .sql`
        SELECT preferred_locale AS preferred_locale
        FROM admin_profiles
        WHERE id = ${adminProfileId}::uuid
        LIMIT 1
      `
      .returnsRow({
        preferred_locale: 'pg/varchar@1',
      })
      .build();
    for await (const row of db.runtime().query(plan)) {
      return normalizePreferredLocale(
        (row as { preferred_locale?: string }).preferred_locale,
      );
    }
    return 'fr';
  }
}
