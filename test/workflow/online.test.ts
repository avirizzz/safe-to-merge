import assert from "node:assert/strict";
import { test } from "node:test";
import { internetUp } from "../../src/workflow/online.ts";

const network = (down?: string): typeof fetch => (async (url: string | URL | Request) => {
  if (new URL(String(url)).hostname === down) throw new TypeError("fetch failed");
  return new Response(null, { status: 404 });
}) as typeof fetch;

test("the internet counts as up only when GitHub, SonarQube and the model host all answer", async () => {
  assert.equal(await internetUp(network()), true);
  for (const host of ["api.github.com", "sonarcloud.io", "openrouter.ai"]) assert.equal(await internetUp(network(host)), false, host);
});
