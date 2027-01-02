import { BadRequestException } from '@nestjs/common';
import { createGlobalValidationPipe } from '../../../shared/http/request-pipeline';
import { CreatePushSubscriptionDto } from './create-push-subscription.dto';

describe('CreatePushSubscriptionDto', () => {
  const pipe = createGlobalValidationPipe();
  const subscribe = (endpoint: string, keys: object = validKeys) =>
    pipe.transform(
      { endpoint, expirationTime: null, keys },
      { type: 'body', metatype: CreatePushSubscriptionDto },
    );
  const validKeys = {
    p256dh: 'B'.repeat(87),
    auth: 'a'.repeat(22),
  };

  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://db5p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/QGuQyavXutnMH',
  ])('aceita o endereço que o navegador gera: %s', async (endpoint) => {
    await expect(subscribe(endpoint)).resolves.toMatchObject({ endpoint });
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://127.0.0.1/interno',
    'https://169.254.169.254/latest/meta-data/',
    'https://api.sgs.internal/admin',
    'https://fcm.googleapis.com.exemplo.com/fcm/send/abc',
    'https://exemplo.com/fcm.googleapis.com/',
    'https://exemplo.com@fcm.googleapis.com/',
    '',
  ])('recusa endereço de fora desses serviços: %s', async (endpoint) => {
    await expect(subscribe(endpoint)).rejects.toThrow(BadRequestException);
  });

  it('recusa chave que não tem o formato do navegador', async () => {
    await expect(
      subscribe('https://fcm.googleapis.com/fcm/send/abc', {
        p256dh: '<script>',
        auth: 'x',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
