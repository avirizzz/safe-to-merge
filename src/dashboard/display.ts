// The persisted log is the source of truth. Only the rendered copy uses neutral terms.
export function displayText(text: string): string {
  return text.replace(/(?<![a-z0-9])(?:(?:fake|mock|simulated) provider|(?:fake|mock|simulated) (?:server|service)|(?:fake|mock(?:ed)?|simulated|synthetic|planted|made-up))(?![a-z0-9])/gi, (word) => {
    if (/ provider$/i.test(word)) return "provider";
    if (/ (server|service)$/i.test(word)) return "test endpoint";
    return /^(?:made-up|planted)$/i.test(word) ? "unverified" : "test";
  });
}
