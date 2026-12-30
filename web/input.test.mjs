// What the keys and the mouse ask of the character and the camera (src/input.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';

const built = await build({ configFile: false, logLevel: 'silent', build: { write: false, ssr: 'src/input.ts', minify: false }, ssr: { noExternal: true } });
globalThis.location = { search: '' };
globalThis.window = { addEventListener() {} };
globalThis.localStorage = { getItem: () => null, setItem() {} };
const { Controls } = await import(`data:text/javascript;base64,${Buffer.from(built.output[0].code).toString('base64')}`);

const DT = 1 / 60;
function setUp(type) {
  const held = new Set(), on = {};
  const controls = new Controls({ addEventListener: (name, f) => { on[name] = f; }, setPointerCapture() {}, releasePointerCapture() {} }, { held: (id) => held.has(id) });
  controls.setMovementType(type);
  let rot = 0;
  return {
    controls,
    hold: (...ids) => { held.clear(); ids.forEach((id) => held.add(id)); },
    press: (buttons) => on.pointerdown({ buttons, clientX: 0, clientY: 0, pointerId: 1 }),
    release: () => on.pointerup({ buttons: 0, pointerId: 1 }),
    run: (seconds) => {
      let move;
      for (let t = 0; t < seconds; t += DT) { move = controls.movement(DT, rot); if (!Number.isNaN(move.facing)) rot = move.facing; }
      return move;
    },
  };
}
const near = (a, b, within = 1e-6) => assert.ok(Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < within, `${a} is not ${b}`);
const heading = (m) => Math.atan2(m.x, m.z);

test('Standard: with the right button held the character faces the view and the turn keys strafe', () => {
  const s = setUp('standard');
  s.controls.yaw = 1; s.press(2); s.hold('move.right');
  const m = s.run(0.5);
  near(m.facing, 1); near(s.controls.yaw, 1);
  near(heading(m), 1 - Math.PI / 2);
  assert.ok(Math.abs(Math.hypot(m.x, m.z) - 1) < 1e-6, 'at full speed');
});

test('Standard: without it the turn keys turn character and camera together', () => {
  const s = setUp('standard');
  s.controls.yaw = 0; s.hold('move.left');
  const m = s.run(0.5);
  assert.equal(Math.hypot(m.x, m.z), 0);
  assert.ok(m.facing > 1); near(s.controls.yaw, m.facing);
});

test('Standard: the camera comes back behind the character when it moves, not while it is looked around', () => {
  const s = setUp('standard');
  s.controls.yaw = 2.5;
  s.run(1);
  near(s.controls.yaw, 2.5);
  s.press(1); s.hold('move.forward');
  near(heading(s.run(1)), 0); near(s.controls.yaw, 2.5);
  s.release();
  near(heading(s.run(2)), 0); near(s.controls.yaw, 0, 0.02);
});

test('Standard: walking backwards is slow and keeps the facing', () => {
  const s = setUp('standard');
  s.controls.yaw = 0; s.hold('move.back');
  const m = s.run(0.2);
  near(m.facing, 0); assert.ok(m.z < 0 && Math.hypot(m.x, m.z) < 0.5);
});

test('Legacy: the keys go by the camera, which stays where it is', () => {
  const s = setUp('legacy');
  s.controls.yaw = 1; s.hold('move.right');
  near(heading(s.run(1)), 1 - Math.PI / 2); near(s.controls.yaw, 1);
});
