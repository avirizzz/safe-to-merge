# Deploy the archived dashboard to Vercel

The bundle contains the Trial 3 and six-hour Morning Briefs, recordings, technical PDFs, linked evidence, and one server-side `/ask` function. It excludes the crew, local state, `.env`, and raw Tirion transcripts. The two source archives are not changed.

From the repository root, build into a fresh ignored directory:

```sh
node src/dashboard/build-vercel.ts   # writes tmp/dashboard-vercel
```

Sign in with `npx vercel login`. In `tmp/dashboard-vercel`, link a Vercel project with `npx vercel link`. In that project's **Production** environment variables, set:

- `GROQ_API_KEY`: paste the key directly into Vercel as a sensitive environment variable, never in chat or source.
- `DASHBOARD_CHAT_MODEL`: optional Groq model ID with JSON mode; defaults to `openai/gpt-oss-120b`.

Chat requires no sign-in. Both runs share a best-effort limit of 20 requests per IP address in a rolling hour per Vercel function instance. Visitors on the same public IP share the limit. Instance restarts and scaling can reset or split the count.

Run `npx vercel deploy --prebuilt --prod` inside `tmp/dashboard-vercel`. It sends the generated [Build Output](https://vercel.com/docs/build-output-api/primitives), not the repository. If rebuilding, use a fresh directory or remove only the old generated `.vercel/output` folder. The public root opens Trial 3; both archives are available in the navigation. Chat is disabled server-side until configured.
