import { createStepUpCredential } from "./step-up-credential";

describe("createStepUpCredential", () => {
  it("keeps numeric passwords in the password contract", () => {
    expect(createStepUpCredential("password", "12345678")).toEqual({
      password: "12345678",
    });
  });

  it("preserves password whitespace", () => {
    expect(
      createStepUpCredential("password", "  test-only-password  "),
    ).toEqual({ password: "  test-only-password  " });
  });

  it("normalizes and validates an explicitly selected MFA code", () => {
    expect(createStepUpCredential("mfa", " 012345 ")).toEqual({
      code: "012345",
    });
    expect(createStepUpCredential("mfa", "not-a-code")).toBeNull();
  });

  it("accepts an MFA recovery code as a code, in upper case", () => {
    expect(createStepUpCredential("mfa", " 0a1b-2c3d-4e5f-6789 ")).toEqual({
      code: "0A1B-2C3D-4E5F-6789",
    });
    expect(createStepUpCredential("mfa", "0A1B-2C3D-4E5F")).toBeNull();
    expect(createStepUpCredential("mfa", "0A1B-2C3D-4E5F-678G")).toBeNull();
  });

  it("keeps a recovery-shaped value in the password contract when password is chosen", () => {
    expect(
      createStepUpCredential("password", "0A1B-2C3D-4E5F-6789"),
    ).toEqual({ password: "0A1B-2C3D-4E5F-6789" });
  });

  it("rejects blank credentials without changing a password value", () => {
    expect(createStepUpCredential("password", "  ")).toBeNull();
    expect(createStepUpCredential("mfa", "  ")).toBeNull();
  });
});
