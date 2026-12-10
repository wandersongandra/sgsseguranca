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

  it("rejects blank credentials without changing a password value", () => {
    expect(createStepUpCredential("password", "  ")).toBeNull();
    expect(createStepUpCredential("mfa", "  ")).toBeNull();
  });
});
