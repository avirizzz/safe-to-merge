const ICONS: Record<string, string> = {
  arsonist: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2-4 .2 1.3.8 2 1.7 2.2C10 8 10.5 5.5 12 3Z"/>',
  investigator: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  medic: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5Z"/>',
  "fire-marshal": '<path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6Z"/><path d="m9 12 2 2 4-4"/>',
  reporter: '<path d="M6 3h9l4 4v14H6Z"/><path d="M9 12h7M9 16h7M9 8h3"/>',
  guard: '<path d="M2 12h5l2-6 4 12 2-6h7"/>',
};

export function crewIcon(name: string): string {
  const known = ICONS[name];
  return `<span class="crew-icon icon-${known === undefined ? "other" : name}" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${known ?? '<circle cx="12" cy="12" r="6"/>'}</svg></span>`;
}
