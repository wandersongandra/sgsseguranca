'use strict';

const fs = require('node:fs');

const DETECTORS = [
  {
    category: 'cpf',
    pattern: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g,
  },
  {
    category: 'e-mail',
    pattern: /\b[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,63}\b/gi,
  },
  {
    category: 'jwt',
    pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
  },
  {
    category: 'token',
    pattern:
      /\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|step[_-]?up[_-]?token|validation[_-]?token|invite[_-]?token|signature[_-]?token|authorization|bearer|token)\b\s*(?:=|:)\s*(?:Bearer\s+)?[A-Za-z0-9._~+/=-]{12,}/gi,
  },
  {
    category: 'password',
    pattern:
      /\b(?:password|senha|current[_-]?password|new[_-]?password|admin[_-]?password)\b\s*(?:=|:)\s*["']?[^\s"',}\]]{8,}/gi,
  },
  {
    category: 'password',
    pattern: /\b(?:Password@123|Senha#Errada0)\b/g,
  },
  {
    category: 'health data',
    pattern:
      /\b(?:synthetic[-_ ](?:clinical|health|medical)[-_ ]?result[-_ ]?marker|resultado[-_ ]?(?:cl[ií]nico|m[eé]dico)|laudo[-_ ]?m[eé]dico|audiometria|diagn[oó]stico[-_ ]?ocupacional|restri[cç][aã]o[-_ ]?ocupacional)\b/gi,
  },
  {
    category: 'synthetic full name',
    pattern:
      /\b(?:Administradora Sint[eé]tica|T[eé]cnico Obra Removida|Respons[aá]vel Sint[eé]tico|Engenheira Sint[eé]tica|Respons[aá]vel T[eé]cnico Sint[eé]tico|Instrutor Sint[eé]tico|T[eé]cnico Sint[eé]tico|Ausente Sint[eé]tico|Colaborador Sem Obra Fixa|Pessoa Ativa Lista|Pessoa Removida Pendente|Pessoa J[aá] Anonimizada|T[eé]cnico Obra Removida)\b/gi,
  },
  {
    category: 'synthetic full name',
    pattern: /\b[A-ZÀ-Þ][\p{L}'’-]+\s+(?:Sint[eé]tico|Sint[eé]tica)\b/gu,
  },
];

function countMatches(text, pattern) {
  pattern.lastIndex = 0;
  let count = 0;
  while (pattern.exec(text) !== null) {
    count += 1;
  }
  pattern.lastIndex = 0;
  return count;
}

function scanSensitiveLogText(text) {
  return DETECTORS.flatMap(({ category, pattern }) => {
    const count = countMatches(text, pattern);
    return count > 0 ? [{ category, count }] : [];
  });
}

function scanSensitiveLogFiles(filePaths) {
  const findings = [];
  const missing = [];

  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) {
      missing.push(filePath);
      continue;
    }

    const content = fs.readFileSync(filePath, 'utf8');
    for (const finding of scanSensitiveLogText(content)) {
      findings.push({ file: filePath, ...finding });
    }
  }

  return { findings, missing };
}

if (require.main === module) {
  const filePaths = process.argv.slice(2).filter(Boolean);
  if (filePaths.length === 0) {
    console.error('Uso: node sensitive-log-scan.cjs <api-log> <worker-log>');
    process.exit(2);
  }

  const { findings, missing } = scanSensitiveLogFiles(filePaths);
  for (const filePath of missing) {
    console.error(`log ausente file=${filePath}`);
  }
  for (const finding of findings) {
    console.error(
      `dado pessoal em log category=${finding.category} file=${finding.file} count=${finding.count}`,
    );
  }

  if (missing.length > 0 || findings.length > 0) {
    process.exit(1);
  }

  console.log(`logs verificados files=${filePaths.length} findings=0`);
}

module.exports = { scanSensitiveLogFiles, scanSensitiveLogText };
