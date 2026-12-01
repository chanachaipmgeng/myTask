/**
 * Reversible pseudonymisation of people's names and emails for text sent to an LLM
 * (PDPA, Enterprise P0 #3). Names become stable aliases like "บุคคล-03"; the reply is
 * mapped back before it reaches the user, so the model never sees who is who.
 */
export interface MaskablePerson {
  id: string;
  nickname?: string | null;
  fullName?: string | null;
  email?: string | null;
  gitlabUsername?: string | null;
}

const MIN_TOKEN_LENGTH = 2;

export class PiiMasker {
  private readonly forward: Array<{ token: string; alias: string }> = [];
  private readonly reverse = new Map<string, string>();

  constructor(people: readonly MaskablePerson[]) {
    const sorted = [...people].sort((a, b) => a.id.localeCompare(b.id));
    sorted.forEach((person, index) => {
      const alias = `บุคคล-${String(index + 1).padStart(2, '0')}`;
      const display = (person.nickname || person.fullName || '').trim();
      if (display) this.reverse.set(alias, display);
      for (const raw of [person.fullName, person.nickname, person.email, person.gitlabUsername]) {
        const token = (raw ?? '').trim();
        if (token.length >= MIN_TOKEN_LENGTH) {
          this.forward.push({ token, alias });
        }
      }
    });
    // Longest first so "Somchai Jaidee" is replaced before "Somchai".
    this.forward.sort((a, b) => b.token.length - a.token.length);
  }

  mask(text: string): string {
    let out = text;
    for (const { token, alias } of this.forward) {
      if (!out.includes(token)) continue;
      if (/^[\x20-\x7e]+$/.test(token)) {
        // Latin names/emails: whole-word only, so "Ae" does not eat the middle of "Aero".
        if (token.length < 3) continue;
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(`(?<![A-Za-z0-9_.@-])${escaped}(?![A-Za-z0-9_-])`, 'g'), alias);
      } else {
        out = out.split(token).join(alias);
      }
    }
    return out;
  }

  unmask(text: string): string {
    return text.replace(/บุคคล-\d{2,}/g, (alias) => this.reverse.get(alias) ?? alias);
  }
}
