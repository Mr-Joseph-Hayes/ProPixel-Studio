/**
 * Turns finished frames into NV12 on the graphics card and brings them back without waiting for it.
 * A frame is then 1.5 bytes a pixel in place of 4, and ffmpeg has no colours left to convert.
 */
const VERT = '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
// One output texel holds four bytes: four brightness samples on the upper rows, two colour pairs on the lower ones.
const FRAG = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D s;uniform ivec2 z;out vec4 o;
vec3 at(ivec2 q){return texelFetch(s,clamp(q,ivec2(0),z-1),0).rgb;}
float Y(vec3 c){return (16.+219.*dot(c,vec3(.2126,.7152,.0722)))/255.;}
// Colour is taken with a slightly sharpening filter, so passing video through does not soften it.
const float X[5]=float[5](-.125,.25,.75,.25,-.125),V[4]=float[4](-.125,.625,.625,-.125);
vec2 C(ivec2 q){
  vec3 c=vec3(0);
  for(int i=0;i<4;i++)for(int j=0;j<5;j++)c+=at(q+ivec2(j-2,i-1))*X[j]*V[i];
  c=clamp(c,0.,1.);
  float y=dot(c,vec3(.2126,.7152,.0722));
  return (128.+224.*vec2((c.b-y)/1.8556,(c.r-y)/1.5748))/255.;
}
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy);
  if(q.y<z.y){int x=q.x*4;o=vec4(Y(at(ivec2(x,q.y))),Y(at(ivec2(x+1,q.y))),Y(at(ivec2(x+2,q.y))),Y(at(ivec2(x+3,q.y))));}
  else{ivec2 b=ivec2(q.x*4,(q.y-z.y)*2);o=vec4(C(b),C(b+ivec2(2,0)));}
}`;
function program(g: WebGL2RenderingContext, frag: string) {
  const p = g.createProgram()!;
  for (const [t, s] of [
    [g.VERTEX_SHADER, VERT],
    [g.FRAGMENT_SHADER, frag],
  ] as const) {
    const sh = g.createShader(t)!;
    g.shaderSource(sh, s);
    g.compileShader(sh);
    if (!g.getShaderParameter(sh, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(sh) ?? 'Shader');
    g.attachShader(p, sh);
  }
  g.bindAttribLocation(p, 0, 'p');
  g.linkProgram(p);
  g.useProgram(p);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
  g.disable(g.DITHER);
  return p;
}
let card: boolean | null = null;
/** Whether this device has a real graphics card. Without one, frames are in ordinary memory and moving them this way only adds work. */
export function hasCard() {
  if (card === null) {
    const g = new OffscreenCanvas(1, 1).getContext('webgl2'),
      i = g?.getExtension('WEBGL_debug_renderer_info');
    card = !!g && !/swiftshader|llvmpipe|softpipe|basic render|warp/i.test(String(i ? g.getParameter(i.UNMASKED_RENDERER_WEBGL) : ''));
    g?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return card;
}
/** For tests on machines without a graphics card. */
export const setCard = (on: boolean | null) => (card = on);

/** Whether a film of this size can be sent this way. Anything else goes as plain RGBA. */
export const fitsNv12 = (w: number, h: number) => w % 4 === 0 && h % 2 === 0;

export class Nv12 {
  private gl: WebGL2RenderingContext;
  private bufs: WebGLBuffer[] = [];
  private waiting: { b: WebGLBuffer; f: WebGLSync }[] = [];
  readonly size: number;
  static make(w: number, h: number): Nv12 | null {
    try {
      return hasCard() ? new Nv12(w, h) : null;
    } catch {
      return null;
    }
  }
  private constructor(
    private w: number,
    private h: number,
  ) {
    const g = (this.gl = new OffscreenCanvas(8, 8).getContext('webgl2', { antialias: false, alpha: false })!);
    if (!g || Math.max(w, h * 1.5) > g.getParameter(g.MAX_TEXTURE_SIZE)) throw new Error('No WebGL');
    this.size = w * h * 1.5;
    const p = program(g, FRAG);
    g.uniform2i(g.getUniformLocation(p, 'z'), w, h);
    const target = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, target);
    g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, w / 4, h * 1.5);
    g.bindFramebuffer(g.FRAMEBUFFER, g.createFramebuffer());
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, target, 0);
    if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) throw new Error('No target');
    g.bindTexture(g.TEXTURE_2D, g.createTexture());
    for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.NEAREST);
    g.viewport(0, 0, w / 4, h * 1.5);
  }
  get pending() {
    return this.waiting.length;
  }
  /** Starts converting a frame. The canvas can be drawn on again right after. */
  push(c: OffscreenCanvas) {
    const g = this.gl,
      b = this.bufs.pop() ?? g.createBuffer()!;
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, c);
    g.drawArrays(g.TRIANGLES, 0, 3);
    g.bindBuffer(g.PIXEL_PACK_BUFFER, b);
    g.bufferData(g.PIXEL_PACK_BUFFER, this.size, g.STREAM_READ);
    g.readPixels(0, 0, this.w / 4, this.h * 1.5, g.RGBA, g.UNSIGNED_BYTE, 0);
    g.bindBuffer(g.PIXEL_PACK_BUFFER, null);
    this.waiting.push({ b, f: g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0)! });
    g.flush();
  }
  /** The oldest frame that is still on its way. */
  async pull(): Promise<ArrayBuffer> {
    const g = this.gl,
      q = this.waiting.shift()!;
    while (g.clientWaitSync(q.f, 0, 0) === g.TIMEOUT_EXPIRED) await tick();
    if (g.isContextLost()) throw new Error('The graphics card stopped answering. Try the export again.');
    g.deleteSync(q.f);
    const out = new Uint8Array(this.size);
    g.bindBuffer(g.PIXEL_PACK_BUFFER, q.b);
    g.getBufferSubData(g.PIXEL_PACK_BUFFER, 0, out);
    g.bindBuffer(g.PIXEL_PACK_BUFFER, null);
    this.bufs.push(q.b);
    return out.buffer;
  }
  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
// The colour samples of a video sit beside the left brightness sample of each pair, halfway between two rows.
const UNPACK = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D a,b;uniform ivec2 z;out vec4 o;
void main(){
  ivec2 q=ivec2(gl_FragCoord.x,float(z.y)-gl_FragCoord.y);
  float y=(texelFetch(a,q,0).r*255.-16.)/219.;
  vec2 c=(texture(b,vec2((float(q.x)*.5+.5)/float(z.x/2),(float(q.y)+.5)/float(z.y))).rg*255.-128.)/224.;
  o=vec4(clamp(vec3(y+1.5748*c.y,y-.1873243*c.x-.4681243*c.y,y+1.8556*c.x),0.,1.),1.);
}`;
/** Shows NV12 frames, exactly as they were stored. One of these serves every clip of a film. */
export class FromNv12 {
  readonly canvas = new OffscreenCanvas(8, 8);
  private g = this.canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })!;
  private z: WebGLUniformLocation;
  constructor() {
    const g = this.g,
      p = program(g, UNPACK);
    this.z = g.getUniformLocation(p, 'z')!;
    g.uniform1i(g.getUniformLocation(p, 'b'), 1);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    for (const [i, f] of [g.NEAREST, g.LINEAR].entries()) {
      g.activeTexture(g.TEXTURE0 + i);
      g.bindTexture(g.TEXTURE_2D, g.createTexture());
      for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, f);
      for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
    }
  }
  show(b: ArrayBuffer, w: number, h: number) {
    const g = this.g;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    g.viewport(0, 0, w, h);
    g.uniform2i(this.z, w, h);
    g.activeTexture(g.TEXTURE0);
    g.texImage2D(g.TEXTURE_2D, 0, g.R8, w, h, 0, g.RED, g.UNSIGNED_BYTE, new Uint8Array(b, 0, w * h));
    g.activeTexture(g.TEXTURE1);
    g.texImage2D(g.TEXTURE_2D, 0, g.RG8, w / 2, h / 2, 0, g.RG, g.UNSIGNED_BYTE, new Uint8Array(b, w * h));
    g.drawArrays(g.TRIANGLES, 0, 3);
    return this.canvas;
  }
  dispose() {
    this.g.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
/** Lets other work run, without the 4 ms a timer costs. */
const chan = new MessageChannel(),
  queue: (() => void)[] = [];
chan.port1.onmessage = () => queue.shift()?.();
export const tick = () =>
  new Promise<void>((r) => {
    queue.push(r);
    chan.port2.postMessage(0);
  });
