import * as THREE from 'three';

// FFXIV-style third-person control: drag (either button) orbits, wheel zooms, WASD moves relative
// to the camera ("standard" movement), Q/E strafe-turn the camera.
export class Controls {
  yaw = Math.PI;      // camera sits south of the player, looking north
  pitch = 0.75;
  distance = 24;
  private readonly keys = new Set<string>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;

  constructor(private readonly element: HTMLElement) {
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    element.addEventListener('pointerdown', (e) => {
      this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY;
      element.setPointerCapture(e.pointerId);
    });
    element.addEventListener('pointerup', (e) => { this.dragging = false; element.releasePointerCapture(e.pointerId); });
    element.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.yaw -= (e.clientX - this.lastX) * 0.006;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (e.clientY - this.lastY) * 0.005, -0.2, 1.45);
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    element.addEventListener('wheel', (e) => {
      this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(e.deltaY * 0.001), 3, 60);
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  // World-space XZ wish direction (+X east, +Z south).
  movement(): THREE.Vector2 {
    let fwd = 0, side = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) side += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) side -= 1;
    if (fwd === 0 && side === 0) return new THREE.Vector2();
    // The camera looks along (sin yaw, cos yaw) on the ground; right is that turned clockwise
    // seen from above.
    const f = new THREE.Vector2(Math.sin(this.yaw), Math.cos(this.yaw));
    const r = new THREE.Vector2(-f.y, f.x);
    return f.multiplyScalar(fwd).add(r.multiplyScalar(side)).normalize();
  }

  tick(dt: number): void {
    if (this.keys.has('KeyQ')) this.yaw += dt * 2;
    if (this.keys.has('KeyE')) this.yaw -= dt * 2;
  }

  apply(camera: THREE.PerspectiveCamera, target: THREE.Vector3): void {
    const back = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    const eye = target.clone().add(new THREE.Vector3(0, 1.4, 0));
    camera.position.copy(eye).addScaledVector(back, this.distance);
    camera.lookAt(eye);
  }
}
