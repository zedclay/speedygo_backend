import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Min,
} from 'class-validator';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * CU036 — Optional body for POST driver/deliveries/current/complete-delivery.
 * Required fields become mandatory when the server indicates a pending proof exists.
 */
export class CompleteDeliveryDto {
  @ApiPropertyOptional({
    example: '7391',
    description:
      'Required when a PENDING delivery proof exists for the current assignment. ' +
      'Absent for legacy deliveries that were created before CU036.',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @Matches(/^\d{4}$/)
  deliveryCode?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  assignmentId?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  assignmentVersion?: number;
}
