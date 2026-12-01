import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedPrincipal } from '../../../auth/domain/auth.types';
import { CurrentPrincipal } from '../../../auth/presentation/http/decorators/current-principal.decorator';
import { CUSTOMER_ERROR_CODES } from '../../../customers/domain/customer.errors';
import { ORDER_ERROR_CODES } from '../../../orders/domain/order.errors';
import { DeliveryService } from '../../application/delivery.service';
import { DeliveryProofService } from '../../application/delivery-proof.service';
import { DELIVERY_ERROR_CODES } from '../../domain/delivery.errors';
import { DELIVERY_PROOF_ERROR_CODES } from '../../domain/delivery-proof.errors';
import { CustomerDeliveryResponseDto } from './dto/delivery-response.dto';
import { CustomerDeliveryProofResponseDto } from './dto/delivery-proof-response.dto';

@ApiTags('customer-delivery')
@ApiBearerAuth()
@Controller('customer/orders/:orderId/delivery')
export class CustomerDeliveryController {
  constructor(
    private readonly deliveries: DeliveryService,
    private readonly deliveryProofs: DeliveryProofService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Get Delivery for an owned Customer Order',
    description: [
      'Returns the Delivery linked to the Order if it exists. Foreign Orders return ORDER_NOT_FOUND. Owned Order without Delivery returns DELIVERY_NOT_FOUND (expected after Merchant READY until Driver Matching starts).',
      'Dropoff is OrderDeliveryAddressSnapshot, not the live Customer Address. Pickup is live MerchantBranch data (no phone). SEARCHING_DRIVER with assignedDriverId null is readable before Driver Assignment.',
      'Does not expose Merchant commission, driver remuneration, SpeedyGo share, or Customer auth identifiers. Reads never mutate Delivery.',
      'There is no public Delivery create or PATCH status endpoint. Delivery creation is internal Driver Matching orchestration only.',
    ].join(' '),
  })
  @ApiOkResponse({ type: CustomerDeliveryResponseDto })
  @ApiResponse({
    status: 404,
    description: [
      CUSTOMER_ERROR_CODES.CUSTOMER_PROFILE_NOT_FOUND,
      ORDER_ERROR_CODES.ORDER_NOT_FOUND,
      DELIVERY_ERROR_CODES.DELIVERY_NOT_FOUND,
    ].join(' or '),
  })
  get(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.deliveries.getCustomerDelivery(principal.accountId, orderId);
  }

  // ---------------------------------------------------------------------------
  // CU036 Delivery Proof (Customer→Driver PIN)
  // ---------------------------------------------------------------------------

  @Get('proof')
  @ApiOperation({
    summary: 'Get or issue a Customer delivery proof code (CU036)',
    description: [
      'Returns the existing PENDING 4-digit delivery proof code for the current Driver assignment, or issues a new one.',
      'Eligible only when Delivery is at least PICKED_UP (IN_TRANSIT / ARRIVED_CUSTOMER).',
      'The code is shown only to the owning Customer. Never included in Driver tracking DTOs or sockets.',
      'Idempotent: calling again returns the same code until regenerate is called or expiry.',
      'Legacy orders without a proof (pre-CU036) will issue a fresh one on first GET.',
    ].join(' '),
  })
  @ApiOkResponse({ type: CustomerDeliveryProofResponseDto })
  @ApiResponse({
    status: 409,
    description: DELIVERY_PROOF_ERROR_CODES.DELIVERY_PROOF_INVALID_STATE,
  })
  getOrIssueProof(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.deliveryProofs.getOrIssueForCustomer(
      principal.accountId,
      orderId,
    );
  }

  @Post('proof/regenerate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Regenerate the Customer delivery proof code',
    description: [
      'Invalidates the existing pending proof (if any) and issues a new 4-digit code.',
      'The new code has a fresh 30-minute expiry bound to the current assignment.',
      'Warn the Customer in the UI that sharing the previous code will no longer work.',
    ].join(' '),
  })
  @ApiOkResponse({ type: CustomerDeliveryProofResponseDto })
  regenerateProof(
    @CurrentPrincipal() principal: AuthenticatedPrincipal,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.deliveryProofs.regenerateForCustomer(
      principal.accountId,
      orderId,
    );
  }
}
