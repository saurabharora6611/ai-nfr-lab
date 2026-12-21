# ai-nfr-lab
Lab to test your AI app's non-functional requirements

## Live AI Lab (live model calls)

The **Live AI Lab** page calls a real model so latency, cost, prompt-injection
security and observability show up as live numbers. It works three ways:

1. **Inside Claude** (the claude.ai artifact): calls Claude through the viewer's own Claude account. No key needed.
2. **On Vercel**: calls the serverless function `api/llm.js`, which uses a free-tier [Groq](https://console.groq.com) key.
3. **Offline**: if neither is available, it falls back to simulated data.

### Set up the free key on Vercel

1. Sign up at https://console.groq.com and create a key at https://console.groq.com/keys (free tier, no card needed at time of writing; check current terms).
2. In Vercel: Project > Settings > Environment Variables, add `GROQ_API_KEY` with that key for Production (and Preview if wanted).
3. Redeploy (Deployments > ... > Redeploy). The page banner then says "Live: Groq free tier".

Optional: `GROQ_MODEL_SMALL` (default `openai/gpt-oss-20b`), `GROQ_MODEL_LARGE` (default `openai/gpt-oss-120b`), `ALLOWED_ORIGINS`.
The key stays on the server. The function caps prompt size and output tokens and limits each IP to 20 calls a minute.
