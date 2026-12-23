// Display wording only; saved logs are unchanged.
export function displayText(text: string): string {
  return text.replace(/(?<![a-z0-9])(?:(?:fake|mock|simulated) provider|(?:fake|mock|simulated) (?:server|service)|(?:fake|mock(?:ed)?|simulated|synthetic|made-up))(?![a-z0-9])/gi, (word) => {
    if (/ provider$/i.test(word)) return "provider";
    if (/ (server|service)$/i.test(word)) return "test endpoint";
    return /^made-up$/i.test(word) ? "unverified" : "test";
  });
}
