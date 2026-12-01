import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CART_QUANTITY_MAX } from '../../../domain/cart.policy';

/** C10: normalize empty/whitespace note to null; trim non-empty. */
function normalizeNote(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  }
  return value;
}

export class AddCartItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId!: string;

  @ApiProperty({
    minimum: 1,
    maximum: CART_QUANTITY_MAX,
    description: 'Positive integer. API protection cap is 99.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CART_QUANTITY_MAX)
  quantity!: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Catalog ProductOption ids. Validated against live OptionGroups, then persisted as CartItemOption rows. Client prices are ignored.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  optionIds?: string[];

  /**
   * C10: kitchen/item note for this line. Max 200 chars. Not delivery instructions.
   * Two lines with the same product+options but different notes are kept as separate lines.
   * Send null or omit to have no note. Empty string is normalized to null.
   */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 200,
    description:
      'Kitchen/item note (not delivery instructions). Null or absent = no note.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNote(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  note?: string | null;
}

export class UpdateCartItemDto {
  @ApiProperty({
    minimum: 1,
    maximum: CART_QUANTITY_MAX,
    description: 'Positive integer. API protection cap is 99.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CART_QUANTITY_MAX)
  quantity!: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'When present, replaces the CartItem option selection atomically after full validation. Omit to keep the current selection.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID(undefined, { each: true })
  optionIds?: string[];

  /** C10: undefined = keep current note; null = clear; string = replace. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 200,
    description: 'Update kitchen note. Undefined = keep existing. Null = clear.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNote(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  note?: string | null;
}
