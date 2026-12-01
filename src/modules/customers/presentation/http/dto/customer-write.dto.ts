import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CUSTOMER_ADDRESS_TEXT_MAX_LENGTH } from '../../../domain/customer.types';

function trimString(value: unknown): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateCustomerProfileDto {
  @ApiProperty({ example: 'Customer Name', maxLength: 255 })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fullName!: string;
}

export class UpdateCustomerProfileDto {
  @ApiPropertyOptional({ example: 'Customer Name', maxLength: 255 })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fullName?: string;
}

export class CreateCustomerAddressDto {
  @ApiProperty({ example: 'Home', maxLength: 64 })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  label!: string;

  @ApiProperty({ example: 'Example street 1', maxLength: 500 })
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(CUSTOMER_ADDRESS_TEXT_MAX_LENGTH)
  addressText!: string;

  @ApiProperty({ example: 36.75, minimum: -90, maximum: 90 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @ApiProperty({ example: 3.05, minimum: -180, maximum: 180 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @ApiPropertyOptional({
    description:
      'Ignored by the server. The first address is always default. Later addresses never replace the current default; use PUT /addresses/:addressId/default.',
  })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ example: 'Bloc A', maxLength: 64, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  building?: string | null;

  @ApiPropertyOptional({ example: '3', maxLength: 32, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  floor?: string | null;

  @ApiPropertyOptional({ example: 'Entrée B', maxLength: 64, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  entrance?: string | null;

  @ApiPropertyOptional({
    example: 'Près de la mosquée',
    maxLength: 128,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  landmark?: string | null;

  /** C02: optional delivery recipient name (not the account holder name). */
  @ApiPropertyOptional({
    example: 'Marie Dupont',
    maxLength: 100,
    description:
      'Delivery recipient name override. Null or absent = no override. Must not be used to change Account identity.',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  recipientName?: string;

  /** C02: optional delivery recipient phone (not the account auth phone). */
  @ApiPropertyOptional({
    example: '+213551234567',
    maxLength: 32,
    description:
      'Delivery recipient phone override. Must not equal the Account auth phone. Null or absent = no override.',
  })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Matches(/^\+?[0-9]{7,32}$/, {
    message: 'recipientPhone must be digits only (optional leading +)',
  })
  recipientPhone?: string;
}

export class UpdateCustomerAddressDto {
  @ApiPropertyOptional({ example: 'Work', maxLength: 64 })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  label?: string;

  @ApiPropertyOptional({ example: 'Example street 2', maxLength: 500 })
  @IsOptional()
  @Transform(({ value }) => trimString(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(CUSTOMER_ADDRESS_TEXT_MAX_LENGTH)
  addressText?: string;

  @ApiPropertyOptional({ example: 36.76, minimum: -90, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ example: 3.06, minimum: -180, maximum: 180 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  /** undefined = do not change; null = clear; string = set. */
  @ApiPropertyOptional({ example: 'Bloc A', maxLength: 64, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  building?: string | null;

  @ApiPropertyOptional({ example: '3', maxLength: 32, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  floor?: string | null;

  @ApiPropertyOptional({ example: 'Entrée B', maxLength: 64, nullable: true })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  entrance?: string | null;

  @ApiPropertyOptional({
    example: 'Près de la mosquée',
    maxLength: 128,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  landmark?: string | null;

  /** C02: undefined = do not change; null = clear; string = set. */
  @ApiPropertyOptional({
    example: 'Marie Dupont',
    maxLength: 100,
    nullable: true,
    description: 'Set to null to clear the recipient name.',
  })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  recipientName?: string | null;

  /** C02: undefined = do not change; null = clear; string = set. */
  @ApiPropertyOptional({
    example: '+213551234567',
    maxLength: 32,
    nullable: true,
    description: 'Set to null to clear the recipient phone.',
  })
  @IsOptional()
  @Transform(({ value }) => (value === null ? null : trimString(value)))
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  @Matches(/^\+?[0-9]{7,32}$/, {
    message: 'recipientPhone must be digits only (optional leading +)',
  })
  recipientPhone?: string | null;
}
