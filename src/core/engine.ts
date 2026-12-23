/**
 * The ProPixel image engine. One GPU pipeline develops every picture in the suite:
 * photos, RAW files, video frames and the webcam all pass through the same white balance,
 * tone, colour and effects code, so a look made in one app matches in the others.
 */
export type Band = [number, number, number];
export interface Wheel {
  h: number;
  s: number;
  l: number;
}
export interface LocalMask {
  id: string;
  name: string;
  type: 'radial' | 'linear' | 'brush' | 'luma' | 'color';
  on: boolean;
  invert: boolean;
  x: number;
  y: number;
  rx: number;
  ry: number;
  angle: number;
  feather: number;
  lo: number;
  hi: number;
  hue: number;
  range: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temp: number;
  tint: number;
  saturation: number;
  clarity: number;
  strokes?: { x: number; y: number; r: number; e: number; h: number }[][];
}
export interface Develop {
  temp: number;
  tint: number;
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  clarity: number;
  texture: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
  curve: [number, number][];
  curveR: [number, number][];
  curveG: [number, number][];
  curveB: [number, number][];
  hsl: Band[];
  mono: boolean;
  gradeS: Wheel;
  gradeM: Wheel;
  gradeH: Wheel;
  sharpen: number;
  sharpRadius: number;
  denoise: number;
  denoiseColor: number;
  vignette: number;
  vigMid: number;
  grain: number;
  grainSize: number;
  distort: number;
  fringe: number;
  keyV: number;
  keyH: number;
  lut: string | null;
  lutAmount: number;
  angle: number;
  rot: 0 | 1 | 2 | 3;
  flipH: boolean;
  flipV: boolean;
  crop: { x: number; y: number; w: number; h: number };
  masks: LocalMask[];
  fx: Fx[];
}
export interface Fx {
  id: string;
  amount: number;
  size: number;
  on: boolean;
  color?: string;
  color2?: string;
}

const line = (): [number, number][] => [
  [0, 0],
  [1, 1],
];
export function defaults(): Develop {
  return {
    temp: 0,
    tint: 0,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    clarity: 0,
    texture: 0,
    dehaze: 0,
    vibrance: 0,
    saturation: 0,
    curve: line(),
    curveR: line(),
    curveG: line(),
    curveB: line(),
    hsl: Array.from({ length: 8 }, () => [0, 0, 0] as Band),
    mono: false,
    gradeS: { h: 0, s: 0, l: 0 },
    gradeM: { h: 0, s: 0, l: 0 },
    gradeH: { h: 0, s: 0, l: 0 },
    sharpen: 0,
    sharpRadius: 1,
    denoise: 0,
    denoiseColor: 0,
    vignette: 0,
    vigMid: 50,
    grain: 0,
    grainSize: 30,
    distort: 0,
    fringe: 0,
    keyV: 0,
    keyH: 0,
    lut: null,
    lutAmount: 100,
    angle: 0,
    rot: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    masks: [],
    fx: [],
  };
}
export const clone = <T>(v: T): T => structuredClone(v);
export const merge = (p: Partial<Develop> | undefined): Develop => ({ ...defaults(), ...(p ? clone(p) : {}) });
export function isNeutral(d: Develop): boolean {
  return JSON.stringify(d) === NEUTRAL;
}
const NEUTRAL = JSON.stringify(defaults());
export const GEOMETRY: (keyof Develop)[] = ['angle', 'rot', 'flipH', 'flipV', 'crop', 'keyV', 'keyH', 'distort'];

const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;

const COLOR = `
float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
vec3 toLin(vec3 c){ return mix(c/12.92, pow(max((c+.055)/1.055,0.),vec3(2.4)), step(.04045,c)); }
vec3 toSrgb(vec3 c){ c=max(c,0.); return mix(c*12.92, 1.055*pow(c,vec3(1./2.4))-.055, step(.0031308,c)); }
vec3 oklab(vec3 c){ mat3 a=mat3(.4122214708,.2119034982,.0883024619,.5363325363,.6806995451,.2817188376,.0514459929,.1073969566,.6299787005);
  vec3 l=pow(max(a*c,0.),vec3(1./3.)); return mat3(.2104542553,1.9779984951,.0259040371,.793617785,-2.428592205,.7827717662,-.0040720468,.4505937099,-.808675766)*l; }
vec3 unoklab(vec3 c){ vec3 l=mat3(1.,1.,1.,.3963377774,-.1055613458,-.0894841775,.2158037573,-.0638541728,-1.291485548)*c; l=l*l*l;
  return mat3(4.0767416621,-1.2684380046,-.0041960863,-3.3077115913,2.6097574011,-.7034186147,.2309699292,-.3413193965,1.707614701)*l; }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
`;

