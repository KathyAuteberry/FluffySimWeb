import * as THREE from 'three';
import type { RadialBlur } from './vfx';

const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LEVELS = 5;

// Lit surfaces leave their shader as display values, through a filmic curve that deepens the darks,
// because the game mixes its effects in display brightness over the finished surfaces. Effects are
// display values already and leave this out (see vfx.ts).
THREE.ShaderChunk.colorspace_fragment = `{
  vec3 x = max(gl_FragColor.rgb, 0.0);
  gl_FragColor.rgb = sRGBTransferOETF(vec4(clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0), 1.0)).rgb;
}`;

// The frame's way to the screen. The scene draws into an HDR target in display values, so effects
// add up past white as the game's do; then the live radial blur smears it, and what is brighter
// than the threshold glows around itself.
//
// UNVERIFIED readings of the radial blur effector's fields, matched by eye to the game:
// - radii count half the screen's height from the blur's centre: the blur ramps in from the
//   inner radius to full at the outer one, curved by gradation (0: full everywhere);
// - length is the share of the way to the centre each pixel's streak reaches;
// - strength mixes the streak over the sharp frame.
export class ScreenPipeline {
  // UNVERIFIED: all matched to game footage of one arena. Saturation, contrast and gain stand in for
  // the game's own colour grading, which is not extracted; spill is how much of what passes white pales it.
  readonly look = { threshold: 1, knee: 0.3, bloom: 0.2, saturation: 1.05, contrast: 1.1, gain: 0.95, spill: 0.2 };
  // The weather's colour filter: brightness, contrast, and the ends of its curve, outside which colours move halfway
  // to black or white. Only a weather that bends the curve uses it: the fitted grading above already
  // holds the others' small brightness and contrast.
  readonly filter = new THREE.Vector4(0, 0, 0, 1);
  // The recordings of some duties went through a ReShade colour preset: cooler greys, stronger colours. With this on,
  // the fitted grading stays out and the preset's own curve, as a polynomial near it, comes last.
  readonly preset = { value: false };
  private readonly scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private blurred: THREE.WebGLRenderTarget | null = null;
  private readonly mips = Array.from({ length: LEVELS }, () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));

  private readonly blurMaterial = pass({
    tScene: { value: null }, center: { value: new THREE.Vector2() }, aspect: { value: 1 },
    blurLength: { value: 0 }, strength: { value: 0 }, gradation: { value: 0 }, inner: { value: 0 }, outer: { value: 0 },
  }, `
    uniform sampler2D tScene;
    uniform vec2 center;
    uniform float aspect, blurLength, strength, gradation, inner, outer;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - center;
      float r = length(vec2(d.x * aspect, d.y)) * 2.0;
      float ramp = outer > inner ? clamp((r - inner) / (outer - inner), 0.0, 1.0) : 1.0;
      float mask = gradation > 0.0 ? pow(ramp, gradation) : 1.0;
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec3 sum = vec3(0.0);
      for (int i = 0; i < 32; i++) sum += texture2D(tScene, center + d * (1.0 - blurLength * (float(i) + jitter) / 32.0)).rgb;
      gl_FragColor = vec4(mix(texture2D(tScene, vUv).rgb, sum / 32.0, clamp(strength * mask, 0.0, 1.0)), 1.0);
    }`);

  // Four bilinear taps; the first level also keeps only what passes the threshold, weighted so a
  // single overbright pixel does not flicker.
  private readonly downMaterial = pass({ tScene: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: -1 }, knee: { value: 0 } }, `
    uniform sampler2D tScene;
    uniform vec2 texel;
    uniform float threshold, knee;
    varying vec2 vUv;
    vec4 tap(vec2 o) {
      vec3 c = clamp(texture2D(tScene, vUv + o * texel).rgb, 0.0, 64.0);
      if (threshold < 0.0) return vec4(c, 1.0);
      float b = max(c.r, max(c.g, c.b));
      float soft = clamp(b - threshold + knee, 0.0, 2.0 * knee);
      c *= max(b - threshold, soft * soft / (4.0 * knee + 1e-4)) / max(b, 1e-4);
      return vec4(c, 1.0) / (1.0 + b);
    }
    void main() {
      vec4 s = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
      gl_FragColor = vec4(s.rgb / s.a, 1.0);
    }`);

  private readonly upMaterial = pass({ tScene: { value: null }, texel: { value: new THREE.Vector2() } }, `
    uniform sampler2D tScene;
    uniform vec2 texel;
    varying vec2 vUv;
    void main() {
      vec3 s = texture2D(tScene, vUv).rgb * 4.0;
      for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) s += texture2D(tScene, vUv + vec2(float(x), float(y)) * texel).rgb;
      s += 2.0 * (texture2D(tScene, vUv + vec2(texel.x, 0.0)).rgb + texture2D(tScene, vUv - vec2(texel.x, 0.0)).rgb
        + texture2D(tScene, vUv + vec2(0.0, texel.y)).rgb + texture2D(tScene, vUv - vec2(0.0, texel.y)).rgb);
      gl_FragColor = vec4(s / 16.0, 1.0);
    }`, THREE.AdditiveBlending);

  private readonly outMaterial = pass({ tScene: { value: null }, tBloom: { value: null }, strength: { value: 0 }, grade: { value: new THREE.Vector4() }, filmed: { value: this.filter }, preset: this.preset }, `
    uniform sampler2D tScene, tBloom;
    uniform float strength;
    uniform vec4 grade, filmed;
    uniform bool preset;
    varying vec2 vUv;
    void main() {
      vec3 c = max(texture2D(tScene, vUv).rgb, 0.0) + strength * texture2D(tBloom, vUv).rgb;
      c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, grade.x), 0.0) * grade.z;
      c = 0.35 * pow(c / 0.35, vec3(grade.y));
      c += grade.w * max(0.0, max(c.r, max(c.g, c.b)) - 1.0);
      if (filmed.z > 0.0) {
        c = clamp(c, 0.0, 1.0);
        c = mix(mix(c * 0.5, (c - filmed.z) * (0.5 / (filmed.w - filmed.z) + 0.5) + filmed.z * 0.5, step(filmed.z, c)), c * 0.5 + 0.5, step(filmed.w + 1e-6, c));
        c = (c * (1.0 - filmed.x) + filmed.x - 0.5) / (1.0 - filmed.y) + 0.5;
      }
      if (preset) {
        c = clamp(c, 0.0, 1.0);
        c = vec3(0.856, 0.021, 0.083) * c.r + vec3(0.051, 0.761, 0.043) * c.g + vec3(-0.046, 0.046, 0.782) * c.b
        + vec3(1.270, -0.462, -0.526) * c.r * c.r + vec3(-0.388, 1.476, -0.404) * c.g * c.g + vec3(-0.525, -0.912, 1.531) * c.b * c.b
        + vec3(0.433, 0.140, -0.425) * c.r * c.g + vec3(-0.869, 0.131, 0.431) * c.g * c.b + vec3(0.183, -0.071, 0.288) * c.b * c.r
        + vec3(-1.758, 0.721, 0.742) * c.r * c.r * c.r + vec3(0.624, -1.758, 0.648) * c.g * c.g * c.g + vec3(0.923, 1.251, -1.934) * c.b * c.b * c.b
        + vec3(0.791, -1.044, 0.262) * c.r * c.r * c.g + vec3(1.334, 0.117, -1.083) * c.r * c.r * c.b + vec3(-1.152, 0.839, 0.107) * c.g * c.g * c.r
        + vec3(0.531, 1.016, -1.120) * c.g * c.g * c.b + vec3(-1.310, -0.260, 0.862) * c.b * c.b * c.r + vec3(0.342, -1.281, 0.830) * c.b * c.b * c.g
        + vec3(-0.203, 0.343, -0.126) * c.r * c.g * c.b;
      }
      gl_FragColor = vec4(c, 1.0);
    }`);

  private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.outMaterial);
  private readonly quadScene = new THREE.Scene().add(this.quad);
  private readonly quadCamera = new THREE.OrthographicCamera();
  private readonly size = new THREE.Vector2();
  private readonly ndc = new THREE.Vector3();

  // Runs the passes only some moments ask for, so the first of them doesn't wait for a shader.
  warm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    this.begin(renderer);
    const center = camera.getWorldDirection(new THREE.Vector3()).add(camera.position);
    this.applyBlur(renderer, { center, length: 0, strength: 0, gradation: 0, inner: 0, outer: 0 }, camera);
    renderer.setRenderTarget(null);
  }

  begin(renderer: THREE.WebGLRenderer): void {
    renderer.getDrawingBufferSize(this.size);
    const { x, y } = this.size;
    if (this.scene.width !== x || this.scene.height !== y) {
      this.scene.setSize(x, y);
      this.blurred?.setSize(x, y);
      this.mips.forEach((m, i) => m.setSize(Math.max(1, x >> (i + 1)), Math.max(1, y >> (i + 1))));
    }
    renderer.setRenderTarget(this.scene);
  }

  end(renderer: THREE.WebGLRenderer, blur: RadialBlur | null, camera: THREE.Camera): void {
    renderer.autoClear = false;
    const frame = this.applyBlur(renderer, blur, camera);
    const down = this.downMaterial.uniforms, up = this.upMaterial.uniforms, out = this.outMaterial.uniforms;
    let from = frame;
    this.mips.forEach((mip, i) => {
      down.tScene.value = from.texture;
      down.texel.value.set(1 / from.width, 1 / from.height);
      down.threshold.value = i === 0 ? this.look.threshold : -1;
      down.knee.value = this.look.knee;
      this.draw(renderer, this.downMaterial, mip);
      from = mip;
    });
    for (let i = LEVELS - 1; i > 0; i--) {
      up.tScene.value = this.mips[i].texture;
      up.texel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.draw(renderer, this.upMaterial, this.mips[i - 1]);
    }
    out.tScene.value = frame.texture;
    out.tBloom.value = this.mips[0].texture;
    out.strength.value = this.look.bloom;
    if (this.preset.value) out.grade.value.set(1, 1, 1, this.look.spill);
    else out.grade.value.set(this.look.saturation, this.look.contrast, this.look.gain, this.look.spill);
    this.draw(renderer, this.outMaterial, null);
  }

  private applyBlur(renderer: THREE.WebGLRenderer, blur: RadialBlur | null, camera: THREE.Camera): THREE.WebGLRenderTarget {
    if (!blur || this.ndc.copy(blur.center).project(camera).z > 1) return this.scene;
    this.blurred ??= new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType, depthBuffer: false });
    const u = this.blurMaterial.uniforms;
    u.tScene.value = this.scene.texture;
    u.center.value.set(this.ndc.x * 0.5 + 0.5, this.ndc.y * 0.5 + 0.5);
    u.aspect.value = this.size.x / Math.max(1, this.size.y);
    u.blurLength.value = blur.length;
    u.strength.value = blur.strength;
    u.gradation.value = blur.gradation;
    u.inner.value = blur.inner;
    u.outer.value = blur.outer;
    this.draw(renderer, this.blurMaterial, this.blurred);
    return this.blurred;
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
  }
}

function pass(uniforms: Record<string, THREE.IUniform>, fragmentShader: string, blending: THREE.Blending = THREE.NoBlending): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, blending, depthTest: false, depthWrite: false, toneMapped: false });
}
