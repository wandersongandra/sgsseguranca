const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveSyntheticSeedProfile } = require("./seed-loadtest.config.cjs");

test("creates isolated synthetic seed credentials in test mode", () => {
  const profile = resolveSyntheticSeedProfile({ NODE_ENV: "test" });

  assert.equal(profile.companyTwoCpf, "11144477735");
  assert.equal(profile.collaboratorCpf, "12345678909");
  assert.match(profile.companyTwoPassword, /^[A-Za-z0-9_-]{43}$/);
  assert.match(profile.collaboratorPassword, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(profile.companyTwoPassword, profile.collaboratorPassword);
});

test("keeps synthetic credentials mandatory outside development and test", () => {
  assert.throws(
    () => resolveSyntheticSeedProfile({ NODE_ENV: "production" }),
    /synthetic user credentials are missing/,
  );
});

test("uses explicitly supplied synthetic credentials", () => {
  const profile = resolveSyntheticSeedProfile({
    NODE_ENV: "test",
    LOADTEST_COMPANY_TWO_ADMIN_CPF: "52998224725",
    LOADTEST_COMPANY_TWO_ADMIN_PASSWORD: "synthetic-admin-password",
    LOADTEST_COLLABORATOR_CPF: "98765432100",
    LOADTEST_COLLABORATOR_PASSWORD: "synthetic-collaborator-password",
  });

  assert.equal(profile.companyTwoCpf, "52998224725");
  assert.equal(profile.companyTwoPassword, "synthetic-admin-password");
  assert.equal(profile.collaboratorCpf, "98765432100");
  assert.equal(profile.collaboratorPassword, "synthetic-collaborator-password");
});
