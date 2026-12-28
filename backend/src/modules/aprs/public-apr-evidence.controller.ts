import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Public } from '../../shared/decorators/public.decorator';
import { AprsService } from './aprs.service';
import { Throttle } from '@nestjs/throttler';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';

const SHA256_RE = /^[a-f0-9]{64}$/i;

@Public()
@Controller('public/evidence')
export class PublicAprEvidenceController {
  constructor(private readonly aprsService: AprsService) {}

  @Get('verify')
  @Throttle({
    default: {
      limit: getPublicValidationThrottleLimit(),
      ttl: getPublicValidationThrottleTtlMs(),
    },
  })
  verify(@Query('hash') hash: string) {
    if (!SHA256_RE.test(String(hash ?? '').trim())) {
      throw new BadRequestException(
        'hash deve ser um SHA-256 hexadecimal válido (64 caracteres).',
      );
    }
    return this.aprsService.verifyEvidenceByHashPublic(hash);
  }
}
