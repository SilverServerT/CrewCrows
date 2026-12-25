// The environment for programs that run project code or come from others: this
// computer's own, without variables that look like a key, token or login.

const SENSITIVE_ENV_RE =
  /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|COOKIE|CREDENTIAL|AUTH|SESSION)/i;

function envWithoutSecrets() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([key, value]) => value !== undefined && !SENSITIVE_ENV_RE.test(key),
    ),
  );
}

module.exports = { envWithoutSecrets };
