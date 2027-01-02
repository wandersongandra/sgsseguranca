import { IsDateString, IsOptional } from 'class-validator';

export class EditGuardDto {
  /**
   * `updated_at` do documento quando a pessoa começou a editar. O que foi salvo
   * sem conexão chega horas depois, e sem isto apagaria a edição de outra
   * pessoa. Ver `assertNotEditedSince`.
   */
  @IsDateString()
  @IsOptional()
  _conflict_guard_updated_at?: string;
}
