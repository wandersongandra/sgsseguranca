const { randomBytes } = require("node:crypto");

const TEST_ENVIRONMENTS = new Set(["development", "test"]);

function resolveSyntheticSeedProfile(env = process.env) {
  const testEnvironment = TEST_ENVIRONMENTS.has(env.NODE_ENV);
  const profile = {
    companyTwoCpf: String(
      env.LOADTEST_COMPANY_TWO_ADMIN_CPF ||
        (testEnvironment ? "11144477735" : ""),
    ).replace(/\D/g, ""),
    companyTwoPassword:
      String(env.LOADTEST_COMPANY_TWO_ADMIN_PASSWORD || "") ||
      (testEnvironment ? randomBytes(32).toString("base64url") : ""),
    collaboratorCpf: String(
      env.LOADTEST_COLLABORATOR_CPF || (testEnvironment ? "12345678909" : ""),
    ).replace(/\D/g, ""),
    collaboratorPassword:
      String(env.LOADTEST_COLLABORATOR_PASSWORD || "") ||
      (testEnvironment ? randomBytes(32).toString("base64url") : ""),
  };

  if (
    profile.companyTwoCpf.length !== 11 ||
    !profile.companyTwoPassword ||
    profile.collaboratorCpf.length !== 11 ||
    !profile.collaboratorPassword
  ) {
    throw new Error("synthetic user credentials are missing");
  }
  if (profile.companyTwoCpf === profile.collaboratorCpf) {
    throw new Error("synthetic user CPFs must be unique");
  }

  return profile;
}

module.exports = { resolveSyntheticSeedProfile };
