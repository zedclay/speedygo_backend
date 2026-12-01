import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Public } from '../../../auth/presentation/http/decorators/public.decorator';
import { PLATFORM_SETTING_KEYS } from '../../domain/settings.registry';
import { SettingsService } from '../../application/settings.service';

class PublicSupportContactResponseDto {
  @ApiProperty({
    description: 'Configured support email, or empty when unset.',
    example: '',
  })
  email!: string;

  @ApiProperty({
    description: 'Configured support phone (E.164 preferred), or empty when unset.',
    example: '',
  })
  phone!: string;
}

/**
 * Guest-readable support contact for login help (C01).
 * Never invents values — empty strings when Admin has not configured them.
 */
@ApiTags('public-support-contact')
@Controller('public/support-contact')
export class PublicSupportContactController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Public SpeedyGo support contact (email/phone)',
    description:
      'Read-only allowlisted PlatformSetting values for signed-out help. Empty when unset. No tickets or private data.',
  })
  @ApiOkResponse({ type: PublicSupportContactResponseDto })
  async get(): Promise<PublicSupportContactResponseDto> {
    const [email, phone] = await Promise.all([
      this.settings.getSetting(PLATFORM_SETTING_KEYS.SUPPORT_CONTACT_EMAIL),
      this.settings.getSetting(PLATFORM_SETTING_KEYS.SUPPORT_CONTACT_PHONE),
    ]);
    return {
      email: typeof email.value === 'string' ? email.value.trim() : '',
      phone: typeof phone.value === 'string' ? phone.value.trim() : '',
    };
  }
}
