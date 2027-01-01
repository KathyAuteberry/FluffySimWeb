export interface Spot { x: number; z: number }
export interface Ground { range: number; radius: number }

// The point for an action placed on the ground: under the pointer, or where the way there leaves the action's range.
export function held(player: Spot, pointer: Spot, range: number): Spot {
  const x = pointer.x - player.x, z = pointer.z - player.z, far = Math.hypot(x, z);
  return far <= range ? { ...pointer } : { x: player.x + (x / far) * range, z: player.z + (z / far) * range };
}

// A ground action between its first press and its place. The same button again places it just as a click does.
export class Placing {
  button: number | null = null;
  ground: Ground | null = null;
  private readonly use: (button: number, spot: Spot) => void;
  constructor(use: (button: number, spot: Spot) => void) { this.use = use; }

  get active(): boolean { return this.button !== null; }

  // True when the press is dealt with here. `ground`: null for an action that is not placed.
  press(button: number, ground: Ground | null, player: Spot | null, pointer: Spot | null): boolean {
    if (this.button === button) { this.confirm(player, pointer); return true; }
    this.cancel();
    if (!ground) return false;
    this.button = button; this.ground = ground;
    return true;
  }

  spot(player: Spot | null, pointer: Spot | null): Spot | null {
    return this.ground && player ? held(player, pointer ?? player, this.ground.range) : null;
  }

  confirm(player: Spot | null, pointer: Spot | null): boolean {
    const at = this.spot(player, pointer), button = this.button;
    if (button === null) return false;
    this.cancel();
    if (at) this.use(button, at);
    return true;
  }

  // The left button places it, the right one takes it away; true when the click was for the circle.
  click(button: number, player: Spot | null, pointer: Spot | null): boolean {
    return button === 0 ? this.confirm(player, pointer) : button === 2 && this.cancel();
  }

  key(code: string): boolean { return code === 'Escape' && this.cancel(); }

  cancel(): boolean {
    const was = this.active;
    this.button = null; this.ground = null;
    return was;
  }
}
