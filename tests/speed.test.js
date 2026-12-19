import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getOutputSpeed } from '../src/speed.ts';
import { parseTranscript } from '../src/transcript.ts';

const request = (timestamp, source = 'repl_main_thread:outputStyle:custom') => ({
  type: 'api-request',
  timestamp,
  querySource: source,
});
const reply = (id, timestamp, output, fields = {}) => ({
  type: 'assistant',
  timestamp,
  ...fields,
  message: {
    role: 'assistant',
    id,
    usage: { input_tokens: 100, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 1000 },
  },
});

async function parse(entries) {
  const dir = await mkdtemp(path.join(tmpdir(), 'hud-speed-'));
  try {
    const file = path.join(dir, 'transcript.jsonl');
    await writeFile(file, entries.map((e) => JSON.stringify(e)).join('\n'));
    return { data: await parseTranscript(file, dir), dir, file };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('speed is the paired request/response wall time from the transcript', async () => {
  const { data } = await parse([
    request('2026-10-01T00:00:00.000Z'),
    reply('m1', '2026-10-01T00:00:02.800Z', 300),
  ]);
  assert.equal(getOutputSpeed(data)?.toFixed(1), (300 / 2.8).toFixed(1));
});

test('replays, sidechains, and non-main-thread requests do not move the reading', async () => {
  const { data } = await parse([
    request('2026-10-01T00:00:00.000Z'),
    reply('m1', '2026-10-01T00:00:02.800Z', 300),
    // Claude Code logs one response several times, sometimes minutes later.
    reply('m1', '2026-10-01T00:04:00.000Z', 300),
    // A subagent's request and reply pair with nothing.
    request('2026-10-01T00:05:00.000Z', 'agent:explore'),
    reply('m2', '2026-10-01T00:05:01.000Z', 500, { isSidechain: true }),
    // The next main-thread response is timed from its own request.
    request('2026-10-01T00:05:00.000Z'),
    reply('m3', '2026-10-01T00:05:02.000Z', 50),
  ]);
  assert.equal(getOutputSpeed(data)?.toFixed(1), (50 / 2).toFixed(1));
});

test('a response without a logged request ahead of it shows nothing', async () => {
  const { data } = await parse([
    reply('m1', '2026-10-01T00:00:02.800Z', 300),
  ]);
  assert.equal(getOutputSpeed(data), null);
});

test('a streaming response advances output and finish time record by record', async () => {
  const { data } = await parse([
    request('2026-10-01T00:00:00.000Z'),
    // The stream lands over several records: a zero-output placeholder, then
    // growing outputs, each with its own timestamp.
    reply('m1', '2026-10-01T00:00:01.000Z', 0),
    reply('m1', '2026-10-01T00:00:02.000Z', 40),
    reply('m1', '2026-10-01T00:00:02.800Z', 300),
    // A replay of the finished response must not push anything later.
    reply('m1', '2026-10-01T00:04:00.000Z', 300),
  ]);
  assert.equal(getOutputSpeed(data)?.toFixed(1), (300 / 2.8).toFixed(1));
});

test('a zero-output placeholder shows nothing until real usage arrives', async () => {
  const { data } = await parse([
    request('2026-10-01T00:00:00.000Z'),
    reply('m1', '2026-10-01T00:00:01.000Z', 0),
  ]);
  assert.equal(getOutputSpeed(data), null);
});

test('unusable pairs show nothing', () => {
  const at = (ms) => new Date(ms);
  assert.equal(getOutputSpeed({}), null, 'no response yet');
  assert.equal(getOutputSpeed({ lastResponse: { outputTokens: 0, requestAt: at(0), finishedAt: at(1000) } }), null, 'no output');
  assert.equal(getOutputSpeed({ lastResponse: { outputTokens: 100, requestAt: at(1000), finishedAt: at(1000) } }), null, 'zero wall time');
  assert.equal(getOutputSpeed({ lastResponse: { outputTokens: 100, requestAt: at(2000), finishedAt: at(1000) } }), null, 'finished before requested');
  assert.equal(getOutputSpeed({ lastResponse: { outputTokens: 100, requestAt: at(0), finishedAt: at(601_000) } }), null, 'stale window');
});

test('the pairing survives the saved cursor across runs', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hud-speed-'));
  try {
    const file = path.join(dir, 'transcript.jsonl');
    await writeFile(file, [
      request('2026-10-01T00:00:00.000Z'),
      reply('m1', '2026-10-01T00:00:02.800Z', 300),
    ].map((e) => JSON.stringify(e)).join('\n') + '\n');
    await parseTranscript(file, dir);
    // The next run resumes from the cursor; the request logged before m1 is
    // still the one the new reply is timed against.
    await appendFile(file, JSON.stringify(reply('m2', '2026-10-01T00:00:05.000Z', 100)) + '\n');
    const data = await parseTranscript(file, dir);
    assert.equal(getOutputSpeed(data)?.toFixed(1), (100 / 5).toFixed(1));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
