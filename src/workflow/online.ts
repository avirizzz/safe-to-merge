// Any HTTP answer counts as reachable.
const HOSTS = ["https://api.github.com", "https://sonarcloud.io", "https://openrouter.ai"];

export async function internetUp(send: typeof fetch = fetch): Promise<boolean> {
  const reached = await Promise.all(HOSTS.map((url) => send(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) }).then(() => true, () => false)));
  return reached.every(Boolean);
}
