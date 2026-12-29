// What starts with a slash in the chat is for the page and never goes out as it was typed.

// The command's name in small letters, or null for an ordinary message. A Japanese keyboard's wide slash counts.
export function command(text: string): string | null {
  const [word] = text.normalize('NFKC').trim().split(/\s/);
  return word.startsWith('/') ? word.slice(1).toLowerCase() : null;
}

export const BUSTS = [
  '{name} has installed Cammy. The rest of you see walls, {name} sees the whole datacenter.',
  '{name} typed /cammy. From up there, everyone’s positioning looks like a suggestion.',
  'Cammy is on for {name}, who would like it known that this is purely for the scenery.',
  '{name} has zoomed out so far that your next mistake will be seen before you make it.',
  '{name}’s camera has left the arena. {name} is expected to follow shortly.',
  'If {name} calls out something nobody else can see, that’s because {name} has Cammy on.',
  '{name} now has a bird’s-eye view. No further excuses will be accepted from {name}.',
  '{name} turned Cammy on and can no longer tell the party members apart. Please wave.',
  '{name} is using Cammy. This message was not {name}’s idea.',
  'Somewhere far above us, {name} is looking down with Cammy on. Say hello, it’s a long way up.',
];

export const bust = (name: string, roll = Math.random()): string => BUSTS[Math.floor(roll * BUSTS.length)].replaceAll('{name}', () => name);
