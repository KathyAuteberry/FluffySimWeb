// What starts with a slash in the chat is for the page and never goes out as it was typed.

// The command's name in small letters, or null for an ordinary message. A Japanese keyboard's wide slash counts.
export function command(text: string): string | null {
  const [word] = text.normalize('NFKC').trim().split(/\s/);
  return word.startsWith('/') ? word.slice(1).toLowerCase() : null;
}

export const BUSTS = [
  '{name} has installed Cammy. The rest of you see walls, {name} sees the whole datacenter.',
  'Cammy is on for {name}, who would like it known that this is purely for the scenery.',
  '{name}’s camera has left the arena. {name} is expected to follow shortly.',
  'If {name} calls out something nobody else can see, that’s because {name} has Cammy on.',
  '{name} now has a bird’s-eye view. No further excuses will be accepted from {name}.',
  '{name} turned Cammy on and can no longer tell the party members apart. Please wave.',
  'The {name} in the rain picked up their bag of secrets and journeyed up the mountainside. Nothing was ever heard from them again, except for the sound of /cammy.',
  '{name} is preparing to clear TOP like UNNAMED_ did. Congratulations!',
  'Congratulations, {name}! Your application to UNNAMED_ has been received.',
  '{name} is one zoom adjustment away from a world first.',
  'Enemy UAV overhead! {name} has been spotted using unauthorized reconnaissance equipment.',
  'Friendly UAV inbound! Wait, that’s just {name} cheating.',
  'Counter-UAV deployed. Unfortunately, {name} can still see everything.',
  '{name} has unlocked the Ultimate difficulty: Ultra Wide Edition.',
  '{name} has discovered a new strat: Seeing the Entire Arena.',
  '{name} has discovered the secret ninth role: Observer.',
  '{name} is now eligible for the World Race disqualification category.',
  '{name} has successfully bypassed the mechanic known as Camera Limitations.',
  '{name} has enabled spectator mode while remaining in combat.',
  '{name} is playing on a monitor that hasn’t been invented yet.',
  '{name} has activated Google Earth mode.',
  '{name} is looking at the fight from the perspective of the Moon.',
  '{name} can now see the server tick.',
  '{name} has discovered that the arena is actually quite small.',
  '{name} has zoomed out of the game and into real life.',
  '{name} can now see the developers watching.',
  '{name} has requested permission to zoom out further. Permission denied.',
  '{name} has achieved visual contact with the next expansion.',
  '{name} can see the entire arena now and yet is STILL standing in the wrong part of it.',
  '{name} turned on Cammy and will still die to the first mechanic.',
  '{name} zoomed out to find the safe spot. It was wherever {name} wasn’t.',
  '{name} says it’s “just a camera plugin”. {name} has said that about eleven other plugins.',
];

export const bust = (name: string, roll = Math.random()): string => BUSTS[Math.floor(roll * BUSTS.length)].replaceAll('{name}', () => name);
