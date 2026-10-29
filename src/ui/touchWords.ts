/**
 * The tools' hints and the server's answers are written for a mouse ("Click a junction", "Click again for
 * more"). On a touchscreen they say tap (the mobile playtest). Not "right-click" or "Ctrl-click", which have
 * no finger version and are left as they are.
 */
export function tapWords(text: string): string {
  return text.replace(/(?<![-\w])([Cc])lick(s|ed|ing)?\b/g, (_, c: string, end?: string) =>
    `${c === 'C' ? 'T' : 't'}ap${end === 'ed' ? 'ped' : end === 'ing' ? 'ping' : end ?? ''}`);
}
