/** The smallest possible WebGL painter for a drawing that bends: pictures on meshes, back to front. */
export interface PackInfo {
  scale: number;
  layers: Record<string, { file: string; box: Box }>;
  meshes: Record<string, { layer: string; points: number }>;
  data: Record<string, { at: number; n: number; kind: "f32" | "u16" | "i8" }>;
}
export type Box = [number, number, number, number];
export interface Picture { texture: WebGLTexture; box: Box }

/** Benny's drawings, cut into layers by studio/puppet/pack.py. */
export class Pack<T extends PackInfo = PackInfo> {
  private constructor(readonly info: T, private bytes: ArrayBuffer, private images: Map<string, ImageBitmap>) {}
  static async load<T extends PackInfo>(base: string): Promise<Pack<T> | null> {
    const answer = await fetch(`${base}puppet.json`).catch(() => null);
    if (!answer?.ok || !answer.headers.get("content-type")?.includes("json")) return null;
    const info = (await answer.json()) as T, images = new Map<string, ImageBitmap>();
    const [bytes] = await Promise.all([
      fetch(`${base}puppet.bin`).then((r) => r.arrayBuffer()),
      ...Object.entries(info.layers).map(async ([name, l]) => { images.set(name, await createImageBitmap(await (await fetch(base + l.file)).blob(), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" })); }),
    ]);
    return new Pack(info, bytes, images);
  }
  has(name: string) { return name in this.info.data || name in this.info.meshes; }
  numbers(name: string) { const d = this.info.data[name]; return new Float32Array(this.bytes, d.at, d.n); }
  indices(name: string) { const d = this.info.data[name]; return new Uint16Array(this.bytes, d.at, d.n); }
  signs(name: string) { const d = this.info.data[name]; return new Int8Array(this.bytes, d.at, d.n); }
  image(name: string) { return this.images.get(name)!; }
  /** Once they are on the graphics chip, the copies in memory can go. */
  forget() { for (const i of this.images.values()) i.close(); this.images.clear(); }
}

const VERTEX = `#version 300 es
in vec2 at; in vec3 of; uniform vec4 view; out vec3 g;
void main() { g = of; gl_Position = vec4(at * view.xy + view.zw, 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float; in vec3 g; out vec4 c; uniform vec4 light; uniform float alpha;
vec4 lit(vec4 q) { return vec4(q.rgb * light.rgb, q.a) * alpha; }
`;
const box = (n: string) => `vec4 ${n}At(vec2 p) { return texture(${n}, (p - ${n}Box.xy) * ${n}Box.zw, sharp); }`;
const SHADERS = {
  /** A layer of the drawing. g.z fades it. */
  sprite: `const float sharp = -.6; uniform sampler2D a; uniform vec4 aBox; ${box("a")} void main() { c = lit(aAt(g.xy) * g.z); }`,
  /** One plain colour: ink lines, the dark of his mouth. g.z fades it. */
  plain: `uniform vec4 ink; void main() { c = lit(vec4(ink.rgb * ink.a, ink.a) * g.z); }`,
  /** Lids: the skin of closed eyes grows in where the open eye was. */
  skin: `const float sharp = 0.; uniform sampler2D a, b, z; uniform vec4 aBox, bBox, zBox; uniform vec3 how; ${box("a")} ${box("b")} ${box("z")}
    void main() { vec4 m = zAt(g.xy); float k = max(m.r * how.x, m.g * how.y); c = lit(vec4(mix(aAt(g.xy).rgb, bAt(g.xy).rgb, how.z), 1.) * k); }`,
  /** The eye: white, iris with a pupil that grows, and the light in it. g.z is how far below the lid this is. */
  eye: `const float sharp = 0.; uniform sampler2D a, b, z; uniform vec4 aBox, bBox, zBox, iris; uniform vec4 look; uniform float lid; ${box("a")} ${box("b")} ${box("z")}
    void main() {
      vec2 q = g.xy - look.xy, d = (q - iris.xy) / iris.zw; float r = length(d) + 1e-4, p0 = .50, p = p0 * look.z, s = r < p ? p0 / p : r < 1. ? (p0 + (r - p) / (1. - p) * (1. - p0)) / r : 1.;
      vec4 i = bAt(iris.xy + d * s * iris.zw), w = aAt(g.xy), l = zAt(g.xy - look.xy * .62 - vec2(0., look.w));
      vec3 e = w.rgb * (1. - i.a) + i.rgb; e = e * (1. - l.a) + l.rgb; c = lit(vec4(e * (1. - lid * clamp(1. - g.z / 7., 0., 1.)), 1.));
    }`,
  /** A soft oval on the floor. */
  shadow: `uniform vec4 ink; void main() { float d = length(g.xy); c = vec4(ink.rgb, 1.) * ink.a * alpha * (1. - smoothstep(g.z, 1., d)); }`,
};
type Shader = keyof typeof SHADERS;
interface Program { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }

/** Points that move every frame, with the place in the drawing each one belongs to. */
export class Mesh {
  readonly at: Float32Array;
  constructor(private p: Painter, readonly of: Float32Array, readonly tri: Uint16Array, private moving = false) {
    const gl = p.gl;
    this.at = new Float32Array((of.length / 3) * 2);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.buffers = [gl.createBuffer()!, gl.createBuffer()!, gl.createBuffer()!];
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, this.at.byteLength, gl.STREAM_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[1]); gl.bufferData(gl.ARRAY_BUFFER, of, moving ? gl.STREAM_DRAW : gl.STATIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers[2]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }
  private vao: WebGLVertexArrayObject;
  private buffers: WebGLBuffer[];
  /** Sends the points to the graphics chip. Call once after moving them. */
  send() {
    const gl = this.p.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, this.at, gl.STREAM_DRAW);
    if (this.moving) { gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[1]); gl.bufferData(gl.ARRAY_BUFFER, this.of, gl.STREAM_DRAW); }
  }
  draw(count = this.tri.length, from = 0) { const gl = this.p.gl; gl.bindVertexArray(this.vao); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, from * 2); }
}
/** Triangles for a band of `n` points along and `rows` across. */
export function band(n: number, rows = 2, first = 0) {
  const t: number[] = [];
  for (let r = 0; r < rows - 1; r++) for (let i = 0; i < n - 1; i++) { const a = first + r * n + i, b = a + n; t.push(a, a + 1, b, a + 1, b + 1, b); }
  return t;
}

export class Painter {
  readonly gl: WebGL2RenderingContext;
  private programs = {} as Record<Shader, Program>;
  private now: Program | null = null;
  /** Colour of the light on him: 1, 1, 1 is his drawing as it is. */
  light: [number, number, number] = [1, 1, 1];
  private view: [number, number, number, number] = [1, 1, 0, 0];

