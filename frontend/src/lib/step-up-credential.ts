export type StepUpCredentialMethod = "password" | "mfa";

export type StepUpCredentialPayload =
  | { password: string; code?: never }
  | { code: string; password?: never };

export function createStepUpCredential(
  method: StepUpCredentialMethod,
  value: string,
): StepUpCredentialPayload | null {
  if (method === "mfa") {
    const code = value.trim();
    return /^\d{6,8}$/.test(code) ? { code } : null;
  }

  return value.trim() ? { password: value } : null;
}
