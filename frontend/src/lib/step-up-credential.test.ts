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
    expect(createStepUpCredential("mfa", " aaaa-bbbb-cccc-dddd ")).toEqual({
      code: "AAAA-BBBB-CCCC-DDDD",
    });
    expect(createStepUpCredential("mfa", "AAAA-BBBB-CCCC")).toBeNull();
    expect(createStepUpCredential("mfa", "AAAA-BBBB-CCCC-DDDG")).toBeNull();
  });

  it("keeps a recovery-shaped value in the password contract when password is chosen", () => {
    expect(
      createStepUpCredential("password", "AAAA-BBBB-CCCC-DDDD"),
    ).toEqual({ password: "AAAA-BBBB-CCCC-DDDD" });
  });

  it("rejects blank credentials without changing a password value", () => {
    expect(createStepUpCredential("password", "  ")).toBeNull();
    expect(createStepUpCredential("mfa", "  ")).toBeNull();
  });
});
