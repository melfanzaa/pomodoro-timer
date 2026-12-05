// Local server for the Pomodoro coach.
//   - serves the app (index.html, css/, js/) on http://127.0.0.1:5178
//   - POST /api/plan asks Claude to plan the next break's stretches
//
// Credentials: run `ant auth login` once, or set ANTHROPIC_API_KEY.
// The browser never sees a key; only this server talks to the API.

import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5178;
const MODEL = 'claude-opus-5-5';

// One stretch catalog for browser and server: evaluate js/stretches.js in a sandbox.
const STRETCHES = vm.runInNewContext(
  readFileSync(path.join(ROOT, 'js/stretches.js'), 'utf8') + '\n;STRETCHES',
  {},
);
const IDS = STRETCHES.map((s) => s.id);
const CATALOG = STRETCHES.map((s) => ({
  id: s.id,
  name: s.name,
  area: s.area,
  how: s.how,
  cycle_seconds: Math.round(s.steps.reduce((t, st) => t + st.dur, 0)),
}));

const client = new Anthropic(); // ANTHROPIC_API_KEY, or the `ant auth login` profile

const PlanSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.enum(IDS),
        seconds: z.number().int(),
      }),
    )
    .min(1)
    .max(6),
  note: z.string(),
});

const SYSTEM = `You plan short stretch breaks for a remote worker who uses a Pomodoro timer. A robot coach on screen demonstrates each stretch while they stand away from their desk.

Pick stretches only from the catalog you're given, by id. Order them so the break flows: start with whatever sitting has stiffened most, finish on something that gets blood moving before they sit again. Give each stretch enough time for at least three or four cycles; for a typical break that means roughly 60 to 90 seconds each. The seconds you assign should add up to the break length.

Vary the plan from recent breaks: don't repeat last break's stretches unless the catalog leaves no other choice, and spread work across body areas. Use the context (how long they just focused, time of day, which session this is) when it should change your choice.

The note is shown on screen under the plan. Write one plain sentence, at most 110 characters, addressed to the person, saying why this plan: no emoji, no exclamation marks, no medical claims.`;

async function planWithClaude({ breakMin, focusMin, history, localTime, session }) {
  const total = Math.round(breakMin * 60);
  const recent = (history || []).slice(-3).map((ids, i, arr) => ({
    breaks_ago: arr.length - i,
    stretches: ids.filter((id) => IDS.includes(id)),
  }));

  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(PlanSchema) },
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: JSON.stringify({
          break_seconds: total,
          just_focused_minutes: Math.round(focusMin * 10) / 10,
          session_today: session,
          local_time: localTime,
          recent_breaks: recent,
          catalog: CATALOG,
        }),
      },
    ],
  });

  if (response.stop_reason === 'refusal') throw new PlanError('Claude declined to plan this break', 502);
  if (response.stop_reason === 'max_tokens') throw new PlanError('Plan was cut off', 502);
  const plan = response.parsed_output;
  if (!plan) throw new PlanError('Plan did not match the expected shape', 502);

  // Normalise: unique ids, sane lengths, and durations that sum to the break.
  const seen = new Set();
  const items = plan.items.filter((it) => !seen.has(it.id) && seen.add(it.id));
  if (!items.length) throw new PlanError('Plan had no usable stretches', 502);
  const raw = items.map((it) => Math.max(1, it.seconds));
  const sum = raw.reduce((a, b) => a + b, 0);
  let acc = 0;
  const out = items.map((it, i) => {
    const sec = i === items.length - 1 ? total - acc : Math.round((raw[i] / sum) * total);
    acc += sec;
    return { id: it.id, seconds: sec };
  });
  const note = plan.note.replace(/\s+/g, ' ').trim().slice(0, 160);
  return { items: out, note, model: response.model };
}

class PlanError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/* ---------- HTTP ---------- */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
};
const PUBLIC = new Set(['index.html', 'css', 'js']); // only the app is served

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readJson(req, limit = 32 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new PlanError('Request too large', 413);
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new PlanError('Invalid JSON', 400); }
}

function validInput(b) {
  const n = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  // Minutes; may be fractional when the user typed seconds (10 s minimum).
  return b && n(b.breakMin, 10 / 60, 60) && n(b.focusMin, 10 / 60, 180) && Array.isArray(b.history)
    && b.history.every((h) => Array.isArray(h) && h.every((id) => typeof id === 'string'));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/plan') {
      if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
      const body = await readJson(req);
      if (!validInput(body)) return send(res, 400, { error: 'Expected { breakMin, focusMin, history }' });
      const plan = await planWithClaude({
        breakMin: body.breakMin,
        focusMin: body.focusMin,
        history: body.history.slice(-10),
        localTime: typeof body.localTime === 'string' ? body.localTime.slice(0, 40) : undefined,
        session: Number.isInteger(body.session) ? body.session : undefined,
      });
      return send(res, 200, plan);
    }

    // Static files
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !PUBLIC.has(rel.split('/')[0])) return send(res, 404, 'Not found', 'text/plain');
    const data = await fs.readFile(file).catch(() => null);
    if (!data) return send(res, 404, 'Not found', 'text/plain');
    return send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    if (err instanceof PlanError) return send(res, err.status, { error: err.message });
    if (err instanceof Anthropic.AuthenticationError) return send(res, 503, { error: 'Claude credentials rejected: run `ant auth login` or check ANTHROPIC_API_KEY' });
    if (err instanceof Anthropic.RateLimitError) return send(res, 503, { error: 'Claude is rate limited; try again shortly' });
    if (err instanceof Anthropic.APIError) return send(res, 502, { error: `Claude API error ${err.status ?? ''}`.trim() });
    if (/authentication|apiKey|authToken/i.test(String(err?.message))) {
      return send(res, 503, { error: 'Claude is not connected: run `ant auth login` or set ANTHROPIC_API_KEY' });
    }
    console.error(err);
    return send(res, 500, { error: 'Server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Pomodoro coach running at http://127.0.0.1:${PORT}`);
});
