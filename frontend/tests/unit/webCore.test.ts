import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  formatBytes,
  formatDisplayTitle,
  formatDuration,
  formatEta,
  formatUptime,
  inferResolutionTag,
  parseMagnetLink,
} from '../../src/utils/format.ts';
import {
  buildSmartShelves,
  extractSeasonEpisode,
  findSimilarVideos,
  groupSeriesFromVideos,
} from '../../src/utils/libraryGrouping.ts';
import {
  compileTransferPacks,
  countActiveTransferEntries,
} from '../../src/utils/transferGrouping.ts';
import { canAccessFeature, resolveUserPermissions } from '../../src/utils/permissions.ts';
import { parseVttSpriteCues, parseVttTimestamp, resolveSpriteCueUrl } from '../../src/components/player/vttSprites.ts';
import { getClientId, readCookie } from '../../src/api/http.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_SRC = path.resolve(__dirname, '..', '..', 'src');

test('format utilities handle titles, bytes, duration, ETA, resolution tags, and magnets', () => {
  assert.equal(formatBytes(0), '0 MB');
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatEta(0), '');
  assert.equal(formatEta(125), 'ETA 2m 5s');
  assert.equal(formatUptime(3665), '1h 1m 5s');

  const cleaned = formatDisplayTitle('The.Odyssey.2026.1080p.WEB-DL.x265-GRP.mkv');
  assert.match(cleaned, /Odyssey/i);
  assert.doesNotMatch(cleaned, /WEB-DL|x265/i);

  assert.equal(inferResolutionTag({ width: 1920, height: 1080 }), '1080p');
  assert.equal(inferResolutionTag({ width: 3840, height: 2160 }), '4K');

  const hexHash = 'a'.repeat(40);
  const parsed = parseMagnetLink(`magnet:?xt=urn:btih:${hexHash}&dn=Test+Movie`);
  assert.equal(parsed?.infohash, hexHash);
  assert.equal(parsed?.title, 'Test Movie');
});

test('libraryGrouping extracts episodes, groups series, and builds smart shelves safely', () => {
  assert.deepEqual(extractSeasonEpisode({ title: 'Breaking Bad S02E05 1080p.mkv' } as any), { season: 2, ep: 5 });
  assert.deepEqual(extractSeasonEpisode({ title: 'Dark 1x03.mp4' } as any), { season: 1, ep: 3 });

  const videos = [
    { video_id: 's1e1', title: 'Andor S01E01.mp4', status: 'LOCAL_READY', source: 'LOCAL', duration_seconds: 2400, last_position_seconds: 600 },
    { video_id: 's1e2', title: 'Andor S01E02.mp4', status: 'LOCAL_READY', source: 'LOCAL', duration_seconds: 2400, last_position_seconds: 120 },
    { video_id: 'mov1', title: 'Dune Part Two 2024 1080p.mp4', status: 'LOCAL_READY', source: 'LOCAL', genres: ['Sci-Fi'], duration_seconds: 9000 },
    { video_id: 'mov2', title: 'Blade Runner 2049 1080p.mp4', status: 'LOCAL_READY', source: 'LOCAL', genres: ['Sci-Fi'], duration_seconds: 9800 },
  ] as any[];

  const series = groupSeriesFromVideos(videos);
  assert.equal(series.length, 1);
  assert.equal(series[0].episodes.length, 2);

  const shelves = buildSmartShelves(videos, []);
  assert.ok(Array.isArray(shelves));
  const sim = findSimilarVideos(videos[2], videos);
  assert.equal(sim[0]?.video_id, 'mov2');
});

