import { ApiProperty } from '@nestjs/swagger';

/** CU036 — Customer-facing delivery proof response. Never exposes codeHash / codeSealed. */
export class CustomerDeliveryProofResponseDto {
  @ApiProperty({
    description:
      'Plaintext 4-digit code the Customer shows to the Driver. ' +
      'Returned only on Customer proof endpoints. Never in Driver tracking DTOs.',
    example: '7391',
  })
  deliveryCode!: string;

  @ApiProperty({ example: 'PENDING' })
  status!: string;

  @ApiProperty({ description: 'ISO 8601 expiry timestamp' })
  expiresAt!: string;

  @ApiProperty({ description: 'Currently assigned Driver assignment id' })
  assignmentId!: string;

  @ApiProperty({ minimum: 1 })
  assignmentVersion!: number;

  @ApiProperty({ minimum: 0 })
  attemptsRemaining!: number;
}
