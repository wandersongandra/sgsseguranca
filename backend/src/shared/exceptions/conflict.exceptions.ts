import { ConflictException } from '@nestjs/common';

/**
 * 409 que o aplicativo trata pelo código, em `error.code`. A fila do que foi
 * salvo sem conexão depende deles: ver `docs/mobile/offline-capability-matrix.md`.
 */

/** O documento mudou depois de lido. Gravar por cima apagaria o outro trabalho. */
export class VersionConflictException extends ConflictException {
  constructor(message: string) {
    super({ error: 'VERSION_CONFLICT', message });
  }
}

/** Outra operação segura o documento agora. Passa sozinho: é só tentar de novo. */
export class RecordBusyException extends ConflictException {
  constructor(message: string) {
    super({ error: 'RECORD_BUSY', message });
  }
}
