import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedPrincipal } from '../../../auth/domain/auth.types';
import { CurrentPrincipal } from '../../../auth/presentation/http/decorators/current-principal.decorator';
import { RecipientPresenceService } from '../../application/recipient-presence.service';
import { RecipientPresenceSnapshotDto } from './dto/recipient-presence.dto';

@ApiTags('driver-recipient-presence')
@ApiBearerAuth()
@Controller('driver/deliveries/current/recipient-presence')
export class DriverRecipientPresenceController {
  constructor(private readonly presence: RecipientPresenceService) {}

  @Get()
  @ApiOperation({
    summary: 'Bootstrap recipient presence for the current accepted Delivery',
    description:
      'Assigned Driver only. LIVE location is advisory for map handoff. Arrive/COD/proof still use OrderDeliveryAddressSnapshot.',
  })
  @ApiOkResponse({ type: RecipientPresenceSnapshotDto })
  get(@CurrentPrincipal() principal: AuthenticatedPrincipal) {
    return this.presence.snapshotForAssignedDriver(principal.accountId);
  }
}
