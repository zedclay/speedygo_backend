import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export class RecipientPresenceLocationUpdateDto {
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  accuracyMeters?: number | null;
}

export class RecipientPresenceLocationDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  deliveryId!: string;

  @ApiProperty()
  assignmentId!: string;

  @ApiProperty()
  latitude!: number;

  @ApiProperty()
  longitude!: number;

  @ApiProperty()
  recordedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  accuracyMeters!: number | null;
}

export class RecipientPresenceSnapshotDto {
  @ApiProperty()
  orderId!: string;

  @ApiPropertyOptional({ nullable: true })
  deliveryId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  assignmentId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  viewerDriverId!: string | null;

  @ApiProperty({
    enum: ['IDLE', 'ACTIVE', 'LIVE', 'STALE', 'ENDED'],
  })
  status!: string;

  @ApiPropertyOptional({ nullable: true })
  startedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  expiresAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  remainingMs!: number | null;

  @ApiPropertyOptional({ nullable: true })
  endReason!: string | null;

  @ApiPropertyOptional({ type: RecipientPresenceLocationDto, nullable: true })
  location!: RecipientPresenceLocationDto | null;
}
