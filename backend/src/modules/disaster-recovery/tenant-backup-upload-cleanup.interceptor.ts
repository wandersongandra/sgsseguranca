import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { defer, Observable } from 'rxjs';
import { cleanupUploadedTempFile } from '../../shared/interceptors/file-upload.interceptor';

type UploadRequest = {
  file?: Express.Multer.File;
};

@Injectable()
export class TenantBackupUploadCleanupInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<UploadRequest>();
    let cleanupPromise: Promise<void> | undefined;

    const cleanup = () => {
      cleanupPromise ??= cleanupUploadedTempFile(request.file).catch(
        () => undefined,
      );
      return cleanupPromise;
    };

    return new Observable((subscriber) => {
      const subscription = defer(() => next.handle()).subscribe({
        next: (value) => subscriber.next(value),
        error: (error: unknown) => {
          void cleanup().then(() => subscriber.error(error));
        },
        complete: () => {
          void cleanup().then(() => subscriber.complete());
        },
      });

      return () => {
        subscription.unsubscribe();
      };
    });
  }
}
