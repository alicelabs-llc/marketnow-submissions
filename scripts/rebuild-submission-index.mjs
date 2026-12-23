#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const INDEX = 'submissions/index.json';
const CAP = 499;

export function buildEntries(paths, readRecord) {
  const files = paths.filter(p => /^submissions\/.+\.json$/.test(p) && p !== INDEX && !p.endsWith('/index.json')).sort();
  if (!files.length) throw new Error('No durable records found; refusing to replace index');
  const seen = new Set();
  const entries = files.map(path => {
    const record = readRecord(path);
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id ||
        typeof record.submitted_at !== 'string' || !Number.isFinite(Date.parse(record.submitted_at))) {
      throw new Error('Invalid record: ' + path);
    }
    if (seen.has(record.id)) throw new Error('Duplicate submission ID: ' + path);
    seen.add(record.id);
    return {
      id: record.id,
      name: record.skill?.name || record.name || 'unknown',
      version: record.skill?.version || record.version || null,
      author: record.skill?.author || record.author || null,
      verdict: record.verdict || null,
      status: record.status || null,
      trust: record.sentinel?.trust_score_100 ?? record.trust ?? null,
      submitted_at: record.submitted_at,
      from: record.submitted_from || null,
      eligible: record.merge?.eligible ?? record.eligible ?? null,
      path,
    };
  });
  entries.sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)));
  return { count: entries.length, entries: entries.slice(-CAP) };
}

export function rebuild(root, { write = false } = {}) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'submissions'], {
    cwd: root, maxBuffer: 16 * 1024 * 1024,
  }).toString('utf8').split('\0').filter(Boolean);
  const result = buildEntries(tracked, path => {
    const file = join(root, path);
    if (!lstatSync(file).isFile()) throw new Error('Non-regular record: ' + path);
    return JSON.parse(readFileSync(file, 'utf8'));
  });
  const target = join(root, INDEX);
  let current;
  try {
    if (!lstatSync(target).isFile()) throw new Error('Index is not a regular file');
    try { current = JSON.parse(readFileSync(target, 'utf8')); } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const unchanged = current?.regenerated_from_tree_count === result.count &&
    JSON.stringify(current.entries) === JSON.stringify(result.entries);
  console.log(`Verified ${result.count} durable records; ${result.entries.length} index entries; ${unchanged ? 'unchanged' : 'repair needed'}.`);
  if (write && !unchanged) {
    const next = { updated_at: new Date().toISOString(), regenerated_by: 'scripts/rebuild-submission-index.mjs (M-09 recovery)', regenerated_from_tree_count: result.count, entries: result.entries };
    const tmp = target + '.tmp-' + process.pid;
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 1), { flag: 'wx' });
      renameSync(tmp, target);
    } catch (e) {
      try { unlinkSync(tmp); } catch {}
      throw e;
    }
  }
  return { ...result, unchanged };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.slice(2).some(arg => arg !== '--write')) throw new Error('Unknown argument');
  rebuild(process.cwd(), { write: process.argv.includes('--write') });
}