const DEVELOP = `#version 300 es
precision highp float; precision highp sampler2DArray; precision highp sampler3D;
in vec2 v; out vec4 o;
uniform sampler2D src, base, curves; uniform sampler2DArray brush; uniform sampler3D lut;
uniform mat3 toUv; uniform vec2 res, texel; uniform bool linear, mono, hasLut, isVideo; uniform float lod, peak, seed, aspect;
uniform vec3 wb; uniform vec4 tone1; /* exposure contrast highlights shadows */ uniform vec4 tone2; /* whites blacks clarity texture */
uniform vec4 col; /* dehaze vibrance sat lutAmount */ uniform vec4 detail; /* sharpen radius denoise denoiseColor */
uniform vec4 lens; /* vignette mid grain grainSize */ uniform vec2 lens2; /* distort fringe */
uniform vec3 hsl[8]; uniform vec3 gS,gM,gH; uniform vec4 cropUv;
uniform int nMask; uniform int showMask; uniform vec4 mA[6]; uniform vec4 mB[6]; uniform vec4 mC[6]; uniform vec4 mD[6]; uniform vec4 mE[6];
${COLOR}
vec3 raw(vec2 uv){ vec3 c = isVideo ? texture(src,uv).rgb : textureLod(src,uv,lod).rgb; return linear?c:toLin(c); }
float P(float x){ return pow(max(x,0.),1./2.2); }
vec2 bend(vec2 uv,float k){ vec2 d=(uv-.5)*vec2(aspect,1.); float r=dot(d,d); return .5+(uv-.5)*(1.+k*r); }
float roll(float x,float pk){ const float k=.75; if(x<=k||pk<=1.001) return min(x,max(pk,1.)); float t=(x-k)/(1.-k), m=(pk-k)/(1.-k); float a=1.-1./m; return k+(1.-k)*(t/(1.+a*t)); }
float smooth01(float a,float b,float x){ return smoothstep(a,b,x); }
void main(){
  vec3 q=toUv*vec3(gl_FragCoord.x,res.y-gl_FragCoord.y,1.); vec2 uv=q.xy/q.z;
  float dk=lens2.x*.45; vec2 u0=bend(uv,dk);
  if(u0.x<0.||u0.y<0.||u0.x>1.||u0.y>1.){ o=vec4(0.); return; }
  float al=isVideo?1.:textureLod(src,u0,lod).a;
  vec3 c;
  if(lens2.y!=0.){ float f=lens2.y*.006; c=vec3(raw(bend(uv,dk+f)).r,raw(u0).g,raw(bend(uv,dk-f)).b); } else c=raw(u0);
  vec2 st=texel*max(1.,exp2(lod));
  if(detail.z>0.||detail.w>0.){
    float yc=P(lum(c)); vec3 ac=c; float wy=1.,sy=lum(c); vec3 wc=vec3(1.); float sl=.012+detail.z*.10;
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ if(i==0&&j==0) continue; vec2 d=vec2(i,j); vec3 s=raw(u0+d*st*1.3); float y=P(lum(s)); float g=exp(-dot(d,d)*.18);
      float w=g*exp(-(y-yc)*(y-yc)/(2.*sl*sl)); sy+=lum(s)*w; wy+=w; float w2=g*exp(-(y-yc)*(y-yc)/.02); ac+=s*w2; wc+=w2; }
    float Y=lum(c), Yn=mix(Y,sy/wy,min(1.,detail.z*1.4)); vec3 cc=ac/wc; vec3 chroma=mix(c-Y,cc-lum(cc),detail.w); c=max(vec3(0.),chroma+Yn);
  }
  if(detail.x>0.||tone2.w!=0.){
    float r=detail.y; float y=P(lum(c)),a=0.,b=0.;
    a+=P(lum(raw(u0+st*vec2(r,0.))))+P(lum(raw(u0-st*vec2(r,0.))))+P(lum(raw(u0+st*vec2(0.,r))))+P(lum(raw(u0-st*vec2(0.,r)))); a*=.25;
    float hp=y-a; float add=detail.x*2.2*hp*smoothstep(.0,.03,abs(hp));
    if(tone2.w!=0.){ float R=4.; for(int i=0;i<8;i++){ float t=float(i)*.7853982; b+=P(lum(raw(u0+st*R*vec2(cos(t),sin(t))))); } b/=8.; float d=y-b; add+=tone2.w*1.1*d*exp(-abs(d)*7.); }
    float yn=max(0.,y+add); c*=pow(max(yn,1e-4)/max(y,1e-4),2.2);
  }
  // Local adjustments add to the global settings where their mask covers the picture.
  float ev=tone1.x,con=tone1.y,hi=tone1.z,sh=tone1.w,cla=tone2.z,sat=col.z; vec3 w=wb; float shown=0.;
  for(int i=0;i<nMask;i++){
    float m=0.; vec4 A=mA[i],B=mB[i]; int ty=int(B.x+.5); vec2 d=(u0-A.xy)*vec2(aspect,1.); float cs=cos(B.y),sn=sin(B.y); vec2 e=vec2(d.x*cs+d.y*sn,-d.x*sn+d.y*cs);
    if(ty==0){ float r=length(e/max(A.zw*vec2(aspect,1.),1e-4)); m=1.-smoothstep(1.-B.z,1.0001,r); }
    else if(ty==1) m=1.-smoothstep(-A.w*.5,A.w*.5,e.y);
    else if(ty==2) m=texture(brush,vec3(u0,float(i))).r;
    else if(ty==3){ float y=P(lum(c)); float f=.02+B.z*.25; m=smoothstep(mE[i].x-f,mE[i].x,y)*(1.-smoothstep(mE[i].y,mE[i].y+f,y)); }
    else { vec3 k=oklab(max(c,0.)); float h=atan(k.z,k.y)/6.2831853; float dh=abs(fract(h-mE[i].z+.5)-.5); m=(1.-smoothstep(mE[i].w*.5,mE[i].w*.5+.04+B.z*.1,dh))*smoothstep(.015,.05,length(k.yz)); }
    if(B.w>.5) m=1.-m; if(showMask==i) shown=m;
    ev+=mC[i].x*m; con+=mC[i].y*m; hi+=mC[i].z*m; sh+=mC[i].w*m; sat+=mD[i].z*m; cla+=mD[i].w*m;
    w*=exp(vec3(mD[i].x*.32+mD[i].y*.12,-mD[i].y*.22,-mD[i].x*.42+mD[i].y*.12)*m);
  }
  vec3 g=texture(base,u0).rgb; float L0=P(lum(c)); float bs=clamp(g.r*L0+g.g,0.,2.);
  c*=w; float ex=exp2(ev); c*=ex; float sc=P(ex*lum(w)); bs*=sc; float mean=g.b*sc;
  if(col.x!=0.){ float hz=clamp(mean,0.,1.); float t=1.-col.x*.62*mix(.55,hz,.6); vec3 air=vec3(.92); c=max((c-air*(1.-t)*.55)/max(t,.25),0.); }
  { float ws=1.-smooth01(.05,.62,bs), wh=smooth01(.38,.95,bs); c*=exp2(sh*1.9*ws*(1.-.35*smooth01(.0,.06,.06-bs))+hi*1.7*wh); }
  float Y=lum(c), y=P(Y);
  float yn=y; if(cla!=0.){ float d=y-mean; yn+=cla*.62*d*exp(-d*d*9.)*(1.-abs(clamp(y,0.,1.)*2.-1.)*.6); }
  yn+=tone2.x*.22*smooth01(.45,1.05,yn); yn+=tone2.y*.17*(1.-smooth01(.0,.5,yn));
  if(con!=0.){ float t=clamp(yn,0.,1.); float s=con>0.?t*t*(3.-2.*t):t; float k=con>0.?mix(t,mix(s,smoothstep(.08,.92,t),max(con-.5,0.)),min(con*1.25,1.)):.46+(t-.46)*(1.+con*.72); yn+=k-t; }
  yn=max(yn,0.); c*=y>1e-4?pow(yn/y,2.2):1.; if(y<=1e-4) c+=pow(yn,2.2);
  c=vec3(roll(c.r,peak),roll(c.g,peak),roll(c.b,peak));
  vec3 s=clamp(toSrgb(c),0.,1.);
  s=vec3(texture(curves,vec2(s.r*.99609+.00195,.5)).r,texture(curves,vec2(s.g*.99609+.00195,.5)).g,texture(curves,vec2(s.b*.99609+.00195,.5)).b);
  vec3 lab=oklab(toLin(s)); float C=length(lab.yz), h=atan(lab.z,lab.y);
  float hn=fract(h/6.2831853+1.); vec3 adj=vec3(0.); float tw=0.;
  const float HB[8]=float[8](.081,.155,.305,.396,.542,.733,.833,.972);
  for(int i=0;i<8;i++){ float a=HB[i],pv=HB[(i+7)%8],nx=HB[(i+1)%8]; float d=fract(hn-a+.5)-.5; float wd=d>0.?fract(nx-a+1.):fract(a-pv+1.); float ww=max(0.,1.-abs(d)/wd); ww=ww*ww*(3.-2.*ww); adj+=hsl[i]*ww; tw+=ww; }
  adj/=max(tw,1e-3); float cw=smoothstep(.01,.07,C);
  h+=adj.x*.55*cw; float sf=1.+adj.y*cw; lab.x*=1.+adj.z*.45*cw;
  float vb=col.y*(1.-smoothstep(.0,.26,C)); if(col.y>0.) vb*=1.-.55*exp(-pow((hn-.12)/.05,2.)); C*=max(0.,sf*(1.+sat)*(1.+vb));
  if(mono) C=0.; lab.yz=C*vec2(cos(h),sin(h));
  float ll=lab.x; float zs=1.-smoothstep(.15,.6,ll), zh=smoothstep(.55,.95,ll), zm=max(0.,1.-zs-zh);
  lab.yz+=gS.xy*zs+gM.xy*zm+gH.xy*zh; lab.x+=(gS.z*zs+gM.z*zm+gH.z*zh)*.28*(1.-abs(ll*2.-1.)*.4);
  s=clamp(toSrgb(unoklab(lab)),0.,1.);
  if(hasLut){ float n=float(textureSize(lut,0).x); s=mix(s,texture(lut,s*(n-1.)/n+.5/n).rgb,col.w); }
  vec2 cu=(u0-cropUv.xy)/cropUv.zw;
  if(lens.x!=0.){ float r=length((cu-.5)*1.4142); float vg=smoothstep(lens.y*.9,1.15,r); s=lens.x<0.?s*(1.+lens.x*vg):s+(1.-s)*lens.x*vg*.8; }
  if(lens.z>0.){ float n=mix(1400.,320.,lens.w); vec2 gp=cu*vec2(aspect,1.)*n; float gr=noise(gp+seed)+.5*noise(gp*2.1+seed*1.7)-.75; s+=gr*lens.z*.34*(1.-abs(lum(s)*2.-1.)*.55); }
  s=clamp(s,0.,1.); if(showMask>=0) s=mix(s,vec3(.95,.22,.16),shown*.55);
  s+=(hash(gl_FragCoord.xy+seed)-.5)/255.;
  o=vec4(clamp(s,0.,1.)*al,al);
}`;

