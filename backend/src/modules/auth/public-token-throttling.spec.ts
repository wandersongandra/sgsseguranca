import { AuthController } from './auth.controller';
import { DocumentDownloadController } from '../document-registry/document-download.controller';
import { TenantLifecycleController } from '../tenant-lifecycle/tenant-lifecycle.controller';

const publicTokenRoutes = [
  [
    'document download',
    DocumentDownloadController.prototype,
    'downloadDocument',
  ],
  ['tenant onboarding view', TenantLifecycleController.prototype, 'getInvite'],
  [
    'tenant onboarding completion',
    TenantLifecycleController.prototype,
    'completeOnboarding',
  ],
  ['login challenge issuance', AuthController.prototype, 'login'],
  ['login MFA verification', AuthController.prototype, 'verifyLoginMfa'],
  [
    'MFA bootstrap activation',
    AuthController.prototype,
    'activateBootstrapMfa',
  ],
  ['password recovery request', AuthController.prototype, 'forgotPassword'],
  ['password recovery completion', AuthController.prototype, 'resetPassword'],
] as const;

function readRouteThrottle(
  prototype: object,
  methodName: string,
  metadataKey: string,
): number {
  const handler: unknown = Object.getOwnPropertyDescriptor(
    prototype,
    methodName,
  )?.value;
  if (typeof handler !== 'function') {
    throw new Error(`Método de rota ausente: ${methodName}`);
  }

  const metadata: unknown = Reflect.getMetadata(metadataKey, handler);
  return typeof metadata === 'number' ? metadata : Number.NaN;
}

describe('public token route throttling', () => {
  it.each(publicTokenRoutes)(
    '%s has a route-level limit and window',
    (_name, prototype, methodName) => {
      expect(
        readRouteThrottle(prototype, methodName, 'THROTTLER:LIMITdefault'),
      ).toBeGreaterThan(0);
      expect(
        readRouteThrottle(prototype, methodName, 'THROTTLER:TTLdefault'),
      ).toBeGreaterThan(0);
    },
  );
});
