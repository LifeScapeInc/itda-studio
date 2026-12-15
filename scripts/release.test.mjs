import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseArguments, nextTag, lastRelease, formatNotes, runRelease } from './release.mjs';

const notes = { title: '해상도 개선 기능 보완', summary: '이미지 처리 흐름을 개선했습니다.', sections: [
  { heading: '새로운 기능', items: ['출력 배율을 선택할 수 있습니다.'] },
] };

test('accepts major.minor and optional preview, rejects ambiguous inputs', () => {
  assert.deepEqual(parseArguments(['2.5']), { series: '2.5', dryRun: false });
  assert.equal(parseArguments(['2.5', '--dry-run']).dryRun, true);
  for (const value of ['2', 'v2.5', '2.5.0', '02.5', '2,5', '-2.5']) assert.throws(() => parseArguments([value]));
  assert.throws(() => parseArguments(['2.5', '--publish']));
});

test('increments only matching series; counts release/tag reservations, handles double digits', () => {
  assert.equal(nextTag('2.5', []), 'v2.5.0');
  assert.equal(nextTag('2.5', ['v2.5.0']), 'v2.5.1');
  assert.equal(nextTag('2.5', ['v2.5.9', 'v2.5.10', 'v2.50.100', 'v2.5.11-beta']), 'v2.5.11');
});

test('baseline is latest published stable release across version series', () => {
  const rows = [
    { id: 1, published_at: '2026-12-01', draft: false, prerelease: false },
    { id: 2, published_at: '2026-12-09', draft: false, prerelease: false },
    { id: 3, published_at: '2026-12-10', draft: true },
    { id: 4, published_at: '2026-12-11', prerelease: true },
  ];
  assert.equal(lastRelease(rows).id, 2);
  assert.equal(lastRelease([]), null);
});

test('formats versioned title and summary-first body, rejects prohibited sections', () => {
  const result = formatNotes('v2.5.0', notes);
  assert.equal(result.title, 'v2.5.0 해상도 개선 기능 보완');
  assert.equal(result.body, '이미지 처리 흐름을 개선했습니다.\n\n### 새로운 기능\n\n- 출력 배율을 선택할 수 있습니다.\n');
  assert.throws(() => formatNotes('v2.5.0', { ...notes, sections: [{ heading: '배포 참고', items: ['설정'] }] }));
  assert.throws(() => formatNotes('v2.5.0', { ...notes, summary: '요약\n---\n추가' }));
});

function harness({ empty = false, moved = false, noRelease = false } = {}) {
  const calls = [];
  let generated = false;
  const release = { id: 5, tag_name: 'v2.4.3', published_at: '2026-12-09', draft: false, prerelease: false };
  const command = (binary, args) => {
    calls.push([binary, ...args]);
    if (binary === 'gh') {
      if (args[0] === 'auth') return '';
      if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'LifeScapeInc/itda-studio' });
      if (args[0] === 'api') return JSON.stringify([noRelease ? [] : [release]]);
      if (args[0] === 'release') {
        assert.equal(args[2], 'v2.5.0');
        assert.equal(args[args.indexOf('--target') + 1], 'main-sha');
        assert.equal(readFileSync(args[args.indexOf('--notes-file') + 1], 'utf8'), formatNotes('v2.5.0', notes).body);
        return 'https://github.com/LifeScapeInc/itda-studio/releases/tag/v2.5.0';
      }
    } else {
      if (args[0] === 'fetch' || args[0] === 'merge-base') return '';
      if (args[0] === 'rev-parse') return args[1].includes('origin/main') || empty ? 'main-sha' : 'base-sha';
      if (args[0] === 'ls-remote') return args.includes('--tags') ? 'base-sha\trefs/tags/v2.4.3' : `${moved && generated ? 'new-sha' : 'main-sha'}\trefs/heads/main`;
      if (args[0] === 'log') return 'feature commit';
      if (args[0] === 'diff') return 'changed code';
    }
    throw new Error(`Unexpected test command: ${binary} ${args.join(' ')}`);
  };
  return { calls, dependencies: { command, generate: async context => {
    assert.match(context, /feature commit/); generated = true; return notes;
  }, log() {} } };
}

test('publishes exact fetched main SHA using a UTF-8 notes file', async () => {
  const { calls, dependencies } = harness();
  assert.equal((await runRelease(['2.5'], dependencies)).published, true);
  assert.equal(calls.filter(call => call[1] === 'release').length, 1);
  assert.ok(calls.some(call => call.includes('+refs/heads/main:refs/remotes/origin/main')));
});

test('preview generates the same content without a release or tag mutation', async () => {
  const { calls, dependencies } = harness();
  assert.equal((await runRelease(['2.5', '--dry-run'], dependencies)).published, false);
  assert.ok(!calls.some(call => call[1] === 'release' || call[1] === 'push' || call[1] === 'tag'));
});

test('no new commits, missing baseline, or changed main aborts before publishing', async () => {
  for (const options of [{ empty: true }, { moved: true }, { noRelease: true }]) {
    const { calls, dependencies } = harness(options);
    await assert.rejects(runRelease(['2.5'], dependencies));
    assert.ok(!calls.some(call => call[1] === 'release'));
  }
});
