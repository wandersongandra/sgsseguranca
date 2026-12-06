'use strict';

const attempts = [];
const allowlist = new Set(
  (process.env.SGS_HARNESS_NETWORK_ALLOWLIST || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean),
);

function normalizeHost(value) {
  if (typeof value !== 'string') return '';
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return value.toLowerCase();
  }
}

function normalizeTarget(host, port) {
  const safeHost = normalizeHost(host) || 'unknown';
  const safePort = Number(port) || 0;
  return { host: safeHost, port: safePort, key: `${safeHost}:${safePort}` };
}

function checkAndLog(api, host, port) {
  const target = normalizeTarget(host, port);
  const allowed = allowlist.has(target.key);
  attempts.push({ api, host: target.host, port: target.port });
  process.stderr.write(
    `[NETWORK_GUARD_${allowed ? 'ALLOW' : 'DENY'}] ${api} ${target.host}:${target.port}\n`,
  );
  if (allowed) return true;
  const error = new Error(`Network access denied by SGS harness: ${api}`);
  error.code = 'SGS_HARNESS_EGRESS_DENIED';
  throw error;
}

function targetFromNetArgs(args) {
  const [first, second] = args;
  if (first && typeof first === 'object') {
    return normalizeTarget(first.host || first.hostname, first.port);
  }
  if (typeof first === 'number') {
    let host = 'localhost';
    if (typeof second === 'string') {
      host = second;
    } else if (second && typeof second === 'object') {
      host = second.host || second.hostname || second.servername || host;
    }
    return normalizeTarget(host, first);
  }
  const options = second && typeof second === 'object' ? second : {};
  return normalizeTarget(first, options.port);
}

const net = require('node:net');
const tls = require('node:tls');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const originalNetConnect = net.connect;
const originalNetCreateConnection = net.createConnection;
const originalFetch = globalThis.fetch;

function isAllowlistedHost(hostname) {
  return [...allowlist].some((entry) => {
    const separator = entry.lastIndexOf(':');
    return entry.slice(0, separator) === normalizeHost(hostname);
  });
}

function checkDnsAndLog(api, hostname) {
  const target = normalizeTarget(hostname, 0);
  const allowed = isAllowlistedHost(hostname);
  attempts.push({ api, host: target.host, port: target.port });
  process.stderr.write(
    `[NETWORK_GUARD_${allowed ? 'ALLOW' : 'DENY'}] ${api} ${target.host}:0\n`,
  );
  if (!allowed) {
    const error = new Error(`Network access denied by SGS harness: ${api}`);
    error.code = 'SGS_HARNESS_EGRESS_DENIED';
    throw error;
  }
}

const originalSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedSocketConnect(...args) {
  const target = targetFromNetArgs(args);
  if (checkAndLog('net.Socket.connect', target.host, target.port)) {
    return originalSocketConnect.apply(this, args);
  }
  return this;
};

net.connect = function guardedNetConnectAlias(...args) {
  const target = targetFromNetArgs(args);
  if (checkAndLog('net.connect', target.host, target.port)) {
    return originalNetConnect.apply(this, args);
  }
  return undefined;
};
net.createConnection = function guardedNetCreateConnection(...args) {
  const target = targetFromNetArgs(args);
  if (checkAndLog('net.createConnection', target.host, target.port)) {
    return originalNetCreateConnection.apply(this, args);
  }
  return undefined;
};

const originalTlsConnect = tls.connect;
tls.connect = function guardedTlsConnect(...args) {
  const target = targetFromNetArgs(args);
  if (checkAndLog('tls.connect', target.host, target.port)) {
    return originalTlsConnect.apply(this, args);
  }
  return undefined;
};

function requestTarget(input, options, defaultPort) {
  if (input instanceof URL || typeof input === 'string') {
    try {
      const url = new URL(input.toString());
      return normalizeTarget(url.hostname, url.port || defaultPort);
    } catch {
      return normalizeTarget('unknown', defaultPort);
    }
  }
  const requestOptions = input && typeof input === 'object' ? input : options || {};
  return normalizeTarget(
    requestOptions.hostname || requestOptions.host,
    requestOptions.port || defaultPort,
  );
}

for (const [module, name, defaultPort] of [
  [http, 'http.request', 80],
  [https, 'https.request', 443],
]) {
  const originalRequest = module.request;
  module.request = function guardedRequest(input, options, ...rest) {
    const target = requestTarget(input, options, defaultPort);
    if (checkAndLog(name, target.host, target.port)) {
      return originalRequest.call(this, input, options, ...rest);
    }
    return undefined;
  };
}

const originalLookup = dns.lookup;
dns.lookup = function guardedLookup(hostname, options, callback) {
  checkDnsAndLog('dns.lookup', hostname);
  return originalLookup.call(this, hostname, options, callback);
};

if (dns.promises && typeof dns.promises.lookup === 'function') {
  const originalPromiseLookup = dns.promises.lookup.bind(dns.promises);
  dns.promises.lookup = function guardedPromiseLookup(hostname, options) {
    checkDnsAndLog('dns.promises.lookup', hostname);
    return originalPromiseLookup(hostname, options);
  };
  for (const method of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) {
    if (typeof dns.promises[method] !== 'function') continue;
    const originalResolve = dns.promises[method].bind(dns.promises);
    dns.promises[method] = function guardedPromiseResolve(hostname, ...args) {
      checkDnsAndLog(`dns.promises.${method}`, hostname);
      return originalResolve(hostname, ...args);
    };
  }
}

for (const method of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) {
  if (typeof dns[method] !== 'function') continue;
  const originalResolve = dns[method];
  dns[method] = function guardedDnsResolve(hostname, ...args) {
    checkDnsAndLog(`dns.${method}`, hostname);
    return originalResolve.call(this, hostname, ...args);
  };
}

if (typeof originalFetch === 'function') {
  globalThis.fetch = async function guardedFetch(input) {
    const url =
      typeof Request !== 'undefined' && input instanceof Request
        ? input.url
        : input;
    const target = requestTarget(url, undefined, 443);
    if (checkAndLog('fetch', target.host, target.port)) {
      return originalFetch.call(this, input);
    }
    return undefined;
  };
}

process.on('exit', () => {
  process.stderr.write(`NETWORK_GUARD_ATTEMPTS=${attempts.length}\n`);
});
