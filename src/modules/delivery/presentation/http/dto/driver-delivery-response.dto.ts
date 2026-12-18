import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class DriverCurrentDeliveryResponseDto {
  @ApiProperty()
  assignmentId!: string;

  @ApiProperty()
  deliveryId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty({
    example: 'SG-000123',
    description: 'Short human order reference. Display only; actions use ids.',
  })
  orderReference!: string;

  @ApiProperty()
  deliveryStatus!: string;

  @ApiProperty()
  orderStatus!: string;

  @ApiProperty()
  fulfillmentStatus!: string;

  @ApiProperty()
  assignmentStatus!: string;

  @ApiProperty({ type: [String] })
  allowedActions!: string[];

  @ApiPropertyOptional({ nullable: true, type: String })
  pickedUpAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  arrivedCustomerAt!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  deliveredAt!: string | null;

  @ApiProperty({
    description:
      'CU036: true when a pending Customer receipt PIN is required for complete-delivery',
  })
  deliveryProofRequired!: boolean;

  @ApiProperty({
    description:
      'True when this delivery requires the Merchant pickup code and the Customer delivery code. False for legacy deliveries.',
  })
  handoffProofRequired!: boolean;

  @ApiPropertyOptional({ nullable: true, type: Number })
  pickupLatitude!: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  pickupLongitude!: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  dropoffLatitude!: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  dropoffLongitude!: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  dropoffAddressText!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'COD amount the driver must collect, integer minor units as a decimal string. Null when not COD or already collected.',
  })
  expectedCodAmountMinor!: string | null;
}

export class CurrentDriverDeliveryResponseDto {
  @ApiPropertyOptional({
    type: DriverCurrentDeliveryResponseDto,
    nullable: true,
  })
  delivery!: DriverCurrentDeliveryResponseDto | null;
}
