'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const sqlPath = path.join(
  __dirname,
  'sql',
  'preflight-finalized-pdf-artifacts.sql',
);
const connectionString = process.env.SGS_PREFLIGHT_DATABASE_URL;

function safeErrorCode(error) {
  return typeof error?.code === 'string' ? error.code : 'UNKNOWN';
}

async function main() {
  if (!connectionString) {
    console.error('BLOCKED: SGS_PREFLIGHT_DATABASE_URL is not set.');
    process.exitCode = 2;
    return;
  }

  const client = new Client({
    connectionString,
    application_name: 'sgs-finalized-pdf-artifact-preflight',
  });
  let connected = false;
  let transactionOpen = false;

  try {
    await client.connect();
    connected = true;
    await client.query('BEGIN READ ONLY');
    transactionOpen = true;

    const readOnly = await client.query(
      "SELECT current_setting('transaction_read_only') AS enabled",
    );
    if (readOnly.rows[0]?.enabled !== 'on') {
      const error = new Error('Read-only transaction was not enabled.');
      error.code = 'READ_ONLY_GUARD_FAILED';
      throw error;
    }

    await client.query("SET LOCAL statement_timeout = '30s'");
    const sql = fs.readFileSync(sqlPath, 'utf8');
    const result = await client.query(sql);
    const counts = result.rows.map((row) => ({
      documentType: row.document_type,
      finalizedDocumentCount: Number(row.finalized_document_count),
      missingArtifactReferenceCount:
        row.missing_artifact_reference_count === null
          ? null
          : Number(row.missing_artifact_reference_count),
      gate: row.gate,
    }));

    await client.query('ROLLBACK');
    transactionOpen = false;

    process.stdout.write(
      `${JSON.stringify(
        {
          readOnly: true,
          generatedAt: new Date().toISOString(),
          counts,
        },
        null,
        2,
      )}\n`,
    );
    process.exitCode = counts.every((row) => row.gate === 'PASS') ? 0 : 2;
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
        transactionOpen = false;
      } catch (rollbackError) {
        console.error(
          `Rollback failed; error code: ${safeErrorCode(rollbackError)}.`,
        );
      }
    }
    console.error(
      `Preflight stopped; error code: ${safeErrorCode(error)}. No connection string or row data was printed.`,
    );
    process.exitCode = 1;
  } finally {
    if (connected) {
      try {
        await client.end();
      } catch (closeError) {
        console.error(
          `Database client close failed; error code: ${safeErrorCode(closeError)}.`,
        );
        process.exitCode = 1;
      }
    }
  }
}

void main();
