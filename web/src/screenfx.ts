import * as THREE from 'three';
import type { RadialBlur } from './vfx';

// The game's radial blur effector, drawn as a pass over the finished frame. Only while one runs
// does the scene go through an HDR target, so the blur smears what glows past white as the game's
// does, and the frame costs nothing extra otherwise.
//
// UNVERIFIED readings of the effector's fields, matched by eye to the game:
// - radii count half the screen's height from the blur's centre: the blur ramps in from the
//   inner radius to full at the outer one, curved by gradation (0: full everywhere);
// - length is the share of the way to the centre each pixel's streak reaches;
// - strength mixes the streak over the sharp frame.
export class RadialBlurPass {
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly material = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null }, center: { value: new THREE.Vector2() }, aspect: { value: 1 },
      blurLength: { value: 0 }, strength: { value: 0 }, gradation: { value: 0 }, inner: { value: 0 }, outer: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      uniform sampler2D tScene;
      uniform vec2 center;
      uniform float aspect, blurLength, strength, gradation, inner, outer;
      varying vec2 vUv;
      void main() {
        vec2 d = vUv - center;
        float r = length(vec2(d.x * aspect, d.y)) * 2.0;
        float ramp = outer > inner ? clamp((r - inner) / (outer - inner), 0.0, 1.0) : 1.0;
        float mask = gradation > 0.0 ? pow(ramp, gradation) : 1.0;
        vec4 base = texture2D(tScene, vUv);
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 32; i++) sum += texture2D(tScene, center + d * (1.0 - blurLength * float(i) / 31.0)).rgb;
        gl_FragColor = vec4(mix(base.rgb, sum / 32.0, clamp(strength * mask, 0.0, 1.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false, toneMapped: true,
  });
  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
  private readonly quadScene = new THREE.Scene().add(this.quad);
  private readonly quadCamera = new THREE.OrthographicCamera();
  private readonly size = new THREE.Vector2();
  private readonly ndc = new THREE.Vector3();

  // Points the renderer at the HDR target when a blur is live; returns whether it did.
  begin(renderer: THREE.WebGLRenderer, blur: RadialBlur | null, camera: THREE.Camera): boolean {
    if (!blur) return false;
    this.ndc.copy(blur.center).project(camera);
    if (this.ndc.z > 1) return false;
    renderer.getDrawingBufferSize(this.size);
    if (!this.target) this.target = new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType, samples: 4 });
    else if (this.target.width !== this.size.x || this.target.height !== this.size.y) this.target.setSize(this.size.x, this.size.y);
    const u = this.material.uniforms;
    u.center.value.set(this.ndc.x * 0.5 + 0.5, this.ndc.y * 0.5 + 0.5);
    u.aspect.value = this.size.x / Math.max(1, this.size.y);
    u.blurLength.value = blur.length;
    u.strength.value = blur.strength;
    u.gradation.value = blur.gradation;
    u.inner.value = blur.inner;
    u.outer.value = blur.outer;
    renderer.setRenderTarget(this.target);
    return true;
  }

  end(renderer: THREE.WebGLRenderer): void {
    renderer.setRenderTarget(null);
    this.material.uniforms.tScene.value = this.target!.texture;
    renderer.autoClear = true;
    renderer.render(this.quadScene, this.quadCamera);
  }
}
