// One place to ask an AI model, used across hiring. Three ways to run it, chosen by settings
// (Render → Environment):
//
//   Local, free (resumes never leave the company):
//     AI_PROVIDER=local   AI_BASE_URL=http://<office-pc>:11434/v1   AI_MODEL=qwen2.5:7b
//     Any server that speaks the OpenAI chat format works: Ollama, LM Studio, vLLM, llama.cpp.
//     The address must be reachable from the HRMS server (a tunnel such as Cloudflare
//     Tunnel when the model runs in the office). AI_API_KEY if that server needs one.
//   Claude (paid per use, best quality):
//     AI_PROVIDER=claude  ANTHROPIC_API_KEY=…  (AI_MODEL optional, default below)
//   Off: leave AI_PROVIDER unset (and no ANTHROPIC_API_KEY). Hiring then uses the keyword
//     ATS score and tests written by HR.
//
// Every answer is asked for as JSON and checked by the caller; a failed or slow call never
// blocks hiring, it just falls back to the non-AI path.

const CLAUDE_MODEL = "claude-sonnet-5-5";

export function aiSettings(env = process.env) {
  const provider = String(env.AI_PROVIDER || (env.ANTHROPIC_API_KEY ? "claude" : "")).toLowerCase();
  if (provider === "claude" || provider === "anthropic") {
    if (!env.ANTHROPIC_API_KEY && !env.AI_API_KEY) return null;
    return { provider: "claude", model: env.AI_MODEL || CLAUDE_MODEL, key: env.ANTHROPIC_API_KEY || env.AI_API_KEY };
  }
  if (["local", "ollama", "openai", "openai-compatible"].includes(provider)) {
    if (!env.AI_BASE_URL || !env.AI_MODEL) return null;
    return { provider: "local", model: env.AI_MODEL, base: env.AI_BASE_URL.replace(/\/$/, ""), key: env.AI_API_KEY || "" };
  }
  return null;
}

/** The first JSON object or array in a reply (models sometimes wrap it in prose or ``` fences). */
export function parseJson(text) {
  const s = String(text || "");
  const start = s.search(/[[{]/);
  if (start < 0) throw new Error("The AI reply had no JSON.");
  const open = s[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(s.slice(start, i + 1));
  }
  throw new Error("The AI reply was cut off.");
}

/**
 * createAi(env, fetch) → { ready, label, json({ system, prompt, maxTokens }) }.
 * Tests pass their own `ask` to answer without a model.
 */
export function createAi(env = process.env, fetchFn = (...a) => fetch(...a), ask = null) {
  const s = aiSettings(env);
  const timeoutMs = Number(env.AI_TIMEOUT_MS) || (s?.provider === "local" ? 180000 : 90000);
  async function text({ system, prompt, maxTokens = 2000 }) {
    if (ask) return ask({ system, prompt, maxTokens });
    if (!s) throw new Error("AI is not set up.");
    const signal = AbortSignal.timeout(timeoutMs);
    if (s.provider === "claude") {
      const r = await fetchFn("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal,
        headers: { "content-type": "application/json", "x-api-key": s.key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: s.model, max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }] }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Claude answered ${r.status}: ${data?.error?.message || ""}`.trim());
      return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    }
    const r = await fetchFn(`${s.base}/chat/completions`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json", ...(s.key ? { authorization: `Bearer ${s.key}` } : {}) },
      body: JSON.stringify({
        model: s.model,
        max_tokens: maxTokens,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`The local AI answered ${r.status}: ${data?.error?.message || data?.error || ""}`.trim());
    return data.choices?.[0]?.message?.content ?? "";
  }
  return {
    ready: Boolean(s || ask),
    label: ask ? "test" : s ? `${s.provider === "claude" ? "Claude" : "Local AI"} (${s.model})` : null,
    /** Asks for JSON; one retry when the reply does not parse. */
    async json(req) {
      let last;
      for (let i = 0; i < 2; i++) {
        try {
          return parseJson(
            await text({ ...req, system: `${req.system}\nAnswer with JSON only, no other text.` }),
          );
        } catch (e) {
          last = e;
        }
      }
      throw last;
    },
  };
}
