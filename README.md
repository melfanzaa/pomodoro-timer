# Pomodoro coach

A Pomodoro timer for remote workers: pick a focus / break rhythm, focus, then
stand up and follow a robot coach through stretches. Claude plans each break
so it is never the same twice; without Claude, a local planner takes over.

## Run it with Claude

Needs Node 20+.

```bash
npm install
```

Sign in once with a Claude Console account (separate from claude.ai; API use
is billed to that Console organization). It opens your browser. If you don't
have the `ant` CLI yet, install it first with `brew install anthropics/tap/ant`.

```bash
ant auth login
```

Or set `ANTHROPIC_API_KEY` in your shell instead. If you sign in while the
server is running, restart it.

```bash
npm start
```

Open http://127.0.0.1:5178. The focus screen says "planned by Claude" when
it worked, or "planned locally · <reason>" when it didn't.

## Run it without Claude

Open `index.html` straight from disk. Everything works; breaks are planned by
the local rule-based planner.

## Deploy (static, without Claude)

Any static host works; on Vercel: **Add New → Project**, import this repo,
Framework Preset **Other**, leave Build Command and Output Directory empty,
**Deploy**. Every push to `main` redeploys.

The live site plans breaks with the local planner ("planned locally"), and
the stand-up check works there too (HTTPS allows the camera). Claude planning
needs `server.mjs`, which only runs locally for now.

## Notes

- Model: `claude-opus-5-5`, effort low, structured output. Server-side
  fallbacks are on (`fallbacks: "default"`), so if that model is overloaded
  the API can answer with a fallback model instead of failing.
- One call per focus session, made when focus starts.
- The key never reaches the browser; only `server.mjs` talks to the API.
- Just trying it out? Pick Custom and type e.g. `00:20` / `00:30` (mm:ss).
- **Stand-up check** (optional, setup screen): during breaks the camera checks
  you've actually stood up, and the break timer waits while you're still
  seated. Detection runs on your device; no video is uploaded or saved.
- `?speed=60` in the URL runs the timers 60× faster, for testing.
- Design rules: DESIGN.md.
