'use strict';

// RSS is the single dist/main.js process VmRSS from /proc/<pid>/status.
// cgroup memory.current includes container memory such as file cache;
// memory.stat reports that cache separately. DDS-DOS-001 samples every 500 ms.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function findApiProcess() {
  const matches = [];
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;

    const procPath = path.join('/proc', entry);
    try {
      const command = fs.readFileSync(path.join(procPath, 'cmdline'), 'utf8');
      if (!command.includes('dist/main.js')) continue;

      const status = fs.readFileSync(path.join(procPath, 'status'), 'utf8');
      const rssKb = Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/m)?.[1]);
      if (!Number.isFinite(rssKb) || rssKb <= 0) continue;

      matches.push({ pid: Number(entry), rssBytes: rssKb * 1024 });
    } catch {
      // The process can exit between the /proc directory listing and the read.
    }
  }

  if (matches.length !== 1) {
    throw new Error('Expected exactly one backend process.');
  }
  return matches[0];
}

function readCgroupMemory() {
  const v2Current = '/sys/fs/cgroup/memory.current';
  const v2Stat = '/sys/fs/cgroup/memory.stat';
  if (fs.existsSync(v2Current)) {
    const currentBytes = Number(fs.readFileSync(v2Current, 'utf8').trim());
    const stat = fs.readFileSync(v2Stat, 'utf8');
    const fileBytes = Number(stat.match(/^file\s+(\d+)$/m)?.[1] ?? 0);
    return { currentBytes, fileBytes };
  }

  const v1Current = '/sys/fs/cgroup/memory/memory.usage_in_bytes';
  const v1Stat = '/sys/fs/cgroup/memory/memory.stat';
  if (fs.existsSync(v1Current)) {
    const currentBytes = Number(fs.readFileSync(v1Current, 'utf8').trim());
    const stat = fs.readFileSync(v1Stat, 'utf8');
    const fileBytes = Number(stat.match(/^cache\s+(\d+)$/m)?.[1] ?? 0);
    return { currentBytes, fileBytes };
  }

  throw new Error('Container cgroup memory metrics are unavailable.');
}

function resolveTempUploadDirectory() {
  const configured = process.env.SGS_TEMP_DIR?.trim();
  const base = configured ? path.resolve(configured) : os.tmpdir();
  if (base === path.parse(base).root) {
    return path.join(os.tmpdir(), 'sgs-temp');
  }
  return path.join(base, 'sgs-temp');
}

function measureTempFiles(directory) {
  if (!fs.existsSync(directory)) return { fileCount: 0, bytes: 0 };

  let fileCount = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = measureTempFiles(candidate);
      fileCount += nested.fileCount;
      bytes += nested.bytes;
    } else if (entry.isFile()) {
      fileCount += 1;
      bytes += fs.statSync(candidate).size;
    }
  }
  return { fileCount, bytes };
}

function collectSnapshot() {
  const processMetrics = findApiProcess();
  const cgroup = readCgroupMemory();
  const temp = measureTempFiles(resolveTempUploadDirectory());
  return {
    processRssBytes: processMetrics.rssBytes,
    cgroupCurrentBytes: cgroup.currentBytes,
    cgroupFileCacheBytes: cgroup.fileBytes,
    tempFileCount: temp.fileCount,
    tempFileBytes: temp.bytes,
  };
}

function failureReasonCode(error) {
  if (error instanceof Error && error.message === 'Expected exactly one backend process.') {
    return 'backend_process_count';
  }
  if (
    error instanceof Error &&
    error.message === 'Container cgroup memory metrics are unavailable.'
  ) {
    return 'cgroup_memory_metrics_unavailable';
  }
  if (error && typeof error === 'object' && error.code === 'EACCES') {
    return 'metrics_permission_denied';
  }
  if (error && typeof error === 'object' && error.code === 'ENOENT') {
    return 'metrics_path_missing';
  }
  return 'metrics_collection_unavailable';
}

if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(collectSnapshot()) + '\n');
  } catch (error) {
    process.stderr.write(`METRICS_FAILURE=${failureReasonCode(error)}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  collectSnapshot,
  failureReasonCode,
  findApiProcess,
  measureTempFiles,
  readCgroupMemory,
};