  constructor(readonly canvas: HTMLCanvasElement, private wide = 1280, private high = 800) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: false });
    if (!gl) throw new Error("no WebGL2");
    this.gl = gl;
    for (const [name, source] of Object.entries(SHADERS) as [Shader, string][]) {
      const program = gl.createProgram()!;
      for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, HEAD + source]] as const) {
        const shader = gl.createShader(kind)!;
        gl.shaderSource(shader, text); gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(shader)}`);
        gl.attachShader(program, shader);
      }
      gl.bindAttribLocation(program, 0, "at"); gl.bindAttribLocation(program, 1, "of"); gl.linkProgram(program);
      const at: Program["at"] = {};
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(program, i)!; at[u.name] = gl.getUniformLocation(program, u.name); }
      this.programs[name] = { program, at };
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0);
  }

  picture(image: ImageBitmap, box: Box): Picture {
    const gl = this.gl, texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { texture, box };
  }

  /** The part of the 1280 x 800 stage the camera sees: its middle and how close it is. */
  begin(x = this.wide / 2, y = this.high / 2, zoom = 1) {
    const gl = this.gl, sx = (2 * zoom) / this.wide, sy = (-2 * zoom) / this.high;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clear(gl.COLOR_BUFFER_BIT);
    this.view = [sx, sy, -x * sx, -y * sy];
    this.now = null;
  }
  /** Another colour of light from here on. */
  tint(light: [number, number, number]) { this.light = light; this.now = null; }
  /** The next meshes take away what is there instead of painting, or paint under it. */
  mode(how: "over" | "erase" | "under") { const gl = this.gl; how === "over" ? gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA) : how === "erase" ? gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA) : gl.blendFunc(gl.ONE_MINUS_DST_ALPHA, gl.ONE); }
  /** Chooses how the next meshes are painted. */
  use(shader: Shader, set: Record<string, number | readonly number[]> = {}, pictures: Record<string, Picture> = {}, alpha = 1) {
    const gl = this.gl, p = this.programs[shader];
    if (p !== this.now) { gl.useProgram(p.program); this.now = p; gl.uniform4fv(p.at.view, this.view); if (p.at.light) gl.uniform4f(p.at.light, ...this.light, 1); }
    if (p.at.alpha) gl.uniform1f(p.at.alpha, alpha);
    for (const [k, v] of Object.entries(set)) { const at = p.at[k]; if (at) typeof v === "number" ? gl.uniform1f(at, v) : v.length === 2 ? gl.uniform2fv(at, v) : v.length === 3 ? gl.uniform3fv(at, v) : gl.uniform4fv(at, v); }
    let unit = 0;
    for (const [k, v] of Object.entries(pictures)) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.texture); gl.uniform1i(p.at[k], unit++); const b = v.box; gl.uniform4f(p.at[`${k}Box`], b[0], b[1], 1 / (b[2] - b[0]), 1 / (b[3] - b[1])); }
  }
}
