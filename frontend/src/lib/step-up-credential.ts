export type StepUpCredentialMethod = "password" | "mfa";

export type StepUpCredentialPayload =
  | { password: string; code?: never }
  | { code: string; password?: never };

/** Código do aplicativo autenticador (TOTP). */
const TOTP_CODE = /^\d{6,8}$/;

/** Código de recuperação do MFA, como a API gera: XXXX-XXXX-XXXX-XXXX (hexadecimal). */
const RECOVERY_CODE = /^[0-9A-F]{4}(?:-[0-9A-F]{4}){3}$/;

/**
 * Monta o corpo do step-up a partir do método que a pessoa escolheu. O método
 * nunca é deduzido do formato do que foi digitado: uma senha só de dígitos
 * seguiria como código, e um código de recuperação seguiria como senha.
 */
export function createStepUpCredential(
  method: StepUpCredentialMethod,
  value: string,
): StepUpCredentialPayload | null {
  if (method === "mfa") {
    const code = value.trim();
    if (TOTP_CODE.test(code)) {
      return { code };
    }
    // A API compara o código de recuperação exatamente como foi gerado, em
    // maiúsculas.
    const recoveryCode = code.toUpperCase();
    return RECOVERY_CODE.test(recoveryCode) ? { code: recoveryCode } : null;
  }

  return value.trim() ? { password: value } : null;
}
