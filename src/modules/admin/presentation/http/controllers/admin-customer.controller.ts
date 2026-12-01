import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../../../authorization/require-permissions.decorator';
import { AdminCustomerCommandsService } from '../../../application/admin-customer-commands.service';
import { ADMIN_PERMISSIONS } from '../../../domain/admin-permissions';
import type { CurrentAdminContext } from '../../../domain/admin.types';
import { AdminCustomerRepository } from '../../../infrastructure/admin-customer.repository';
import { CurrentAdmin } from '../../decorators/current-admin.decorator';
import { AdminGuard } from '../../guards/admin.guard';
import {
  AdminCreateCustomerNoteDto,
  AdminCustomerLifecycleDto,
  AdminListQueryDto,
} from '../dto/admin.dto';

@ApiTags('admin-customers')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('admin/customers')
export class AdminCustomerController {
  constructor(
    private readonly customers: AdminCustomerRepository,
    private readonly commands: AdminCustomerCommandsService,
  ) {}

  @Get()
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({
    summary: 'List customers',
    description:
      'Safe CustomerProfile fields + Account phone/status — no OTP/sessions.',
  })
  list(@Query() query: AdminListQueryDto) {
    return this.customers.listCustomers(query);
  }

  @Get(':id')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({
    summary: 'Customer detail',
    description:
      'Includes accountId, accountStatus (Account-wide) and colocated profile flags.',
  })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.getCustomerDetail(id);
  }

  @Get(':id/addresses')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({ summary: 'Customer saved addresses (read-only)' })
  addresses(@Param('id', ParseUUIDPipe) id: string) {
    return this.customers.listAddresses(id);
  }

  @Get(':id/complaints')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({
    summary: 'Customer complaints (Support ticket summaries)',
    description:
      'Tickets where createdByAccountId equals the customer Account. Server-side total + pagination.',
  })
  complaints(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AdminListQueryDto,
  ) {
    return this.customers.listComplaints(id, query);
  }

  @Get(':id/notes')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({
    summary: 'Customer internal notes (Admin-only, newest first)',
  })
  notes(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AdminListQueryDto,
  ) {
    return this.customers.listNotes(id, query);
  }

  @Post(':id/notes')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_NOTES_MANAGE)
  @ApiOperation({
    summary: 'Create a customer internal note',
    description:
      'Author is CurrentAdmin.adminProfileId (never client-supplied). Note + AuditLog commit in one transaction.',
  })
  createNote(
    @CurrentAdmin() admin: CurrentAdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminCreateCustomerNoteDto,
  ) {
    return this.commands.createNote(admin, id, body);
  }

  @Post(':id/suspend')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_SUSPEND)
  @ApiOperation({
    summary: 'Suspend the customer Account (ACTIVE → SUSPENDED)',
    description:
      'Account-wide. Revokes all Sessions in the same transaction. Refused (409) for Accounts shared with an AdminProfile or DISABLED Accounts. Active Orders are unchanged.',
  })
  suspend(
    @CurrentAdmin() admin: CurrentAdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminCustomerLifecycleDto,
  ) {
    return this.commands.suspend(admin, id, body);
  }

  @Post(':id/reactivate')
  @RequirePermissions(ADMIN_PERMISSIONS.CUSTOMERS_SUSPEND)
  @ApiOperation({
    summary: 'Reactivate the customer Account (SUSPENDED → ACTIVE)',
    description:
      'Same guards as suspend. Already-ACTIVE Accounts return alreadyApplied=true without mutation.',
  })
  reactivate(
    @CurrentAdmin() admin: CurrentAdminContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdminCustomerLifecycleDto,
  ) {
    return this.commands.reactivate(admin, id, body);
  }
}
