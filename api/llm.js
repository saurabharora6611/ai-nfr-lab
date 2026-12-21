// AI NFR Lab live backend: a small Vercel serverless function that calls a
// free-tier model on Groq (OpenAI-compatible API) and reports the numbers the
// lab teaches with: time to first token, total latency and token usage.
//
// Environment variables (Vercel > Project > Settings > Environment Variables):
//   GROQ_API_KEY       required. Free key from https://console.groq.com/keys
//   GROQ_MODEL_SMALL   optional. Default "openai/gpt-oss-20b"
//   GROQ_MODEL_LARGE   optional. Default "openai/gpt-oss-120b"
//   ALLOWED_ORIGINS    optional. Comma-separated extra origins allowed to call
//                      this function (same-origin calls are always allowed).
//
// The key never reaches the browser. Without a key, GET reports
// configured:false and the page falls back to its simulated mode.

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const SMALL = process.env.GROQ_MODEL_SMALL || "openai/gpt-oss-20b";
const LARGE = process.env.GROQ_MODEL_LARGE || "openai/gpt-oss-120b";
const MAX_PROMPT = 2000, MAX_SYSTEM = 3000, MAX_OUT = 400;
const PER_MIN = 20; // per IP, per warm instance; the provider's own limits still apply
const hits = new Map();

function limited(ip) {
  const now = Date.now(), h = (hits.get(ip) || []).filter(t => now - t < 60000);
  h.push(now); hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.length > PER_MIN;
}

function originOk(req) {
  const o = req.headers.origin;
  if (!o) return true;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  try { if (new URL(o).host === host) return true; } catch (e) { return false; }
  return (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean).includes(o);
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 20000) throw new Error("too large"); }
  return JSON.parse(raw || "{}");
}

const send = (res, code, obj) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj)); };

module.exports = async function handler(req, res) {
  const key = process.env.GROQ_API_KEY;
  if (req.method === "GET") return send(res, 200, { ok: true, configured: !!key, provider: "Groq", models: { small: SMALL, large: LARGE } });
  if (req.method !== "POST") return send(res, 405, { error: "method_not_allowed" });
  if (!originOk(req)) return send(res, 403, { error: "origin_not_allowed" });
  if (!key) return send(res, 503, { error: "not_configured", message: "GROQ_API_KEY is not set on the server." });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (limited(ip)) return send(res, 429, { error: "rate_limited", message: "Too many calls from you in the last minute. Wait a moment." });

  let b;
  try { b = await readBody(req); } catch (e) { return send(res, 400, { error: "bad_request" }); }
  const prompt = String(b.prompt || "").slice(0, MAX_PROMPT), system = String(b.system || "").slice(0, MAX_SYSTEM);
  if (!prompt.trim()) return send(res, 400, { error: "bad_request", message: "Empty prompt." });
  const model = b.tier === "large" ? LARGE : SMALL;
  const maxOut = Math.max(16, Math.min(MAX_OUT, parseInt(b.max_tokens, 10) || 250));

  const body = {
    model, stream: true, max_tokens: maxOut, temperature: typeof b.temperature === "number" ? Math.max(0, Math.min(1.5, b.temperature)) : 0.7,
    messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }]
  };
  if (/gpt-oss/.test(model)) { body.reasoning_effort = "low"; body.include_reasoning = false; }

  const t0 = Date.now();
  let r;
  try {
    r = await fetch(GROQ_URL, { method: "POST", headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  } catch (e) { return send(res, 504, { error: "upstream_timeout", message: "The model provider did not answer in time." }); }
  if (!r.ok) {
    let msg = ""; try { const j = await r.json(); msg = (j.error && j.error.message) || ""; } catch (e) {}
    return send(res, r.status === 429 ? 429 : 502, { error: r.status === 429 ? "rate_limited" : "upstream_error", status: r.status, message: msg.slice(0, 300), model });
  }

  let text = "", ttft = null, usage = null, buf = "";
  const reader = r.body.getReader(), dec = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue;
        const d = line.slice(5).trim();
        if (d === "[DONE]") continue;
        let j; try { j = JSON.parse(d); } catch (e) { continue; }
        const c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
        if (c) { if (ttft === null) ttft = Date.now() - t0; text += c; }
        const u = j.usage || (j.x_groq && j.x_groq.usage);
        if (u) usage = u;
      }
    }
  } catch (e) { return send(res, 502, { error: "stream_error", message: "The answer stream broke off.", text, model }); }
  const total = Date.now() - t0;
  send(res, 200, {
    text, model, provider: "Groq",
    ttft_ms: ttft === null ? total : ttft, total_ms: total,
    input_tokens: usage ? usage.prompt_tokens : null, output_tokens: usage ? usage.completion_tokens : null
  });
};
