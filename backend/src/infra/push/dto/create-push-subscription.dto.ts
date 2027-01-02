import { Type } from 'class-transformer';
import {
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * Serviços onde os navegadores recebem notificações. O servidor envia para o
 * endereço gravado: aceitar qualquer um permitiria apontá-lo para a rede
 * interna.
 */
const BROWSER_PUSH_ENDPOINT =
  /^https:\/\/(?:[a-z0-9-]+\.)*(?:fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)\//i;

const BASE64URL_KEY = /^[A-Za-z0-9_-]{20,200}={0,2}$/;

export class PushSubscriptionKeysDto {
  @IsString()
  @Matches(BASE64URL_KEY, { message: 'chave p256dh inválida' })
  p256dh: string;

  @IsString()
  @Matches(BASE64URL_KEY, { message: 'chave auth inválida' })
  auth: string;
}

/** O formato de `PushSubscription.toJSON()` do navegador. */
export class CreatePushSubscriptionDto {
  @IsString()
  @MaxLength(2_048)
  @Matches(BROWSER_PUSH_ENDPOINT, {
    message: 'endpoint não é de um serviço de notificações conhecido',
  })
  endpoint: string;

  @IsNumber()
  @IsOptional()
  expirationTime?: number | null;

  @ValidateNested()
  @Type(() => PushSubscriptionKeysDto)
  keys: PushSubscriptionKeysDto;
}
