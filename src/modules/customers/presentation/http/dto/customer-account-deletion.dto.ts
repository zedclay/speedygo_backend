import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { AUTH_CHANNELS } from '../../../../auth/domain/auth.types';

export class ConfirmCustomerAccountDeletionDto {
  @ApiProperty({
    description:
      'SMS OTP previously requested for this Account phone (AUTHENTICATE purpose).',
    example: '123456',
  })
  @IsString()
  @MinLength(4)
  @MaxLength(8)
  code!: string;
}

export class PublicAccountDeletionRequestDto {
  @ApiProperty({ enum: AUTH_CHANNELS, example: 'PHONE' })
  @IsIn(AUTH_CHANNELS)
  channel!: 'PHONE' | 'EMAIL';

  @ApiProperty({ example: '0550123456' })
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  identifier!: string;
}

export class PublicAccountDeletionConfirmDto {
  @ApiProperty({ enum: AUTH_CHANNELS, example: 'PHONE' })
  @IsIn(AUTH_CHANNELS)
  channel!: 'PHONE' | 'EMAIL';

  @ApiProperty({ example: '0550123456' })
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  identifier!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @MinLength(4)
  @MaxLength(8)
  code!: string;
}

export class CustomerAccountDeletionResponseDto {
  @ApiProperty({ enum: ['COMPLETED', 'ACCEPTED_PENDING'] })
  status!: 'COMPLETED' | 'ACCEPTED_PENDING';

  @ApiProperty({
    description: 'True only when personal data cleanup finished.',
  })
  deleted!: boolean;

  @ApiProperty()
  alreadyApplied!: boolean;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  nextStep!: string | null;

  @ApiProperty()
  retentionNotice!: string;

  @ApiProperty()
  sessionsRevoked!: number;
}
