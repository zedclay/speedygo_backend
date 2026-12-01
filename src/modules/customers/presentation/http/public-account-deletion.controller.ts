import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../../auth/presentation/http/decorators/public.decorator';
import { clientIp } from '../../../auth/presentation/http/request-ip';
import { CustomerAccountDeletionService } from '../../application/customer-account-deletion.service';
import {
  CustomerAccountDeletionResponseDto,
  PublicAccountDeletionConfirmDto,
  PublicAccountDeletionRequestDto,
} from './dto/customer-account-deletion.dto';

/**
 * Public SpeedyGo account-deletion surface for Google Play Data safety and
 * users who cannot use the Customer app. Same deletion workflow as in-app.
 */
@ApiTags('public-account-deletion')
@Controller('public/account-deletion')
export class PublicAccountDeletionController {
  constructor(private readonly deletions: CustomerAccountDeletionService) {}

  @Public()
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @ApiOperation({
    summary: 'Public SpeedyGo account deletion page (HTML)',
    description:
      'Identifies SpeedyGo Customer. Submit a verified SMS OTP request without installing the app.',
  })
  page(): string {
    return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SpeedyGo — Supprimer mon compte</title>
  <style>
    :root { color-scheme: light; --ink:#14213d; --accent:#e63946; --bg:#f7f4ef; --card:#fff; }
    body { margin:0; font-family:"Segoe UI",Tahoma,sans-serif; background:linear-gradient(160deg,#f7f4ef,#e8eef5); color:var(--ink); }
    main { max-width:32rem; margin:0 auto; padding:2rem 1.25rem 3rem; }
    h1 { font-size:1.75rem; margin:0 0 .5rem; }
    .brand { font-weight:800; letter-spacing:.02em; }
    p { line-height:1.45; }
    .card { background:var(--card); border-radius:16px; padding:1.25rem; box-shadow:0 10px 30px rgba(20,33,61,.08); }
    label { display:block; font-size:.85rem; margin:.75rem 0 .35rem; }
    input { width:100%; box-sizing:border-box; padding:.7rem .8rem; border:1px solid #cfd6e0; border-radius:10px; font-size:1rem; }
    button { margin-top:1rem; width:100%; border:0; border-radius:10px; padding:.85rem 1rem; background:var(--accent); color:#fff; font-weight:700; cursor:pointer; }
    button.secondary { background:#14213d; }
    .note { font-size:.85rem; color:#445; margin-top:1rem; }
    [dir=rtl] { text-align:right; }
    #status { margin-top:1rem; white-space:pre-wrap; }
  </style>
</head>
<body>
  <main>
    <p class="brand">SpeedyGo</p>
    <h1>Supprimer mon compte client</h1>
    <p>Application <strong>SpeedyGo Customer</strong>. Demande vérifiée par SMS. Sans installation de l’application.</p>
    <div class="card" id="fr">
      <label for="phone">Numéro algérien</label>
      <input id="phone" inputmode="tel" autocomplete="tel" placeholder="0550…" />
      <button type="button" id="request">Recevoir le code SMS</button>
      <label for="code">Code reçu</label>
      <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" />
      <button type="button" class="secondary" id="confirm">Confirmer la suppression</button>
      <p class="note">Les commandes et écritures financières restent conservées sous une identité anonymisée. Les sessions et jetons push sont révoqués.</p>
      <p class="note" dir="rtl" lang="ar">حذف حساب زبون SpeedyGo عبر رمز SMS. تُحفظ الطلبات والسجلات المالية بهوية مجهولة.</p>
      <div id="status" role="status"></div>
    </div>
  </main>
  <script>
    const statusEl = document.getElementById('status');
    const base = window.location.pathname.replace(/\\/$/, '');
    function setStatus(text) { statusEl.textContent = text; }
    document.getElementById('request').onclick = async () => {
      const identifier = document.getElementById('phone').value.trim();
      setStatus('Envoi…');
      try {
        const res = await fetch(base + '/request', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-speedygo-app': 'CUSTOMER' },
          body: JSON.stringify({ channel: 'PHONE', identifier })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || body.code || ('HTTP ' + res.status));
        setStatus('Code envoyé. Vérifiez votre téléphone.');
      } catch (e) { setStatus(String(e.message || e)); }
    };
    document.getElementById('confirm').onclick = async () => {
      const identifier = document.getElementById('phone').value.trim();
      const code = document.getElementById('code').value.trim();
      setStatus('Suppression…');
      try {
        const res = await fetch(base + '/confirm', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-speedygo-app': 'CUSTOMER' },
          body: JSON.stringify({ channel: 'PHONE', identifier, code })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || body.code || ('HTTP ' + res.status));
        setStatus(JSON.stringify(body, null, 2));
      } catch (e) { setStatus(String(e.message || e)); }
    };
  </script>
</body>
</html>`;
  }

  @Public()
  @Post('request')
  @HttpCode(200)
  @ApiOperation({ summary: 'Request SMS OTP for public account deletion' })
  request(@Req() request: Request, @Body() body: PublicAccountDeletionRequestDto) {
    return this.deletions.requestPublicDeletionOtp({
      channel: body.channel,
      identifier: body.identifier,
      ip: clientIp(request),
    });
  }

  @Public()
  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm public account deletion with SMS OTP' })
  @ApiOkResponse({ type: CustomerAccountDeletionResponseDto })
  confirm(
    @Req() request: Request,
    @Body() body: PublicAccountDeletionConfirmDto,
  ) {
    return this.deletions.confirmPublicDeletion({
      channel: body.channel,
      identifier: body.identifier,
      code: body.code,
      ip: clientIp(request),
    });
  }
}
