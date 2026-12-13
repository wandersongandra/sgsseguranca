const SENSITIVE_ARGUMENT_NAME =
  /^--(?:dbname|db-url|connection-string|conninfo|target-db-url|database-url|[^=]*(?:secret|password|token)[^=]*)$/i;

export function sanitizeCommandDetails(details: string): string {
  return details
    .replace(
      /\b(?:postgres|postgresql):\/\/[^\s"'<>]+/gi,
      '[REDACTED CONNECTION STRING]',
    )
    .replace(
      /\b(authorization|proxy-authorization)\s*[:=]\s*(?:bearer|basic)\s+[^\s,;]+/gi,
      '$1=[REDACTED]',
    )
    .replace(/\b(set-cookie|cookie)\s*[:=]\s*[^\r\n]+/gi, '$1=[REDACTED]')
    .replace(
      /\b([A-Za-z0-9_-]*(?:password|passwd|pwd|secret|token|access[_-]?key|credential|cookie)[A-Za-z0-9_-]*)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1=[REDACTED]',
    )
    .replace(
      /([?&]X-Amz-(?:Credential|Signature|Security-Token)=)[^&\s]+/gi,
      '$1[REDACTED]',
    )
    .slice(-16_384);
}

export function redactCliArg(argument: string): string {
  const separatorIndex = argument.indexOf('=');
  const name =
    separatorIndex >= 0 ? argument.slice(0, separatorIndex) : argument;

  return SENSITIVE_ARGUMENT_NAME.test(name) ? `${name}=[REDACTED]` : argument;
}

export function redactCliArgs(argumentsList: readonly string[]): string[] {
  const redacted: string[] = [];
  let redactNext = false;

  for (const argument of argumentsList) {
    if (redactNext) {
      redacted.push('[REDACTED]');
      redactNext = false;
      continue;
    }

    const separatorIndex = argument.indexOf('=');
    const name =
      separatorIndex >= 0 ? argument.slice(0, separatorIndex) : argument;

    if (!SENSITIVE_ARGUMENT_NAME.test(name)) {
      redacted.push(argument);
      continue;
    }

    redacted.push(
      separatorIndex >= 0 ? `${name}=[REDACTED]` : `${argument}=[REDACTED]`,
    );
    redactNext = separatorIndex < 0;
  }

  return redacted;
}

export function formatCommandFailure(input: {
  command: string;
  args: readonly string[];
  code: number | null;
  details?: string;
}): string {
  const details = input.details
    ? sanitizeCommandDetails(input.details.trim())
    : '';
  return `Command failed: ${input.command} ${redactCliArgs(input.args).join(' ')} (exit ${input.code ?? 'unknown'})${details ? `\n${details}` : ''}`;
}
