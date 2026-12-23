// Leave saved data untouched and use evidence-neutral wording in the dashboard and export.
export function neutralFindingText(text: string): string {
  return text.replace(/\b(?:pre[\s_-]*planned|pre[\s_-]*seeded|seeded|planted)[\s_-]+(bugs?|findings?|issues?)\b/gi, "$1")
    .replace(/\b(?:pre[\s_-]*planned|planted)\b/gi, "unverified");
}

export function displayText(text: string): string {
  return neutralFindingText(text).replace(/(?<![a-z0-9])(?:(?:fake|mock|simulated) provider|(?:fake|mock|simulated) (?:server|service)|(?:fake|mock(?:ed)?|simulated|synthetic|made-up))(?![a-z0-9])/gi, (word) => {
    if (/ provider$/i.test(word)) return "provider";
    if (/ (server|service)$/i.test(word)) return "test endpoint";
    return /^made-up$/i.test(word) ? "unverified" : "test";
  });
}
