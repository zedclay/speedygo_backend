import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedPrincipal } from '../../../auth/domain/auth.types';
import { CurrentPrincipal } from '../../../auth/presentation/http/decorators/current-principal.decorator';
import { RecipientPresenceService } from '../../application/recipient-presence.service';
import {
  RecipientPresenceLocationUpdateDto,
  RecipientPresenceSnapshotDto,
} from './dto/recipient-presence.dto';

@ApiTags('customer-recipient-presence')
@ApiBearerAuth()
@Controller('customer/orders/:orderId/recipient-presence')
export class CustomerRecipientPresenceController {
  constructor(private readonly presence: RecipientPresenceService) {}

  @Get()
  @ApiOperation({
    summary: 'Bootstrap recipient presence for an owned Order',
    description:
      'Returns IDLE/ACTIVE/LIVE/STALE/ENDED. Coordinates only when LIVE. Does not mutate Delivery.',
  })
  @ApiOkResponse({ type: RecipientPresenceSnapshotDto })
  get(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.presence.snapshotForCustomer(principal.accountId, orderId);
  }

  @Post('start')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start a recipient live-share session',
    description:
      'Eligible when Delivery is PICKED_UP / IN_TRANSIT / ARRIVED_CUSTOMER with an ACCEPTED assignment. Default TTL 15 minutes. Requires fresh consent after reassignment.',
  })
  @ApiOkResponse({ type: RecipientPresenceSnapshotDto })
  start(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.presence.startForCustomer(principal.accountId, orderId);
  }

  @Post('stop')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop the recipient live-share session' })
  @ApiOkResponse({ type: RecipientPresenceSnapshotDto })
  stop(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.presence.stopForCustomer(principal.accountId, orderId);
  }

  @Post('location')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Publish recipient location (HTTP fallback)',
    description:
      'Preferred transport is Socket.IO recipient:location:update. Same validation, server timestamp, and rate limit. Advisory only — never completes delivery.',
  })
  publish(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() body: RecipientPresenceLocationUpdateDto,
  ) {
    return this.presence.publishFromCustomer(principal.accountId, orderId, body);
  }
}
