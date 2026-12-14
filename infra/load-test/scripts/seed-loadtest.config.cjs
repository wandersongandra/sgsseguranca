const { randomBytes } = require("node:crypto");

const TEST_ENVIRONMENTS = new Set(["development", "test"]);

function optionalSyntheticUser(env, prefix) {
  const cpf = String(env[`${prefix}_CPF`] || "").replace(/\D/g, "");
  const password = String(env[`${prefix}_PASSWORD`] || "");
  if (!cpf && !password) return null;
  if (cpf.length !== 11 || !password) {
    throw new Error("optional synthetic user credentials are incomplete");
  }
  return { cpf, password };
}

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
    tstA: optionalSyntheticUser(env, "LOADTEST_TST_A"),
    workerA: optionalSyntheticUser(env, "LOADTEST_WORKER_A"),
    tstB: optionalSyntheticUser(env, "LOADTEST_TST_B"),
    workerB: optionalSyntheticUser(env, "LOADTEST_WORKER_B"),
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

  const optionalCpfs = [
    profile.tstA,
    profile.workerA,
    profile.tstB,
    profile.workerB,
  ]
    .filter(Boolean)
    .map((user) => user.cpf);
  if (
    new Set([profile.companyTwoCpf, profile.collaboratorCpf, ...optionalCpfs])
      .size !==
    2 + optionalCpfs.length
  ) {
    throw new Error("synthetic user CPFs must be unique");
  }

  return profile;
}

module.exports = { resolveSyntheticSeedProfile };