test('transferGrouping compiles season packs, preserves Vault isHidden badge, and counts active entries', () => {
  const pack = compileTransferPacks([
    { id: 'v1', video_id: 'v1', title: 'Show S01E01', status: 'DOWNLOADING', percentage: 40, speed_bytes_sec: 1024 * 1024, infohash: 'hash1', is_hidden: true },
    { id: 'v2', video_id: 'v2', title: 'Show S01E02', status: 'QUEUED', percentage: 0, speed_bytes_sec: 1024 * 1024, infohash: 'hash1', is_hidden: true },
    { id: 'v3', video_id: 'v3', title: 'Solo Film', status: 'LOCAL_READY', percentage: 100 },
  ] as any[]);

  assert.equal(pack.length, 2);
  const season = pack.find((e) => e.isPack);
  assert.ok(season, 'Expected compiled season pack');
  assert.equal(season.isHidden, true, 'Vault season pack must preserve isHidden=true');
  assert.equal(season.videoIds.length, 2);
  assert.equal(countActiveTransferEntries(pack), 1);
});

test('permissions resolves role presets and custom overrides cleanly', () => {
  const adminPerms = resolveUserPermissions({ username: 'admin', role: 'admin' } as any);
  assert.equal(adminPerms.vault, true);
  assert.equal(adminPerms.drive, true);

  const viewer = { username: 'v', role: 'viewer', permissions: { vault: false, drive: true } } as any;
  assert.equal(canAccessFeature(viewer, 'vault'), false);
  assert.equal(canAccessFeature(viewer, 'drive'), true);
});

test('vttSprites parses cues and inherits signed query tokens', () => {
  assert.equal(parseVttTimestamp('00:01:05.500'), 65.5);
  assert.equal(
    resolveSpriteCueUrl('/sprites/v1/sprite_0.jpg', 'https://example.com/sprites/v1/thumbs.vtt?exp=999&sig=abc'),
    '/sprites/v1/sprite_0.jpg?exp=999&sig=abc'
  );
  const cues = parseVttSpriteCues(
    'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n/sprites/v1/sprite_0.jpg#xywh=0,0,160,90\n',
    'https://example.com/sprites/v1/thumbs.vtt?exp=999&sig=abc'
  );
  assert.equal(cues.length, 1);
  assert.equal(cues[0].w, 160);
  assert.match(cues[0].url, /exp=999&sig=abc/);
});

test('http.ts getClientId survives restricted localStorage without throwing', () => {
  const origLS = (globalThis as any).localStorage;
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: storage denied');
      },
    });
    const cid = getClientId();
    assert.match(cid, /^[A-Za-z0-9_-]{8,64}$/);
    assert.equal(getClientId(), cid);
    assert.equal(readCookie('missing'), null);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: origLS,
      writable: true,
    });
  }
});

test('Web audit regressions: drag-drop, hotkeys, Light Mode player contrast, signed URL generation guard & double toast fix', () => {
  const appSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'App.tsx'), 'utf8');
  assert.match(appSrc, /!isDocsRoute\s*&&\s*!isDriveRoute/, 'Global hotkeys must guard against isDriveRoute and isDocsRoute');
  assert.match(appSrc, /isVaultRoute \|\| isDocsRoute \|\| isDriveRoute/, 'Global drag-and-drop must disable on /drive');

  const docsSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components', 'docs', 'DocsPage.tsx'), 'utf8');
  assert.doesNotMatch(docsSrc, /toast\.info\(msg\);\s*onNotify\?\./, 'DocsPage must not fire duplicate stacked toasts');

  const cssSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'index.css'), 'utf8');
  assert.match(cssSrc, /\.dc-theater-player :is\([^)]*\.text-slate-200/, 'Light mode theater player must protect text-slate-200 contrast');

  const signedSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'hooks', 'useSignedMediaUrls.ts'), 'utf8');
  assert.match(signedSrc, /capturedGen === cacheGen/, 'Signed URL cache must guard in-flight promises across logout');

  const drawerSrc = fs.readFileSync(path.join(FRONTEND_SRC, 'components', 'TransfersDrawer.tsx'), 'utf8');
  assert.match(drawerSrc, /cancellableChildIds/, 'TransfersDrawer must cancel QUEUED episodes without cancelling LOCAL_READY episodes');
});
