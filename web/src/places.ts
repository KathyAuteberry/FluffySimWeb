// Where the launchers put the game, for visitors who never had to look for it.
export type System = 'windows' | 'mac' | 'linux';
export interface Place { name: string; path: string }

const SE = 'SquareEnix\\FINAL FANTASY XIV - A Realm Reborn\\game';

// XIVLauncher takes over an existing installation, so on Windows it has no place of its own.
export const PLACES: Record<System, Place[]> = {
  windows: [
    { name: 'Square Enix launcher or XIVLauncher', path: `C:\\Program Files (x86)\\${SE}` },
    { name: 'Steam', path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\FINAL FANTASY XIV Online\\game' },
  ],
  mac: [
    { name: 'XIV on Mac', path: '~/Library/Application Support/XIV on Mac/ffxiv/game' },
    { name: 'Square Enix’s Mac version', path: `~/Library/Application Support/FINAL FANTASY XIV ONLINE/Bottles/published_Final_Fantasy/drive_c/Program Files (x86)/${SE.replaceAll('\\', '/')}` },
  ],
  linux: [
    { name: 'XIVLauncher', path: '~/.xlcore/ffxiv/game' },
    { name: 'Steam', path: '~/.local/share/Steam/steamapps/common/FINAL FANTASY XIV Online/game' },
  ],
};

export const SYSTEM_NAMES: Record<System, string> = { windows: 'Windows', mac: 'Mac', linux: 'Linux' };

export const HOW_TO_PASTE: Record<System, string> = {
  windows: 'Copy a path, press the button above, paste it into the address bar at the top of the window that opens, and press Enter. The folder may look empty there; that is normal.',
  mac: 'Copy a path, press the button above, then press ⇧⌘G in the window that opens, paste it and press Return.',
  linux: 'Copy a path, press the button above, then press Ctrl+L in the window that opens and paste it. ~ is your home folder, and Ctrl+H shows hidden folders.',
};

export function systemOf(platform: string): System {
  return /mac/i.test(platform) ? 'mac' : /linux|x11|cros/i.test(platform) ? 'linux' : 'windows';
}
