import * as THREE from 'three';

// Havok multiplies scales bone by bone, axis by axis, and never applies a parent's scale to where its
// child sits; the animations are made for that. three.js multiplies whole matrices, which pulls the
// joints of a scaled limb together and shears it.
interface Placed { at: THREE.Vector3; turn: THREE.Quaternion; scale: THREE.Vector3 }

const matrix = new THREE.Matrix4();
const placed = new WeakMap<THREE.Object3D, Placed>();

export function poseLikeHavok(object: THREE.Object3D, clips: THREE.AnimationClip[]): void {
  if (!clips.some((c) => c.tracks.some((t) => t.name.endsWith('.scale') && t.values.some((v) => Math.abs(v - 1) > 0.01)))) return;
  object.traverse((o) => {
    if (!(o as THREE.Bone).isBone || placed.has(o)) return;
    placed.set(o, { at: new THREE.Vector3(), turn: new THREE.Quaternion(), scale: new THREE.Vector3() });
    o.updateMatrixWorld = () => {
      place(o);
      for (const child of o.children) child.updateMatrixWorld(true);
    };
    o.updateWorldMatrix = (parents, children) => {
      if (parents) o.parent?.updateWorldMatrix(true, false);
      place(o);
      if (children) for (const child of o.children) child.updateWorldMatrix(false, true, true);
    };
  });
}

function place(bone: THREE.Object3D): void {
  const own = placed.get(bone)!, parent = bone.parent!, over = placed.get(parent);
  own.at.copy(bone.position); own.turn.copy(bone.quaternion); own.scale.copy(bone.scale);
  let base = parent;
  if (over) {
    own.at.applyQuaternion(over.turn).add(over.at);
    own.turn.premultiply(over.turn);
    own.scale.multiply(over.scale);
    while (placed.has(base)) base = base.parent!;
  }
  bone.matrixWorld.multiplyMatrices(base.matrixWorld, matrix.compose(own.at, own.turn, own.scale));
}
