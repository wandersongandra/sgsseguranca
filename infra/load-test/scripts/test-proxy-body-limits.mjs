import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const caddyfile = await readFile(
  new URL('proxy/Caddyfile', root),
  'utf8',
);
const nginx = await readFile(new URL('proxy/nginx.conf', root), 'utf8');

function extractBlock(source, marker) {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, `Missing config block: ${marker}`);
  const openBrace = source.indexOf('{', markerIndex);
  assert.notEqual(openBrace, -1, `Missing opening brace: ${marker}`);

  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed config block: ${marker}`);
}

const videoMatcher = extractBlock(caddyfile, '@video_upload {');
assert.ok(videoMatcher.includes('method POST'));
assert.ok(videoMatcher.includes('path_regexp ^/dds/[^/]+/videos/?$'));
assert.ok(videoMatcher.includes('header X-Loadtest-Key'));
assert.ok(extractBlock(caddyfile, 'handle @video_upload {').includes('max_size 90MiB'));

const backupMatcher = extractBlock(caddyfile, '@tenant_backup_restore {');
assert.ok(backupMatcher.includes('method POST'));
assert.ok(backupMatcher.includes('path_regexp ^/admin/tenants/[^/]+/restore/?$'));
assert.ok(backupMatcher.includes('header X-Loadtest-Key'));
assert.ok(
  extractBlock(caddyfile, 'handle @tenant_backup_restore {').includes(
    'max_size 210MiB',
  ),
);
assert.ok(extractBlock(caddyfile, 'handle @with_key {').includes('max_size 55MiB'));

const videoRoute = extractBlock(nginx, 'location ~ ^/dds/[^/]+/videos/?$ {');
assert.match(
  videoRoute,
  /if \(\$request_method !~ \^\(GET\|POST\|OPTIONS\)\$\)/,
  'the video route must permit collection reads and uploads only',
);
assert.doesNotMatch(videoRoute, /proxy_set_header (?:Upgrade|Connection)/);
const restoreRoute = extractBlock(
  nginx,
  'location ~ ^/admin/tenants/[^/]+/restore/?$ {',
);
assert.match(
  restoreRoute,
  /if \(\$request_method !~ \^\(POST\|OPTIONS\)\$\)/,
  'the restore route must remain restricted to POST and OPTIONS',
);

const nginxHttpLevel = nginx.split('server {', 1)[0];
assert.doesNotMatch(nginxHttpLevel, /client_max_body_size\s+90m;/);
assert.match(nginx, /client_max_body_size 55m;/);
assert.ok(
  extractBlock(nginx, 'location ~ ^/dds/[^/]+/videos/?$ {').includes(
    'client_max_body_size 90m;',
  ),
);
assert.ok(
  extractBlock(nginx, 'location ~ ^/admin/tenants/[^/]+/restore/?$ {').includes(
    'client_max_body_size 210m;',
  ),
);

console.log('Proxy body limits are scoped to upload routes.');