const BASE1 = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src; uniform bool linear,isVideo; uniform float lod; ${COLOR}
void main(){ vec3 c=isVideo?texture(src,v).rgb:textureLod(src,v,lod).rgb; if(!linear) c=toLin(c); float y=pow(max(lum(c),0.),1./2.2); o=vec4(y,y*y,0.,1.); }`;
const BLUR = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src; uniform vec2 dir; uniform float sig;
void main(){ vec4 a=vec4(0.); float w=0.; for(int i=-12;i<=12;i++){ float x=float(i); float g=exp(-x*x/(2.*sig*sig)); a+=texture(src,v+dir*x)*g; w+=g; } o=a/w; }`;
const BASE2 = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src;
void main(){ vec2 m=texture(src,v).rg; float var=max(m.g-m.r*m.r,0.); float a=var/(var+.006); o=vec4(a,m.r*(1.-a),m.r,1.); }`;

// ---------- Effects ----------
export interface FxDef {
  id: string;
  name: string;
  group: string;
  body: string;
  amount: number;
  size: number;
  sizeLabel?: string;
  colors?: [string, string];
  animated?: boolean;
}
const F = (id: string, name: string, group: string, amount: number, size: number, body: string, x: Partial<FxDef> = {}): FxDef => ({
  id,
  name,
  group,
  amount,
  size,
  body,
  ...x,
});
/** In every body: `t(uv)` samples the picture, `px` is one pixel at 1000 px height, `A` amount 0-1, `S` size 0-1, `c` the current colour. */
export const FX: FxDef[] = [
  F(
    'bloom',
    'Bloom',
    'Light',
    45,
    40,
    `vec3 b=vec3(0.);float w=0.;for(int i=0;i<48;i++){float a=float(i)*2.399963,r=sqrt(float(i)+.5)/6.9;vec3 s=t(uv+vec2(cos(a),sin(a))*r*px*(10.+S*110.));s=max(s-.45,0.)*1.8;float g=1.-r*.7;b+=s*g;w+=g;}c=1.-(1.-c)*(1.-clamp(b/w*A*2.,0.,1.));`,
  ),
  F(
    'halation',
    'Film halation',
    'Light',
    50,
    35,
    `float b=0.,w=0.;for(int i=0;i<40;i++){float a=float(i)*2.399963,r=sqrt(float(i)+.5)/6.3;float s=lum(t(uv+vec2(cos(a),sin(a))*r*px*(6.+S*60.)));b+=smoothstep(.62,1.,s);w+=1.;}c=1.-(1.-c)*(1.-vec3(1.,.28,.08)*b/w*A*.9);`,
  ),
  F(
    'leak',
    'Light leak',
    'Light',
    50,
    50,
    `vec2 q=uv-vec2(1.05,.25);float d=exp(-dot(q*vec2(1.8,.9),q*vec2(1.8,.9))*(6.-S*5.));float n=noise(uv*3.+time*.15);c=1.-(1.-c)*(1.-mix(C1,C2,uv.y)*d*(.6+.6*n)*A);`,
    { colors: ['#ff7a2e', '#ff2e5c'], animated: true },
  ),
  F(
    'rays',
    'Light rays',
    'Light',
    45,
    60,
    `vec2 d=(vec2(.5,.08)-uv)/48.*(.3+S);vec2 p=uv;float s=0.,k=1.;for(int i=0;i<48;i++){p+=d;s+=smoothstep(.65,1.,lum(t(p)))*k;k*=.965;}c=1.-(1.-c)*(1.-vec3(1.,.95,.85)*s/22.*A);`,
  ),
  F(
    'blur',
    'Soft blur',
    'Blur',
    100,
    25,
    `vec3 b=vec3(0.);float w=0.;float R=(1.+S*S*120.)*px.y*1.;for(int i=0;i<64;i++){float a=float(i)*2.399963,r=sqrt(float(i)+.5)/8.;float g=exp(-r*r*2.);b+=t(uv+vec2(cos(a)*px.x/px.y,sin(a))*r*R)*g;w+=g;}c=mix(c,b/w,A);`,
  ),
  F(
    'tilt',
    'Tilt shift',
    'Blur',
    100,
    35,
    `float f=smoothstep(.08+(1.-S)*.2,.5,abs(uv.y-.5));vec3 b=vec3(0.);float w=0.;for(int i=0;i<48;i++){float a=float(i)*2.399963,r=sqrt(float(i)+.5)/6.9;vec3 s=t(uv+vec2(cos(a),sin(a))*r*px*30.*f);float g=.3+pow(lum(s),3.)*2.;b+=s*g;w+=g;}c=mix(c,b/w,A);`,
  ),
  F(
    'lens',
    'Lens blur edges',
    'Blur',
    100,
    45,
    `float f=smoothstep(.2,.75,length((uv-.5)*vec2(1.,1.)));vec3 b=vec3(0.);float w=0.;for(int i=0;i<48;i++){float a=float(i)*2.399963,r=sqrt(float(i)+.5)/6.9;vec3 s=t(uv+vec2(cos(a),sin(a))*r*px*(8.+S*50.)*f);float g=.25+pow(lum(s),4.)*3.;b+=s*g;w+=g;}c=mix(c,b/w,A);`,
  ),
  F(
    'motion',
    'Motion blur',
    'Blur',
    100,
    35,
    `vec3 b=vec3(0.);for(int i=-16;i<=16;i++)b+=t(uv+vec2(float(i)/16.*px.x*(4.+S*140.),0.));c=mix(c,b/33.,A);`,
  ),
  F('zoom', 'Zoom blur', 'Blur', 100, 35, `vec3 b=vec3(0.);for(int i=0;i<32;i++)b+=t(.5+(uv-.5)*(1.-float(i)/32.*S*.45));c=mix(c,b/32.,A);`),
  F('fade', 'Faded film', 'Film', 60, 50, `c=mix(c,c*.82+vec3(.085,.075,.095),A);c.b=mix(c.b,c.b*.9+.05,A);`),
  F(
    'teal',
    'Cinema teal and orange',
    'Film',
    55,
    50,
    `float l=lum(c);vec3 g=mix(vec3(.0,.42,.5),vec3(1.,.62,.32),smoothstep(.1,.85,l));c=mix(c,mix(c,1.-(1.-c)*(1.-g*.35)*1.06,.8)*mix(vec3(.88,1.,1.04),vec3(1.06,1.,.88),l),A);`,
  ),
  F(
    'bleach',
    'Bleach bypass',
    'Film',
    65,
    50,
    `float l=lum(c);vec3 s=mix(vec3(l),c,.45);vec3 v=mix(2.*s*l,1.-2.*(1.-s)*(1.-l),step(.5,l));c=mix(c,v,A);`,
  ),
  F('cross', 'Cross process', 'Film', 60, 50, `vec3 k=vec3(smoothstep(0.,1.,c.r),smoothstep(-.05,1.02,c.g),.18+c.b*.66);c=mix(c,k,A);`),
  F('duotone', 'Duotone', 'Film', 100, 50, `float l=smoothstep(.02,.98,lum(c));c=mix(c,mix(C1,C2,l),A);`, { colors: ['#141a33', '#f2c792'] }),
  F('sepia', 'Sepia', 'Film', 80, 50, `c=mix(c,vec3(lum(c))*vec3(1.1,.93,.72),A);`),
  F('invert', 'Negative', 'Film', 100, 50, `c=mix(c,1.-c,A);`),
  F('aberration', 'Lens fringing', 'Glitch', 45, 40, `vec2 d=(uv-.5)*(.004+S*.05)*A;c=vec3(t(uv+d).r,c.g,t(uv-d).b);`),
  F(
    'glitch',
    'Glitch',
    'Glitch',
    50,
    50,
    `float k=floor(time*9.);float r=floor(uv.y*(8.+(1.-S)*60.));float n=hash(vec2(r,k));float sh=(n>1.-A*.45)?(hash(vec2(r+3.,k))-.5)*.16*A:0.;c=vec3(t(uv+vec2(sh+.006*A,0.)).r,t(uv+vec2(sh,0.)).g,t(uv+vec2(sh-.006*A,0.)).b);`,
    { animated: true },
  ),
  F(
    'vhs',
    'VHS tape',
    'Glitch',
    60,
    50,
    `float j=(noise(vec2(uv.y*220.,time*24.))-.5)*.006*A;float tr=smoothstep(.0,.03,abs(fract(uv.y-time*.09)-.5)-.47);j+=tr*.02*A;vec3 a=t(uv+vec2(j,0.));vec3 b=t(uv+vec2(j+.008*A,0.));vec3 d=t(uv+vec2(j-.006*A,0.));c=vec3(b.r,a.g,d.b);c=mix(c,vec3(lum(c)),.18*A)*(1.-.12*A*sin(uv.y*1500.))+(hash(uv*900.+time)-.5)*.12*A;`,
    { animated: true },
  ),
  F('scan', 'Screen lines', 'Glitch', 55, 40, `float n=1./(px.y*(2.+S*8.));c*=1.-A*.6*(.5+.5*sin(uv.y*n*6.28318));c*=1.+A*.2;`),
  F('pixelate', 'Pixelate', 'Stylize', 100, 25, `vec2 g=px*(3.+S*S*110.);vec2 q=(floor(uv/g)+.5)*g;c=mix(c,t(q),A);`),
  F(
    'halftone',
    'Halftone',
    'Stylize',
    100,
    25,
    `float n=3.+S*18.;vec2 p=uv/px;mat2 m=mat2(.7071,-.7071,.7071,.7071);vec2 q=m*p/n;vec2 f=fract(q)-.5;vec2 ce=(inverse(m)*((floor(q)+.5)*n))*px;vec3 s=t(ce);float r=sqrt(1.-lum(s))*.72;float k=smoothstep(r+.08,r-.08,length(f));c=mix(c,mix(vec3(.96),s*.55,k),A);`,
  ),
  F(
    'sketch',
    'Pencil sketch',
    'Stylize',
    100,
    30,
    `float w=.7+S*1.6;float a=lum(t(uv+px*vec2(w,0.)))-lum(t(uv-px*vec2(w,0.)));float b=lum(t(uv+px*vec2(0.,w)))-lum(t(uv-px*vec2(0.,w)));float e=1.-clamp(length(vec2(a,b))*3.4,0.,1.);float l=lum(c);float ht=mix(.82,1.,smoothstep(.25,.6,l+.25*sin((uv.x/px.x+uv.y/px.y)*.9)));c=mix(c,vec3(.97,.965,.95)*e*ht,A);`,
  ),
  F(
    'edges',
    'Glowing edges',
    'Stylize',
    100,
    30,
    `float w=.7+S*2.;vec3 a=t(uv+px*vec2(w,0.))-t(uv-px*vec2(w,0.));vec3 b=t(uv+px*vec2(0.,w))-t(uv-px*vec2(0.,w));c=mix(c,clamp(sqrt(a*a+b*b)*3.2,0.,1.),A);`,
  ),
  F('emboss', 'Emboss', 'Stylize', 80, 30, `float w=.6+S*2.4;vec3 d=t(uv+px*w)-t(uv-px*w);c=mix(c,vec3(.5+lum(d)*1.6),A);`),
  F(
    'oil',
    'Oil paint',
    'Stylize',
    100,
    30,
    `float R=1.+S*4.;vec3 best=c;float bv=9.;for(int k=0;k<4;k++){vec2 s=vec2(k%2==0?-1.:1.,k<2?-1.:1.);vec3 m=vec3(0.),q=vec3(0.);for(int j=0;j<4;j++)for(int i=0;i<4;i++){vec3 x=t(uv+s*vec2(i,j)*px*R*.5);m+=x;q+=x*x;}m/=16.;q=abs(q/16.-m*m);float vv=q.r+q.g+q.b;if(vv<bv){bv=vv;best=m;}}c=mix(c,best,A);`,
  ),
  F('poster', 'Posterize', 'Stylize', 100, 40, `float n=2.+floor((1.-S)*10.);c=mix(c,floor(c*n+.5)/n,A);`),
  F(
    'comic',
    'Comic',
    'Stylize',
    100,
    35,
    `float w=1.+S*1.2;float a=lum(t(uv+px*vec2(w,0.)))-lum(t(uv-px*vec2(w,0.)));float b=lum(t(uv+px*vec2(0.,w)))-lum(t(uv-px*vec2(0.,w)));float e=smoothstep(.12,.3,length(vec2(a,b)));vec3 q=floor(c*5.+.5)/5.;q=mix(vec3(lum(q)),q,1.45);c=mix(c,q*(1.-e),A);`,
  ),
  F('threshold', 'Threshold', 'Stylize', 100, 50, `c=mix(c,vec3(smoothstep(S-.01,S+.01,lum(c))),A);`),
  F(
    'night',
    'Night vision',
    'Stylize',
    100,
    50,
    `float l=pow(lum(c),.65)*1.25;l+=(hash(uv*800.+time)-.5)*.16;c=mix(c,vec3(.12,1.,.32)*l*(1.-.8*smoothstep(.35,.8,length(uv-.5))),A);`,
    { animated: true },
  ),
  F(
    'thermal',
    'Thermal',
    'Stylize',
    100,
    50,
    `float l=lum(c);vec3 q=clamp(vec3(l*3.-.9,l<.35?0.:(l-.35)*2.1,l<.35?l*2.4:(l<.62?.84-(l-.35)*3.1:(l-.8)*5.)),0.,1.);c=mix(c,q,A);`,
  ),
  F('mirror', 'Mirror', 'Shape', 100, 50, `vec2 q=vec2(.5-abs(uv.x-.5),uv.y);c=mix(c,t(q),A);`),
  F(
    'kaleido',
    'Kaleidoscope',
    'Shape',
    100,
    40,
    `vec2 q=(uv-.5)*vec2(px.y/px.x,1.);float n=3.+floor(S*12.),a=atan(q.y,q.x),r=length(q);float g=6.28318/n;a=abs(mod(a,g)-g*.5);c=mix(c,t(.5+vec2(cos(a),sin(a))*r*vec2(px.x/px.y,1.)),A);`,
  ),
  F('ripple', 'Ripple', 'Shape', 50, 40, `vec2 q=uv+vec2(sin(uv.y*(10.+S*60.)+time*3.),cos(uv.x*(10.+S*60.)+time*3.))*.012*A;c=t(q);`, {
    animated: true,
  }),
  F('fisheye', 'Fisheye', 'Shape', 60, 50, `vec2 q=uv-.5;float r=length(q);c=t(.5+q*(1.-A*.6*(.5-r)));`),
  F(
    'key',
    'Remove green screen',
    'Keying',
    100,
    40,
    `float d=distance(oklab(toLin(c)).yz,oklab(toLin(C1)).yz);float k=smoothstep(.03+S*.12,.07+S*.2,d);al*=mix(1.,k,A);float sp=max(0.,c.g-max(c.r,c.b));if(C1.g>C1.r&&C1.g>C1.b)c.g-=sp*A;`,
    { sizeLabel: 'Tolerance', colors: ['#22b14c', '#000000'] },
  ),
];
export const fxDef = (id: string) => FX.find((f) => f.id === id);
export const newFx = (id: string): Fx => {
  const d = fxDef(id)!;
  return { id, amount: d.amount, size: d.size, on: true, ...(d.colors ? { color: d.colors[0], color2: d.colors[1] } : {}) };
};

export interface View {
  w: number;
  h: number;
  scale: number;
  x: number;
  y: number;
}
export interface Lut {
  size: number;
  data: Float32Array;
}
const luts = new Map<string, Lut>();
export const registerLut = (name: string, l: Lut) => luts.set(name, l);
export const lutNames = () => [...luts.keys()];
export function parseCube(text: string): Lut {
  let size = 0;
  const v: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === '#') continue;
    const m = /^LUT_3D_SIZE\s+(\d+)/.exec(l);
    if (m) {
      size = Number(m[1]);
      continue;
    }
    if (/^[-\d.]/.test(l)) {
      const n = l.split(/\s+/).map(Number);
      if (n.length >= 3) v.push(n[0], n[1], n[2]);
    }
  }
  if (!size || v.length !== size ** 3 * 3) throw new Error('This is not a complete 3D .cube file.');
  return { size, data: new Float32Array(v) };
}

export function curveLut(points: [number, number][]): Float32Array {
  const p = [...points].sort((a, b) => a[0] - b[0]),
    n = p.length,
    out = new Float32Array(256);
  const dx: number[] = [],
    m: number[] = [],
    t: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(1e-5, p[i + 1][0] - p[i][0]);
    m[i] = (p[i + 1][1] - p[i][1]) / dx[i];
  }
  t[0] = m[0] ?? 0;
  t[n - 1] = m[n - 2] ?? 0;
  for (let i = 1; i < n - 1; i++)
    t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  for (let k = 0; k < 256; k++) {
    const x = k / 255;
    let i = 0;
    while (i < n - 2 && x > p[i + 1][0]) i++;
    if (x <= p[0][0]) out[k] = p[0][1];
    else if (x >= p[n - 1][0]) out[k] = p[n - 1][1];
    else {
      const u = (x - p[i][0]) / dx[i],
        a = u * u * u,
        b = u * u;
      out[k] = (2 * a - 3 * b + 1) * p[i][1] + (a - 2 * b + u) * dx[i] * t[i] + (3 * b - 2 * a) * p[i + 1][1] + (a - b) * dx[i] * t[i + 1];
    }
    out[k] = Math.min(1, Math.max(0, out[k]));
  }
  return out;
}

/** Gentle near the centre, with enough reach at the ends for candle light and deep shade. */
const ease = (v: number) => v * (1 + 1.1 * v * v);
const unease = (y: number) => {
  let v = Math.cbrt(y);
  for (let i = 0; i < 12; i++) v -= (ease(v) - y) / (1 + 3.3 * v * v);
  return v;
};
export function wbGains(temp: number, tint: number): [number, number, number] {
  const t = ease(temp / 100),
    g = ease(tint / 100);
  const r = Math.exp(t * 0.32 + g * 0.12),
    gr = Math.exp(-g * 0.22),
    b = Math.exp(-t * 0.42 + g * 0.12);
  const y = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
  return [r / y, gr / y, b / y];
}
/** Finds the temperature and tint that turn the given linear colour into neutral grey. */
export function solveWb(r: number, g: number, b: number): { temp: number; tint: number } {
  const lr = Math.log(Math.max(r, 1e-5)),
    lg = Math.log(Math.max(g, 1e-5)),
    lb = Math.log(Math.max(b, 1e-5));
  const t = (lb - lr) / 0.74,
    k = (lg - lr - 0.32 * t) / 0.34;
  const cl = (v: number) => Math.max(-100, Math.min(100, Math.round(unease(v) * 1000) / 10));
  return { temp: cl(t), tint: cl(k) };
}

type M3 = number[];
const mul = (a: M3, b: M3): M3 => {
  const o: M3 = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};
const T = (x: number, y: number): M3 => [1, 0, x, 0, 1, y, 0, 0, 1];
const Sc = (x: number, y: number): M3 => [x, 0, 0, 0, y, 0, 0, 0, 1];
export function frameSize(w: number, h: number, d: Develop) {
  return d.rot % 2 ? { w: h, h: w } : { w, h };
}
export function outputSize(w: number, h: number, d: Develop) {
  const f = frameSize(w, h, d);
  return { w: Math.max(1, Math.round(f.w * d.crop.w)), h: Math.max(1, Math.round(f.h * d.crop.h)) };
}
/** Matrix from output pixels to source coordinates (0-1). */
export function outputToUv(w: number, h: number, d: Develop): M3 {
  const f = frameSize(w, h, d),
    o = outputSize(w, h, d);
  let m = Sc((f.w * d.crop.w) / o.w, (f.h * d.crop.h) / o.h);
  m = mul(T(d.crop.x * f.w, d.crop.y * f.h), m);
  const cx = f.w / 2,
    cy = f.h / 2;
  if (d.angle) {
    const a = (-d.angle * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    const fit = 1 / (Math.abs(c) + Math.abs(s) * Math.max(f.w / f.h, f.h / f.w));
    m = mul(T(cx, cy), mul([c * fit, -s * fit, 0, s * fit, c * fit, 0, 0, 0, 1], mul(T(-cx, -cy), m)));
  }
  if (d.keyV || d.keyH) {
    const kx = ((d.keyH / 100) * 0.5) / cx,
      ky = ((d.keyV / 100) * 0.5) / cy,
      z = 1 / (1 + Math.abs(d.keyH / 200) + Math.abs(d.keyV / 200));
    m = mul(T(cx, cy), mul([1, 0, 0, 0, 1, 0, kx * z, ky * z, 1], mul(Sc(z, z), mul(T(-cx, -cy), m))));
  }
  m = mul(Sc(1 / f.w, 1 / f.h), m);
  if (d.flipH) m = mul([-1, 0, 1, 0, 1, 0, 0, 0, 1], m);
  if (d.flipV) m = mul([1, 0, 0, 0, -1, 1, 0, 0, 1], m);
  if (d.rot === 1) m = mul([0, 1, 0, -1, 0, 1, 0, 0, 1], m);
  if (d.rot === 2) m = mul([-1, 0, 1, 0, -1, 1, 0, 0, 1], m);
  if (d.rot === 3) m = mul([0, -1, 1, 1, 0, 0, 0, 0, 1], m);
  return m;
}
export const apply = (m: M3, x: number, y: number): [number, number] => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};
export function invert3(m: M3): M3 {
  const [a, b, c, d, e, f, g, h, i] = m,
    A = e * i - f * h,
    B = f * g - d * i,
    C = d * h - e * g,
    D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / D);
}

interface Prog {
  p: WebGLProgram;
  u: (n: string) => WebGLUniformLocation | null;
}
interface Tex {
  t: WebGLTexture;
  f: WebGLFramebuffer;
  w: number;
  h: number;
}
export interface FloatImage {
  data: Uint16Array;
  width: number;
  height: number;
  channels: 3 | 4;
}
/** 0 to 65535 as the graphics card's own 16-bit numbers from 0 to 1. Looking them up is much faster than converting. */
let halfTable: Uint16Array | null = null;
function halves() {
  if (!halfTable) {
    halfTable = new Uint16Array(65536);
    for (let i = 1; i < 65536; i++) {
      const v = i / 65535,
        e = Math.max(-14, Math.floor(Math.log2(v))),
        m = Math.round((v / 2 ** e - (e === -14 && v < 2 ** -14 ? 0 : 1)) * 1024);
      halfTable[i] = (v < 2 ** -14 ? 0 : (e + 15) << 10) + m;
    }
  }
  return halfTable;
}
export type Source = TexImageSource | FloatImage;
const isFloat = (s: Source): s is FloatImage => (s as FloatImage).data instanceof Uint16Array;

export class Engine {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly gl: WebGL2RenderingContext;
  width = 0;
  height = 0;
  linear = false;
  lost = false;
  maxTexture: number;
  private progs = new Map<string, Prog>();
  private src!: WebGLTexture;
  private base: Tex | null = null;
  private tmp: (Tex | null)[] = [null, null, null];
  private brush: WebGLTexture;
  private curves: WebGLTexture;
  private lut: WebGLTexture;
  private lutName: string | null = null;
  private curveKey = '';
  private video = false;
  private brushKeys: string[] = [];

  constructor(canvas?: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas ?? document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('ProPixel needs WebGL 2 graphics. Update your graphics driver, then try again.');
    this.gl = gl;
    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.brush = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.brush);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.R8, 1024, 1024, 6);
    this.params(gl.TEXTURE_2D_ARRAY, gl.LINEAR);
    this.curves = gl.createTexture()!;
    this.lut = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.params(gl.TEXTURE_3D, gl.LINEAR);
  }
  private params(target: number, filter: number, min = filter) {
    const gl = this.gl;
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  private prog(key: string, fs: string): Prog {
    const hit = this.progs.get(key);
    if (hit) return hit;
    const gl = this.gl,
      p = gl.createProgram()!;
    for (const [ty, s] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const sh = gl.createShader(ty)!;
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader ${key}: ${gl.getShaderInfoLog(sh)}`);
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Shader ${key}: ${gl.getProgramInfoLog(p)}`);
    const cache = new Map<string, WebGLUniformLocation | null>();
    const r = {
      p,
      u: (n: string) => {
        if (!cache.has(n)) cache.set(n, gl.getUniformLocation(p, n));
        return cache.get(n)!;
      },
    };
    this.progs.set(key, r);
    return r;
  }
  private target(old: Tex | null, w: number, h: number, float: boolean): Tex {
    if (old && old.w === w && old.h === h) return old;
    const gl = this.gl;
    if (old) {
      gl.deleteTexture(old.t);
      gl.deleteFramebuffer(old.f);
    }
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, float ? gl.RGBA16F : gl.RGBA8, w, h);
    this.params(gl.TEXTURE_2D, gl.LINEAR);
    const f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  private bind(unit: number, target: number, t: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(target, t);
  }
  private draw(f: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Loads a new picture. For video, call it for each frame. */
  setSource(s: Source, w: number, h: number, opts: { linear?: boolean; video?: boolean } = {}) {
    const gl = this.gl,
      video = !!opts.video;
    const same = this.src && video && this.video && this.width === w && this.height === h;
    this.width = w;
    this.height = h;
    this.linear = !!opts.linear;
    this.video = video;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (!same) {
      if (this.src) gl.deleteTexture(this.src);
      this.src = gl.createTexture()!;
    }
    this.bind(0, gl.TEXTURE_2D, this.src);
    if (isFloat(s)) {
      const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, w, h);
      const rows = Math.min(256, h),
        buf = new Uint16Array(w * rows * 4),
        half = halves(),
        one = half[65535],
        d = s.data,
        n = s.channels;
      for (let y = 0; y < h; y += rows) {
        const r = Math.min(rows, h - y);
        let i = y * w * n;
        for (let k = 0; k < r * w * 4; k += 4, i += n) {
          buf[k] = half[d[i]];
          buf[k + 1] = half[d[i + 1]];
          buf[k + 2] = half[d[i + 2]];
          buf[k + 3] = one;
        }
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, r, gl.RGBA, gl.HALF_FLOAT, buf, 0);
      }
      gl.generateMipmap(gl.TEXTURE_2D);
      this.params(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
    } else if (video) {
      if (same) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, s);
      else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s);
        this.params(gl.TEXTURE_2D, gl.LINEAR);
      }
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.params(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR_MIPMAP_LINEAR);
    }
    this.makeBase();
  }
  private makeBase() {
    const gl = this.gl,
      k = 384 / Math.max(this.width, this.height),
      w = Math.max(8, Math.round(this.width * k)),
      h = Math.max(8, Math.round(this.height * k));
    const a = (this.tmp[2] = this.target(this.tmp[2], w, h, true)),
      b = (this.base = this.target(this.base, w, h, true));
    let p = this.prog('b1', BASE1);
    gl.useProgram(p.p);
    this.bind(0, gl.TEXTURE_2D, this.src);
    gl.uniform1i(p.u('src'), 0);
    gl.uniform1i(p.u('linear'), +this.linear);
    gl.uniform1i(p.u('isVideo'), +this.video);
    gl.uniform1f(p.u('lod'), Math.max(0, Math.log2(1 / k)));
    this.draw(b.f, w, h);
    const blur = (sig: number) => {
      p = this.prog('blur', BLUR);
      gl.useProgram(p.p);
      gl.uniform1i(p.u('src'), 0);
      gl.uniform1f(p.u('sig'), sig);
      this.bind(0, gl.TEXTURE_2D, b.t);
      gl.uniform2f(p.u('dir'), 1 / w, 0);
      this.draw(a.f, w, h);
      this.bind(0, gl.TEXTURE_2D, a.t);
      gl.uniform2f(p.u('dir'), 0, 1 / h);
      this.draw(b.f, w, h);
    };
    blur(5);
    p = this.prog('b2', BASE2);
    gl.useProgram(p.p);
    this.bind(0, gl.TEXTURE_2D, b.t);
    gl.uniform1i(p.u('src'), 0);
    this.draw(a.f, w, h);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a.f);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b.f);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    blur(4);
  }
  private uploadCurves(d: Develop) {
    const key = JSON.stringify([d.curve, d.curveR, d.curveG, d.curveB]);
    if (key === this.curveKey) return;
    this.curveKey = key;
    const gl = this.gl;
    const m = curveLut(d.curve),
      at = (v: number) => {
        const x = v * 255,
          i = Math.min(254, Math.floor(x));
        return m[i] + (m[i + 1] - m[i]) * (x - i);
      },
      r = curveLut(d.curveR),
      g = curveLut(d.curveG),
      b = curveLut(d.curveB),
      o = new Float32Array(1024);
    for (let i = 0; i < 256; i++) {
      o[i * 4] = at(r[i]);
      o[i * 4 + 1] = at(g[i]);
      o[i * 4 + 2] = at(b[i]);
      o[i * 4 + 3] = 1;
    }
    this.bind(2, gl.TEXTURE_2D, this.curves);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, o);
    this.params(gl.TEXTURE_2D, gl.LINEAR);
  }
  private uploadBrush(i: number, m: LocalMask) {
    const n = m.strokes?.reduce((a, s) => a + s.length, 0) ?? 0,
      key = m.id + ':' + (m.strokes?.length ?? 0) + ':' + n + ':' + m.feather;
    if (this.brushKeys[i] === key) return;
    this.brushKeys[i] = key;
    const c = new OffscreenCanvas(1024, 1024),
      x = c.getContext('2d', { willReadFrequently: true })!,
      ar = this.width / this.height;
    for (const s of m.strokes ?? [])
      for (const q of s) {
        const r = q.r * 1024;
        x.save();
        x.translate(q.x * 1024, q.y * 1024);
        x.scale(1 / ar, 1);
        x.globalCompositeOperation = q.e ? 'destination-out' : 'source-over';
        const g = x.createRadialGradient(0, 0, r * q.h, 0, 0, r);
        g.addColorStop(0, 'rgba(255,255,255,.35)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = g;
        x.beginPath();
        x.arc(0, 0, r, 0, 7);
        x.fill();
        x.restore();
      }
    const px = x.getImageData(0, 0, 1024, 1024).data,
      one = new Uint8Array(1 << 20);
    for (let k = 0; k < one.length; k++) one[k] = px[k * 4 + 3];
    const gl = this.gl;
    this.bind(3, gl.TEXTURE_2D_ARRAY, this.brush);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 1024, 1024, 1, gl.RED, gl.UNSIGNED_BYTE, one);
  }
  private uploadLut(name: string | null) {
    if (name === this.lutName) return;
    this.lutName = name;
    const l = name ? luts.get(name) : null;
    if (!l) return;
    const gl = this.gl,
      n = l.size,
      o = new Float32Array(n ** 3 * 4);
    for (let i = 0, k = 0; i < l.data.length; i += 3, k += 4) {
      o[k] = l.data[i];
      o[k + 1] = l.data[i + 1];
      o[k + 2] = l.data[i + 2];
      o[k + 3] = 1;
    }
    this.bind(4, gl.TEXTURE_3D, this.lut);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, o);
  }

  /** Draws the developed picture. `view` places the finished picture on the canvas in device pixels. */
  render(d: Develop, view: View, opts: { time?: number; showMask?: number; to?: Tex | null } = {}) {
    if (!this.src || this.lost) return;
    const gl = this.gl,
      { w, h } = view;
    if (!opts.to && (this.canvas.width !== w || this.canvas.height !== h)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const fx = d.fx.filter((f) => f.on && f.amount > 0 && fxDef(f.id));
    const o = outputSize(this.width, this.height, d);
    this.uploadCurves(d);
    this.uploadLut(d.lut);
    const toUv = mul(outputToUv(this.width, this.height, d), mul(Sc(1 / view.scale, 1 / view.scale), T(-view.x, -view.y)));
    const masks = d.masks.filter((m) => m.on).slice(0, 6);
    masks.forEach((m, i) => {
      if (m.type === 'brush') this.uploadBrush(i, m);
    });
    const p = this.prog('dev', DEVELOP);
    gl.useProgram(p.p);
    this.bind(0, gl.TEXTURE_2D, this.src);
    this.bind(1, gl.TEXTURE_2D, this.base!.t);
    this.bind(2, gl.TEXTURE_2D, this.curves);
    this.bind(3, gl.TEXTURE_2D_ARRAY, this.brush);
    this.bind(4, gl.TEXTURE_3D, this.lut);
    ['src', 'base', 'curves', 'brush', 'lut'].forEach((n, i) => gl.uniform1i(p.u(n), i));
    gl.uniformMatrix3fv(p.u('toUv'), true, toUv);
    gl.uniform2f(p.u('res'), w, h);
    gl.uniform2f(p.u('texel'), 1 / this.width, 1 / this.height);
    gl.uniform1f(p.u('aspect'), this.width / this.height);
    gl.uniform1i(p.u('linear'), +this.linear);
    gl.uniform1i(p.u('isVideo'), +this.video);
    gl.uniform1i(p.u('mono'), +d.mono);
    gl.uniform1i(p.u('hasLut'), +(!!d.lut && luts.has(d.lut)));
    gl.uniform1f(p.u('lod'), this.video ? 0 : Math.max(0, Math.log2(1 / view.scale)));
    const wb = wbGains(d.temp, d.tint),
      k = 0.01;
    const local = masks.reduce((a, m) => a + Math.max(0, m.exposure), 0);
    gl.uniform1f(
      p.u('peak'),
      Math.max(1, 2 ** (d.exposure + local) * Math.max(...wb) * (1 + Math.max(0, d.whites) * 0.004) * (this.linear ? 1.0 : 1)),
    );
    gl.uniform1f(p.u('seed'), opts.time ? (((opts.time * 24) | 0) % 97) * 1.37 : 0);
    gl.uniform3f(p.u('wb'), ...wb);
    gl.uniform4f(p.u('tone1'), d.exposure, d.contrast * k, d.highlights * k, d.shadows * k);
    gl.uniform4f(p.u('tone2'), d.whites * k, d.blacks * k, d.clarity * k, d.texture * k);
    gl.uniform4f(p.u('col'), d.dehaze * k, d.vibrance * k, d.saturation * k, d.lutAmount * k);
    gl.uniform4f(p.u('detail'), d.sharpen * k, d.sharpRadius, d.denoise * k, d.denoiseColor * k);
    gl.uniform4f(p.u('lens'), d.vignette * k, d.vigMid * k, d.grain * k, d.grainSize * k);
    gl.uniform2f(p.u('lens2'), d.distort * k, d.fringe * k);
    gl.uniform3fv(p.u('hsl[0]'), new Float32Array(d.hsl.flat().map((v) => v * k)));
    const wh = (n: string, g: Wheel) =>
      gl.uniform3f(p.u(n), Math.cos((g.h * Math.PI) / 180) * g.s * 0.0011, Math.sin((g.h * Math.PI) / 180) * g.s * 0.0011, g.l * k);
    wh('gS', d.gradeS);
    wh('gM', d.gradeM);
    wh('gH', d.gradeH);
    const M = outputToUv(this.width, this.height, d),
      c0 = apply(M, 0, 0),
      c1 = apply(M, o.w, o.h);
    gl.uniform4f(p.u('cropUv'), Math.min(c0[0], c1[0]), Math.min(c0[1], c1[1]), Math.abs(c1[0] - c0[0]) || 1, Math.abs(c1[1] - c0[1]) || 1);
    gl.uniform1i(p.u('nMask'), masks.length);
    gl.uniform1i(p.u('showMask'), opts.showMask === undefined || opts.showMask < 0 ? -1 : masks.indexOf(d.masks[opts.showMask]));
    if (masks.length) {
      const f = (n: string, g: (m: LocalMask) => number[]) => gl.uniform4fv(p.u(n + '[0]'), new Float32Array(masks.flatMap(g)));
      const ty = { radial: 0, linear: 1, brush: 2, luma: 3, color: 4 };
      f('mA', (m) => [m.x, m.y, m.rx, m.ry]);
      f('mB', (m) => [ty[m.type], (m.angle * Math.PI) / 180, m.feather * k, +m.invert]);
      f('mC', (m) => [m.exposure, m.contrast * k, m.highlights * k, m.shadows * k]);
      f('mD', (m) => [m.temp * k, m.tint * k, m.saturation * k, m.clarity * k]);
      f('mE', (m) => [m.lo * k, m.hi * k, m.hue / 360, m.range / 360]);
    }
    const final = opts.to?.f ?? null;
    if (!fx.length) {
      this.clear(final, w, h);
      this.draw(final, w, h);
      return;
    }
    // Effects run one after another on the picture area, so they look the same at every zoom level and in exports.
    let a = (this.tmp[0] = this.target(this.tmp[0], w, h, false)),
      b = (this.tmp[1] = this.target(this.tmp[1], w, h, false));
    this.clear(a.f, w, h);
    this.draw(a.f, w, h);
    fx.forEach((f, i) => {
      const def = fxDef(f.id)!,
        q = this.prog('fx:' + f.id, fxShader(def));
      gl.useProgram(q.p);
      this.bind(0, gl.TEXTURE_2D, a.t);
      gl.uniform1i(q.u('src'), 0);
      const W = o.w * view.scale,
        H = o.h * view.scale;
      gl.uniform4f(q.u('rect'), view.x, view.y, W, H);
      gl.uniform2f(q.u('res'), w, h);
      gl.uniform2f(q.u('px'), H / W / 1000, 1 / 1000);
      gl.uniform1f(q.u('A'), f.amount * k);
      gl.uniform1f(q.u('S'), f.size * k);
      gl.uniform1f(q.u('time'), opts.time ?? 0);
      gl.uniform3f(q.u('C1'), ...hex(f.color));
      gl.uniform3f(q.u('C2'), ...hex(f.color2));
      const last = i === fx.length - 1;
      if (last) this.clear(final, w, h);
      this.draw(last ? final : b.f, w, h);
      [a, b] = [b, a];
    });
  }
  private clear(f: WebGLFramebuffer | null, w: number, h: number) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  histogram(d: Develop): { r: Uint32Array; g: Uint32Array; b: Uint32Array; l: Uint32Array; clipLow: number; clipHigh: number } {
    const o = outputSize(this.width, this.height, d),
      s = 220 / Math.max(o.w, o.h),
      w = Math.max(1, Math.round(o.w * s)),
      h = Math.max(1, Math.round(o.h * s)),
      gl = this.gl;
    const t = this.target(null, w, h, false);
    this.render({ ...d, fx: [], grain: 0 }, { w, h, scale: s, x: 0, y: 0 }, { to: t });
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.deleteTexture(t.t);
    gl.deleteFramebuffer(t.f);
    const r = new Uint32Array(256),
      g = new Uint32Array(256),
      b = new Uint32Array(256),
      l = new Uint32Array(256);
    let lo = 0,
      hi = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (!px[i + 3]) continue;
      r[px[i]]++;
      g[px[i + 1]]++;
      b[px[i + 2]]++;
      const y = Math.round(px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722);
      l[y]++;
      if (Math.max(px[i], px[i + 1], px[i + 2]) < 2) lo++;
      if (Math.max(px[i], px[i + 1], px[i + 2]) > 253) hi++;
    }
    return { r, g, b, l, clipLow: lo / (w * h), clipHigh: hi / (w * h) };
  }
  /** Linear source colour at a source position, for the white balance picker. */
  sample(u: number, v: number): [number, number, number] {
    const n = 9,
      c = new OffscreenCanvas(n, n),
      x = c.getContext('2d')!;
    void x;
    const gl = this.gl;
    const t = this.target(null, n, n, true);
    const p = this.prog(
      'pick',
      `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src; uniform vec2 at,texel; uniform bool linear; ${COLOR} void main(){ vec3 c=texture(src,at+(v-.5)*9.*texel).rgb; o=vec4(linear?c:toLin(c),1.); }`,
    );
    gl.useProgram(p.p);
    this.bind(0, gl.TEXTURE_2D, this.src);
    gl.uniform1i(p.u('src'), 0);
    gl.uniform2f(p.u('at'), u, v);
    gl.uniform2f(p.u('texel'), 1 / this.width, 1 / this.height);
    gl.uniform1i(p.u('linear'), +this.linear);
    this.draw(t.f, n, n);
    const px = new Float32Array(n * n * 4);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px);
    gl.deleteTexture(t.t);
    gl.deleteFramebuffer(t.f);
    const s = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) s[k] += px[i + k] / (n * n);
    return s as [number, number, number];
  }
  /** Average scene colour and brightness, used by the Auto buttons. */
  autoTone(): Partial<Develop> {
    const h = this.histogram(defaults()),
      total = h.l.reduce((a, b) => a + b, 0) || 1;
    const pct = (p: number) => {
      let a = 0;
      for (let i = 0; i < 256; i++) {
        a += h.l[i];
        if (a >= total * p) return i / 255;
      }
      return 1;
    };
    const lo = pct(0.005),
      mid = pct(0.5),
      hi = pct(0.995),
      cl = (v: number, a: number, b: number) => Math.round(Math.max(a, Math.min(b, v)) * 100) / 100;
    const ev = cl(Math.log2(Math.pow(0.45, 2.2) / Math.max(Math.pow(mid, 2.2), 0.004)) * 0.55, -1.5, 2);
    return {
      exposure: ev,
      highlights: cl(-(hi - 0.8) * 180 - Math.max(0, ev) * 22, -80, 0) | 0,
      shadows: cl((0.32 - pct(0.2)) * 130, 0, 60) | 0,
      whites: cl((0.97 - hi) * 90, -20, 40) | 0,
      blacks: cl(-(lo - 0.02) * 220, -45, 10) | 0,
      vibrance: 12,
      contrast: 8,
    };
  }
  autoWb(): { temp: number; tint: number } {
    const gl = this.gl,
      n = 64,
      t = this.target(null, n, n, true),
      p = this.prog(
        'avg',
        `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src; uniform bool linear,isVideo; uniform float lod; ${COLOR} void main(){ vec3 c=isVideo?texture(src,v).rgb:textureLod(src,v,lod).rgb; o=vec4(linear?c:toLin(c),1.); }`,
      );
    gl.useProgram(p.p);
    this.bind(0, gl.TEXTURE_2D, this.src);
    gl.uniform1i(p.u('src'), 0);
    gl.uniform1i(p.u('linear'), +this.linear);
    gl.uniform1i(p.u('isVideo'), +this.video);
    gl.uniform1f(p.u('lod'), Math.max(0, Math.log2(Math.max(this.width, this.height) / n)));
    this.draw(t.f, n, n);
    const px = new Float32Array(n * n * 4);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, px);
    gl.deleteTexture(t.t);
    gl.deleteFramebuffer(t.f);
    let r = 0,
      g = 0,
      b = 0,
      w = 0;
    for (let i = 0; i < px.length; i += 4) {
      const mx = Math.max(px[i], px[i + 1], px[i + 2]),
        mn = Math.min(px[i], px[i + 1], px[i + 2]);
      if (mx > 0.97 || mx < 0.01) continue;
      const s = (mx - mn) / mx,
        k = Math.exp(-s * 4) * mx;
      r += px[i] * k;
      g += px[i + 1] * k;
      b += px[i + 2] * k;
      w += k;
    }
    if (!w) return { temp: 0, tint: 0 };
    const s = solveWb(r / w, g / w, b / w);
    return { temp: Math.round(s.temp * 0.85), tint: Math.round(s.tint * 0.85) };
  }
  /** Full-size result for export. Large pictures are drawn in tiles. */
  exportCanvas(d: Develop, maxSide = 0, time = 0): OffscreenCanvas {
    const o = outputSize(this.width, this.height, d),
      s = maxSide ? Math.min(1, maxSide / Math.max(o.w, o.h)) : 1,
      W = Math.max(1, Math.round(o.w * s)),
      H = Math.max(1, Math.round(o.h * s));
    const out = new OffscreenCanvas(W, H),
      x = out.getContext('2d')!,
      tile = Math.min(2048, this.maxTexture),
      pad = d.fx.length ? Math.ceil(H * 0.13) : 0,
      gl = this.gl;
    const kw = this.canvas.width,
      kh = this.canvas.height;
    if (W + pad <= 4096 && H + pad <= 4096) {
      this.render(d, { w: W, h: H, scale: s, x: 0, y: 0 }, { time });
      x.drawImage(this.canvas as CanvasImageSource, 0, 0);
    } else {
      const step = pad ? Math.max(512, 4096 - pad * 2) : tile;
      for (let ty = 0; ty < H; ty += step)
        for (let tx = 0; tx < W; tx += step) {
          const cw = Math.min(step, W - tx),
            ch = Math.min(step, H - ty);
          this.render(d, { w: cw + pad * 2, h: ch + pad * 2, scale: s, x: pad - tx, y: pad - ty }, { time });
          x.drawImage(this.canvas as CanvasImageSource, pad, pad, cw, ch, tx, ty, cw, ch);
        }
    }
    gl.flush();
    this.canvas.width = kw;
    this.canvas.height = kh;
    return out;
  }
  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.lost = true;
  }
}
function hex(s?: string): [number, number, number] {
  const n = parseInt((s ?? '#000000').slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function fxShader(d: FxDef): string {
  return `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D src; uniform vec4 rect; uniform vec2 res,px; uniform float A,S,time; uniform vec3 C1,C2; ${COLOR}
vec4 t4(vec2 u){ u=clamp(u,vec2(.0005),vec2(.9995)); vec2 q=(rect.xy+u*rect.zw)/res; vec4 c=texture(src,vec2(q.x,1.-q.y)); return c; }
vec3 t(vec2 u){ vec4 c=t4(u); return c.a>0.?c.rgb/c.a:c.rgb; }
void main(){ vec2 uv=(vec2(gl_FragCoord.x,res.y-gl_FragCoord.y)-rect.xy)/rect.zw; vec4 c0=texture(src,v); if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){ o=c0; return; }
float al=c0.a; vec3 c=al>0.?c0.rgb/al:c0.rgb; ${d.body} o=vec4(clamp(c,0.,1.)*al,al); }`;
}
