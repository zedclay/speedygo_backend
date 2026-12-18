import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN } from '../../../../../common/money/money-minor';

export class DeliveryEventResponseDto {
  @ApiProperty()
  type!: string;

  @ApiProperty()
  occurredAt!: string;

  @ApiProperty({ nullable: true, type: String })
  driverId!: string | null;
}

export class DeliveryPickupResponseDto {
  @ApiProperty()
  merchantBranchId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  addressText!: string;

  @ApiProperty()
  latitude!: number;

  @ApiProperty()
  longitude!: number;
}

export class MerchantDeliveryPickupResponseDto extends DeliveryPickupResponseDto {
  @ApiProperty({
    description: 'Live MerchantBranch.phone. Not an Order snapshot.',
  })
  phone!: string;
}

export class DeliveryDropoffResponseDto {
  @ApiProperty({
    description: 'Authoritative OrderDeliveryAddressSnapshot.addressText',
  })
  addressText!: string;

  @ApiProperty()
  latitude!: number;

  @ApiProperty()
  longitude!: number;

  @ApiProperty({ nullable: true, type: String })
  instructions!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'C02: optional delivery recipient frozen on OrderDeliveryAddressSnapshot (not Account.phone).',
  })
  recipientName!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'C02: optional delivery recipient phone frozen on OrderDeliveryAddressSnapshot (not Account.phone).',
  })
  recipientPhone!: string | null;
}

export class CustomerDeliveryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty({
    description:
      'Order publicReference (sgo_{uuidhex}). Not an authorization credential.',
  })
  publicReference!: string;

  @ApiProperty({
    example: 'SG-000123',
    description: 'Short human order reference. Display only; actions use ids.',
  })
  orderReference!: string;

  @ApiProperty({ example: 'SEARCHING_DRIVER' })
  status!: string;

  @ApiProperty()
  orderStatus!: string;

  @ApiProperty()
  fulfillmentStatus!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Accepted DriverProfile.id when Delivery is DRIVER_ASSIGNED. Null before acceptance. No Driver documents or contact.',
  })
  assignedDriverId!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Set to the server timestamp on first SEARCHING_DRIVER creation. Not rewritten on idempotent retries.',
  })
  driverSearchStartedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  pickedUpAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  estimatedArrivalAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  arrivedCustomerAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  deliveredAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ type: DeliveryPickupResponseDto })
  pickup!: DeliveryPickupResponseDto;

  @ApiProperty({ type: DeliveryDropoffResponseDto })
  dropoff!: DeliveryDropoffResponseDto;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'Customer Delivery Fee from the immutable OrderFinancialSnapshot. Not Merchant revenue.',
    pattern: MONEY_MINOR_NONNEGATIVE_DECIMAL_STRING_PATTERN,
    example: '500',
  })
  deliveryFeeMinor!: string | null;

  @ApiProperty({ type: [DeliveryEventResponseDto] })
  events!: DeliveryEventResponseDto[];
}

export class AssignedDriverVehicleResponseDto {
  @ApiProperty()
  type!: string;

  @ApiProperty()
  plateNumber!: string;
}

export class AssignedDriverResponseDto {
  @ApiProperty()
  driverId!: string;

  @ApiProperty()
  assignmentId!: string;

  @ApiProperty()
  assignmentVersion!: number;

  @ApiProperty()
  displayName!: string;

  @ApiProperty({ nullable: true, type: AssignedDriverVehicleResponseDto })
  vehicle!: AssignedDriverVehicleResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Always null in v1. Account.phone is never shared with Merchants.',
  })
  contactPhone!: null;

  @ApiProperty({
    description: 'Always false in v1 until policy permits Merchant→Driver calls.',
  })
  callAllowed!: false;

  @ApiProperty()
  deliveryStatus!: string;

  @ApiProperty({ nullable: true, type: String })
  arrivedPickupAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  estimatedArrivalAt!: string | null;
}

export class MerchantDeliveryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  publicReference!: string;

  @ApiProperty({
    example: 'SG-000123',
    description: 'Short human order reference. Display only; actions use ids.',
  })
  orderReference!: string;

  @ApiProperty({ example: 'SEARCHING_DRIVER' })
  status!: string;

  @ApiProperty()
  orderStatus!: string;

  @ApiProperty()
  fulfillmentStatus!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Accepted DriverProfile.id when Delivery is DRIVER_ASSIGNED. Null before acceptance.',
  })
  assignedDriverId!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Set to the server timestamp on first SEARCHING_DRIVER creation. Not rewritten on idempotent retries.',
  })
  driverSearchStartedAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  pickedUpAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  estimatedArrivalAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  arrivedCustomerAt!: string | null;

  @ApiProperty({ nullable: true, type: String })
  deliveredAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ type: MerchantDeliveryPickupResponseDto })
  pickup!: MerchantDeliveryPickupResponseDto;

  @ApiProperty({ type: DeliveryDropoffResponseDto })
  dropoff!: DeliveryDropoffResponseDto;

  @ApiProperty({ type: [DeliveryEventResponseDto] })
  events!: DeliveryEventResponseDto[];

  @ApiProperty({
    nullable: true,
    type: AssignedDriverResponseDto,
    description:
      'Operational summary for the current open ACCEPTED assignment. Null when no Driver is assigned.',
  })
  assignedDriver!: AssignedDriverResponseDto | null;
}
