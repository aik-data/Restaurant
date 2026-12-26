/*
 * The storefront in the Visit section, built out of food: ladyfinger walls, a lasagna roof, baguette hills.
 * It follows the real clock in Tehachapi. The sun and the moon are where they really are, the lamps come on
 * at dusk, and the OPEN sign glows only while the restaurant is open (the kitchen app's holidays and special
 * hours count too). On the way down the page the day passes, and it arrives at right now.
 *
 * Every light is its own picture (src/assets/house), added up on the graphics card, so any hour can be shown.
 * Nothing loads until the section is near, nothing runs while it's off screen, and a slow device gets a
 * smaller picture, then a still one. Without WebGL there's one photo of it, closed at dusk.
 * noodle.ts uses houseSpots() to go down the chimney and out of the front door.
 */
import { openStatus } from "@/lib/status";
import { liveSchedule } from "@/lib/pickup.js";
import { LIVE_EVENT, type Live } from "@/lib/live";

type V3 = [number, number, number] | number[];
const RATIO = 2; // the pictures are twice as wide as high
const WIDE = 2400; // and this many pixels across
const NARROW = 520, MIDDLE = [0.2, 0.62]; // up to this width only the middle shows: phones load just that part, just as sharp
const CHIMNEY = [0.56609, 0.77153], DOOR = [0.513, 0.186]; // in the picture, from the lower left

/** Where the picture lies in a box of w by h pixels; y counts up from the bottom */
export function houseView(w: number, h: number) {
  const tall = w <= 900;
  const ih = tall ? Math.min((w * 0.95) / (0.386 * RATIO), h * 0.62) : Math.min(Math.max(w / RATIO, h * 0.98), h * 1.12), iw = ih * RATIO;
  return { x: tall ? w / 2 - 0.51 * iw : (w - iw) / 2 + w * 0.1, y: tall ? -ih * 0.045 : -ih * 0.03, iw, ih };
}
/** The chimney's top and the doorstep, in pixels from the box's upper left */
export function houseSpots(w: number, h: number) {
  const v = houseView(w, h), at = ([a, b]: number[]) => ({ x: v.x + a * v.iw, y: h - v.y - b * v.ih });
  return { chimney: at(CHIMNEY), door: at(DOOR), ih: v.ih };
}

const D = Math.PI / 180, LAT = 35.1322, LON = -118.449;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ss = (a: number, b: number, x: number) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const mix3 = (a: V3, b: V3, k: number) => a.map((v, i) => mix(v, b[i], k));

/* ---------- where the sun and the moon really are ---------- */
function sky(ms: number) {
  const d = ms / 864e5 + 2440587.5 - 2451545, g = (357.529 + 0.98560028 * d) * D, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, e = 23.439 * D, lst = ((18.697374558 + 24.06570982441908 * d) * 15 + LON) * D, f = LAT * D;
  const body = (l: number) => {
    const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), de = Math.asin(Math.sin(e) * Math.sin(l)), h = lst - ra;
    return { alt: Math.asin(Math.sin(f) * Math.sin(de) + Math.cos(f) * Math.cos(de) * Math.cos(h)) / D, h: Math.atan2(Math.sin(h), Math.cos(h)) };
  };
  const ph = ((((d - 5.09766) / 29.530588861) % 1) + 1) % 1;
  return { sun: body(L), moon: body(L + ph * 2 * Math.PI), ph };
}

/* ---------- the colours of the sky by the height of the sun: [height, top, horizon] ---------- */
const SKYS: [number, V3, V3][] = [
  [-18, [0.018, 0.022, 0.06], [0.05, 0.042, 0.085]], [-10, [0.03, 0.04, 0.115], [0.165, 0.095, 0.155]], [-5, [0.07, 0.095, 0.235], [0.56, 0.26, 0.19]],
  [-1, [0.15, 0.19, 0.38], [0.93, 0.48, 0.23]], [4, [0.27, 0.39, 0.6], [0.985, 0.68, 0.38]], [12, [0.33, 0.54, 0.78], [0.93, 0.83, 0.66]], [28, [0.3, 0.56, 0.84], [0.8, 0.9, 0.95]],
];
const skyAt = (a: number, i: 1 | 2) => {
  let j = 0;
  while (j < SKYS.length - 2 && a > SKYS[j + 1][0]) j++;
  const p = SKYS[j], n = SKYS[j + 1];
  return mix3(p[i], n[i], clamp((a - p[0]) / (n[0] - p[0])));
};

const LIGHTS = ["sky", "low", "day", "lamps", "inside", "neon", "string"] as const;
const HUBS = [[0.26452, 0.96564, 0.034677], [0.31811, 0.99046, 0.039529], [0.37256, 0.9739, 0.035399], [0.42929, 0.94546, 0.031356], [0.53646, 0.87335, 0.029964], [0.57986, 0.8921, 0.033271], [-9, -9, 0]];
const files = import.meta.glob<string>("../assets/house/*.webp", { eager: true, query: "?url", import: "default" });
const file = (name: string) => files[`../assets/house/${name}.webp`];

const FS = `#version 300 es
precision highp float;precision highp sampler2D;out vec4 o;
uniform vec2 R;uniform vec4 V;uniform float T,PA,PF,ST,AR,WA,CL;uniform float K[7];uniform sampler2D A0,A1,A2,A3,A4,A5,A6,AX,RT;uniform vec3 Z,H,AM,SK,CC;uniform vec4 SU,MO;uniform vec3 HB[7];uniform vec2 CH,CR;
vec2 C(vec2 t){return vec2((t.x-CR.x)/CR.y,1.-t.y);}
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float a=0.,w=.5;for(int i=0;i<5;i++){a+=w*ns(p);p=p*2.03+17.;w*=.5;}return a;}
vec3 L(sampler2D s,vec2 u){return pow(textureGrad(s,C(u),vec2(V.z/CR.y,0.),vec2(0.,V.w)).rgb,vec3(2.4));}
vec3 lights(vec2 t,float tw){vec3 c=K[0]*SK*L(A0,t)+K[3]*L(A3,t)+K[4]*L(A4,t);if(K[1]>0.)c+=K[1]*L(A1,t);if(K[2]>0.)c+=K[2]*L(A2,t);if(K[5]>0.)c+=K[5]*L(A5,t);if(K[6]>0.)c+=K[6]*L(A6,t)*tw;return c;}
vec3 tm(vec3 x){float m=max(x.r,max(x.g,x.b))+1e-6;vec3 y=(1.-exp(-1.35*m))*(x/m),z=1.-exp(-1.35*x);x=.45*y+.55*z;return mix(12.92*x,1.055*pow(max(x,1e-6),vec3(1./2.4))-.055,step(.0031308,x));}
float star5(vec2 p,float r){float a=atan(p.x,p.y),k=6.28319/5.;a=abs(mod(a+k*.5,k)-k*.5);p=length(p)*vec2(sin(a),cos(a));vec2 e=vec2(sin(k*.5)*.5,cos(k*.5)*.5-1.);p.y-=r;float t=clamp(dot(p,e*r)/dot(e*r,e*r),0.,1.);vec2 d=p-e*r*t;return length(d)*sign(d.x*(-e.y)-d.y*(-e.x));}
float bl(vec2 p,float x,float y,float a,float b){float l=length((p-vec2(x,y))/vec2(a,b));return exp(-pow(l*1.05,3.2));}
float luna(vec2 p){float w=fb(p*2.1+3.),v=fb(p*2.1+11.);vec2 q=p+.26*(vec2(w,v)-.5);
 float m=0.;m+=bl(q,-.30,.47,.36,.31);m+=.95*bl(q,.27,.43,.24,.21);m+=bl(q,.45,.14,.30,.24);m+=.9*bl(q,.80,.28,.10,.14);m+=.8*bl(q,.72,-.08,.17,.22);m+=.7*bl(q,.53,-.27,.12,.12);m+=.95*bl(q,-.62,.14,.32,.48);m+=.8*bl(q,-.57,-.40,.15,.15);m+=.85*bl(q,-.24,-.33,.30,.20);m+=.75*bl(q,-.40,-.12,.24,.18);m+=.6*bl(q,.05,.20,.16,.11);m+=.45*bl(q,.0,.82,.46,.07);
 m=1.-exp(-1.25*m);float a=1.-.36*m*(.72+.60*fb(p*6.));a+=.11*(fb(p*12.+5.)-.5);vec2 t=p-vec2(-.14,-.69);float g=length(t),k=atan(t.y,t.x);a+=.16*smoothstep(.10,.02,g)+.075*exp(-g*1.9)*pow(.5+.5*sin(k*9.+3.*sin(k*3.)),3.)*(1.-.4*m);a+=.17*smoothstep(.11,.01,length(p-vec2(-.33,.17)))+.10*smoothstep(.08,.01,length(p-vec2(-.60,.14)))+.14*smoothstep(.06,.01,length(p-vec2(-.68,.40)));return clamp(a,.4,1.10);}
void main(){
 vec2 u=vec2((gl_FragCoord.x-V.x)*V.z,(gl_FragCoord.y-V.y)*V.w),q=vec2((u.x-.5)*AR,u.y);float px=V.w;
 vec2 t=clamp(u,vec2(.001),vec2(.999));if(u.x<.0015)t.x=.998+min(u.x,0.);/* left of the picture: the empty table from its right */vec4 ax=textureGrad(AX,C(t),vec2(V.z/CR.y,0.),vec2(0.,V.w));float al=ax.r;
 // ---- sky, only where the house and the hills leave it open
 float k=clamp((u.y-.42)/.95,0.,1.);vec3 s=mix(H,Z,pow(k,.62));
 if(al<.996){
 if(ST>.002){vec2 g=q*13.;vec2 c=floor(g);float r=h1(c);if(r>.62){vec2 pos=.2+.6*vec2(h1(c+3.1),h1(c+7.7));vec2 d=g-c-pos;float big=step(.94,r),tw=.65+.35*sin(T*(1.+3.*h1(c+1.3))+r*40.);float a=big>.5?smoothstep(px*13.,-px*13.,star5(d*mat2(.96,.28,-.28,.96),.085)):smoothstep(.035+px*9.,.012,length(d))*(.35+.65*h1(c+5.));s=mix(s,vec3(1.,.93,.76),a*tw*ST*smoothstep(.0,.35,k+.08));}}
 {vec2 d=q-MO.xy;float r=.040,l=length(d);if(MO.w>.002&&l<r*4.){vec3 n=vec3(d/r,0.);n.z=sqrt(max(0.,1.-dot(n.xy,n.xy)));float an=MO.z*6.28319;vec3 li=vec3(sin(an),.10,-cos(an));float lit=smoothstep(-.08,.22,dot(n,normalize(li)));float m=smoothstep(r+px,r-px,l);vec3 mz=vec3(1.,.955,.86)*(.90+.10*n.z)*luna(d/r);s=mix(s,mix(s*.75+vec3(.030,.030,.040),mz,lit),m*MO.w);s+=vec3(1.,.93,.78)*.16*MO.w*(1.-m)*exp(-(l-r)/.045)*(.5-.5*cos(an));}}
 // the sun: a bright disc, a warm glow and slow soft rays; white gold when high, deep orange near the horizon
 {vec2 d=q-SU.xy;float l=length(d),r=.037,w=SU.w;if(w>.002){float hi=SU.z,e=max(l-r,0.),an=atan(d.y,d.x);vec3 wc=mix(vec3(1.,.60,.19),vec3(1.,.83,.40),hi),cc=mix(vec3(1.,.885,.56),vec3(1.,.965,.80),hi);
  float ry=pow(.5+.5*sin(an*8.+T*.04+1.3*sin(an*3.-T*.03)),2.5)*.65+pow(.5+.5*sin(an*13.-T*.05+2.*sin(an*2.+1.)),3.)*.35;ry*=smoothstep(0.,.030,e)*exp(-e/.085);
  float gl=.80*exp(-e/.011)+.34*exp(-e/.045)+.20*exp(-e/.19)+.30*ry;s=mix(s,mix(max(s*.92,wc),max(s,wc),hi),clamp(gl,0.,1.)*w*.92);s=mix(s,wc,(1.-hi)*w*clamp(.55*exp(-e/.040)+.26*exp(-e/.16),0.,1.));s+=wc*w*(.16*exp(-e/.050)+.09*exp(-e/.24)+.10*ry)*mix(.75,1.,hi);s=mix(s,cc*(1.02-.10*smoothstep(r*.45,r,l)*(1.-.4*hi)),smoothstep(r+.0045,r-.0045,l)*w);}}
 if(CL>.0){vec2 c=vec2(q.x*1.5-T*.0055,q.y*3.4);float f=fb(c+fb(c*2.)*.35);float m=smoothstep(.54,.80,f)*smoothstep(.46,.66,u.y)*CL;float sh=smoothstep(.50,.86,fb(c+vec2(.06,.16)));s=mix(s,CC*(1.-.30*sh),m*.85);}
 // ---- steam out of the rigatoni chimney
 if(ST>-1.&&WA>.01){vec2 d=q-CH;float hgt=d.y;if(hgt>-.01&&hgt<.34){float x=d.x-.10*hgt-.050*sin(hgt*14.-T*.8)*hgt*3.;float w=.013+hgt*.17;float f=fb(vec2(x*20.,hgt*13.-T*.75)+fb(vec2(x*10.,hgt*7.-T*.5))*1.3);float a=exp(-x*x/(w*w))*smoothstep(-.005,.02,hgt)*smoothstep(.34,.05,hgt)*smoothstep(.30,.74,f);s=mix(s,min(AM*.9+vec3(.10,.085,.07),vec3(1.)),a*.62*WA);}}
 }
 // ---- the house, every lamp its own picture
 float tw=.80+.34*h1(floor(t*vec2(190.,120.))+floor(T*1.6+h1(floor(t*vec2(190.,120.)))*9.));
 vec3 c=lights(t,tw);
 if(u.x>0.&&u.x<.10&&u.y<.285)c=mix(c,lights(vec2(.998-u.x,t.y),tw),(1.-smoothstep(0.,.10,u.x))*smoothstep(.285,.265,u.y));
 {float ib=step(.545,t.x)*step(t.x,.604)*step(.365,t.y)*step(t.y,.430);vec3 nt=texture(A5,C(t)).rgb;float tube=ib*smoothstep(.62,.93,max(nt.r,max(nt.g,nt.b))),lit=clamp(K[5]/.35,0.,1.);c=mix(c,dot(c,vec3(.34,.46,.20))*vec3(.44,.45,.48),smoothstep(.50,.80,max(nt.r,max(nt.g,nt.b)))*ib*step(t.y,.4215)*(1.-lit));c+=(pow(nt,vec3(2.4))*tube*2.3+pow(textureLod(A5,C(t),2.6).rgb,vec3(2.2))*ib*.75+pow(textureLod(A5,C(t),4.2).rgb,vec3(2.2))*.55)*lit;}
 float lay=0.;if(PA>.001){float n=fb(t*vec2(AR,1.)*26.)*.62+ns(t*vec2(AR,1.)*190.)*.38;lay=smoothstep(1.02-PA*.95,1.16-PA*.95,n+.42*ax.g)*smoothstep(.12,.5,ax.g);vec3 rt=pow(texture(RT,vec2(t.x,1.-t.y)).rgb,vec3(2.))*6.;c*=mix(vec3(1.),rt*(.80+.34*ns(t*vec2(AR,1.)*330.)),lay*.96);}
 vec3 im=tm(c*1.6);
 vec3 col=im+s*(1.-al);
 for(int i=0;i<7;i++){vec2 d=q-vec2((HB[i].x-.5)*AR,HB[i].y);float ln=HB[i].z*AR,r=length(d);if(r<ln){float a=atan(d.x,d.y)-T*(.55+.12*float(i%3))-float(i)*.9;a=mod(a,2.0944)-1.0472;a=abs(abs(a)-1.0472);float w=.0034*(1.-.72*r/ln);float b=smoothstep(w+px,w-px*.6,r*sin(min(a,1.57)))*smoothstep(ln,ln-px*2.,r);b=max(b,smoothstep(.0052+px,.0052-px,r));col=mix(col,min(AM*vec3(.98,.92,.80)+.02,vec3(1.)),b*.95);}}
 // ---- falling parmesan
 if(PF>.002){for(int i=0;i<4;i++){float sc=9.+6.5*float(i);vec2 p=q*sc;p.x+=float(i)*3.7;float cx=floor(p.x);p.y+=T*(sc*.30+2.2)*(.85+.3*h1(vec2(cx,float(i))))+h1(vec2(cx,9.))*31.;p.x+=.18*sin(T*1.7+cx*2.+p.y*.8);vec2 cc=floor(p);float r=h1(cc+float(i)*11.);if(r<PF*.62){vec2 d=p-cc-(.25+.5*vec2(h1(cc+2.),h1(cc+4.)));float an=r*44.+T*(r-.3)*14.;d=mat2(cos(an),-sin(an),sin(an),cos(an))*d;float f=smoothstep(.098,.060,length(d*vec2(1.,2.0+r*1.6)));vec3 fc=max(AM*vec3(1.,.93,.70)*1.08,vec3(.80,.66,.42)*(.42+.58*exp(-dot(q*vec2(1.6,1.)-vec2(0,.40),q*vec2(1.6,1.)-vec2(0,.40))*5.)));col=mix(col,min(fc*(.86+.28*h1(cc+8.)),vec3(1.)),f*.94);}}}
 float dn=smoothstep(.030,-.045,u.y);col*=1.-.96*dn;
 float vg=length((gl_FragCoord.xy-.5*R)/R.yy*vec2(.8,1.));col*=1.-.20*smoothstep(.45,1.1,vg);
 o=vec4(col+(h1(gl_FragCoord.xy+fract(T))-.5)/200.,1.);}`;

export function initHouse() {
  const root = document.querySelector<HTMLElement>("[data-house]"), canvas = root?.querySelector("canvas");
  if (!root || !canvas) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clock = root.querySelector<HTMLElement>("[data-house-clock]"), cheese = root.querySelector<HTMLButtonElement>("[data-house-cheese]");
  const base = JSON.parse(root.dataset.house ?? "{}");
  const time = new Intl.DateTimeFormat("en-US", { timeZone: base.timeZone, hour: "numeric", minute: "2-digit" });
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: base.timeZone, month: "2-digit", day: "2-digit" });
  let schedule = liveSchedule(base, null);
  // Same answer as the "Open now" line, asked at most once per minute of the day
  let known = new Map<number, boolean>();
  const isOpen = (ms: number) => {
    const m = Math.floor(ms / 6e4);
    if (!known.has(m)) known.set(m, openStatus(schedule, new Date(m * 6e4)).state === "open");
    return known.get(m)!;
  };

  /* ---------- what the picture looks like at a moment ---------- */
  let half = 1; // half the box's width, measured in heights of the picture
  function look(ms: number) {
    const k = sky(ms), a = k.sun.alt, open = isOpen(ms), dark = 1 - ss(-5, 5, a), day = ss(6, 30, a), low = ss(-1.5, 5, a) * (1 - ss(14, 34, a));
    const work = open || isOpen(ms + 150 * 6e4) || isOpen(ms - 75 * 6e4); // someone's in the kitchen
    const moon = ss(0, 25, k.moon.alt) * (0.5 - 0.5 * Math.cos(k.ph * 2 * Math.PI)) * (1 - ss(-9, -2, a));
    const md = month.format(ms).replace(/\D/g, ""), holidays = md >= "1120" || md <= "0106"; // string lights
    return {
      open, dark,
      K: [0.42928 * mix(0.12 + 0.11 * moon, 1.05, ss(-9, 16, a)), 4.23613 * low * 0.95, 3.00078 * day * 0.8, 1.32407 * (work ? mix(0.15, 1, dark) : dark * 0.3), 1.32183 * (work ? mix(0.55, 1, dark) : dark * 0.1), open ? 0.41862 * mix(0.8, 1, dark) : 0, holidays ? 2.94688 * dark * (work ? 1 : 0.55) : 0],
      SK: mix3([0.62, 0.74, 1.12], [1.12, 1, 0.92], ss(-8, 8, a)), Z: skyAt(a, 1), H: skyAt(a, 2),
      AM: mix3(mix3([0.16, 0.17, 0.26], [0.98, 0.62, 0.36], ss(-7, 3, a)), [1, 0.98, 0.94], ss(4, 20, a)),
      CC: mix3(mix3([0.09, 0.09, 0.17], [1, 0.62, 0.46], ss(-8, 0, a)), [1, 0.985, 0.96], ss(3, 18, a)),
      ST: 1 - ss(-12, -5, a), WA: work ? 1 : 0,
      SU: [-Math.sin(k.sun.h) * Math.min(0.8, half * 0.86), 0.735 + 0.215 * (1 - Math.exp(-Math.max(a + 2, -4) / 14)), ss(3, 22, a), ss(-5, -1, a)],
      MO: [-Math.sin(k.moon.h) * Math.min(0.72, half * 0.86), 0.44 + 0.62 * (1 - Math.exp(-Math.max(k.moon.alt + 4, 0) / 34)), k.ph, ss(-3, 3, k.moon.alt) * (1 - ss(-6, 4, a) * 0.75)],
    };
  }
  type Look = ReturnType<typeof look>;
  const blend = (a: Look, b: Look, k: number): Look => ({
    ...b, K: mix3(a.K, b.K, k), SK: mix3(a.SK, b.SK, k), Z: mix3(a.Z, b.Z, k), H: mix3(a.H, b.H, k), AM: mix3(a.AM, b.AM, k), CC: mix3(a.CC, b.CC, k),
    ST: mix(a.ST, b.ST, k), WA: mix(a.WA, b.WA, k), dark: mix(a.dark, b.dark, k),
  });

  let sign = false, signAt = -1e9, layer = 0, fall = 0; // the OPEN sign; parmesan lying and falling

  /* ---------- the graphics card ---------- */
  let gl: WebGL2RenderingContext | null = null;
  const spots: Record<string, WebGLUniformLocation | null> = {};
  let program: WebGLProgram;
  const U = (n: string) => (spots[n] ??= gl!.getUniformLocation(program, n));
  const held: WebGLTexture[] = [];
  /** From now on, this is the picture drawn with */
  function use(unit: number, name: string, tex: WebGLTexture) {
    const g = gl!;
    if (held[unit]) g.deleteTexture(held[unit]);
    g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(g.TEXTURE_2D, held[unit] = tex);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.uniform1i(U(name), unit);
  }
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  /** Slices of a picture, unpacked away from the page's own work: a whole one at once would stop the scrolling */
  const SLICE = 200;
  type Sliced = { w: number; h: number; slices: ImageBitmap[] };
  async function picture(name: string): Promise<Sliced> {
    const res = await fetch(file(name));
    if (!res.ok) throw Error(name);
    const whole = await createImageBitmap(await res.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const { width: w, height: h } = whole, slices: ImageBitmap[] = [];
    for (let y = 0; y < h; y += SLICE) slices.push(await createImageBitmap(whole, 0, y, w, Math.min(SLICE, h - y)));
    whole.close();
    return { w, h, slices };
  }
  /** One slice per frame */
  async function upload(unit: number, name: string, { w, h, slices }: Sliced) {
    const g = gl!, levels = Math.floor(Math.log2(Math.max(w, h))) + 1, fresh = g.createTexture()!;
    const on = () => { g.activeTexture(g.TEXTURE15); g.bindTexture(g.TEXTURE_2D, fresh); }; // aside, so drawing can go on
    on(); g.texStorage2D(g.TEXTURE_2D, levels, g.RGBA8, w, h);
    for (let i = 0; i < slices.length; i++) {
      await frame(); on();
      g.texSubImage2D(g.TEXTURE_2D, 0, 0, i * SLICE, g.RGBA, g.UNSIGNED_BYTE, slices[i]); slices[i].close();
    }
    await frame(); on(); g.generateMipmap(g.TEXTURE_2D);
    return () => use(unit, name, fresh);
  }
  const slot = (i: number) => (i < 7 ? `A${i}` : "AX");
  /** Every picture in this size, one after another (so a phone never holds them all unpacked twice), shown together */
  async function all(size: string | number) {
    const show: (() => void)[] = [], names = [...LIGHTS, "aux"];
    for (let i = 0; i < names.length; i++) show.push(await upload(i, slot(i), await picture(`${names[i]}-${size}`)));
    return () => show.forEach((f) => f());
  }
  const part = () => gl!.uniform2f(U("CR"), middle ? MIDDLE[0] : 0, middle ? MIDDLE[1] : 1);
  let middle = false, widening = false; // only the middle of the pictures is loaded
  /** A phone turned on its side shows more than the middle */
  async function widen() {
    if (widening) return;
    widening = true;
    const show = await all(WIDE).catch(() => null);
    widening = false;
    if (!show || gl!.isContextLost()) return;
    show(); middle = false; part(); fit();
  }

  async function load() {
    gl = canvas!.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) throw Error("no webgl2");
    middle = window.innerWidth <= NARROW;
    program = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, "#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}"], [gl.FRAGMENT_SHADER, FS]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    // Asking about it too early would make the page wait until it's done
    const later = gl.getExtension("KHR_parallel_shader_compile");
    for (const from = performance.now(); later && !gl.getProgramParameter(program, later.COMPLETION_STATUS_KHR) && performance.now() - from < 8000; ) await frame();
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error("shader");
    gl.useProgram(program); gl.bindVertexArray(gl.createVertexArray());
    (await all(middle ? "phone" : WIDE))();
    use(8, "RT", gl.createTexture()!); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([200, 200, 200, 255])); gl.generateMipmap(gl.TEXTURE_2D);
    part();
    gl.uniform1f(U("AR"), RATIO); gl.uniform3fv(U("HB"), new Float32Array(HUBS.flat())); gl.uniform2f(U("CH"), (CHIMNEY[0] - 0.5) * RATIO, CHIMNEY[1]);
    // The first drawing is the slow one: a single dot, before anyone sees it
    await frame();
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, 1, 1); draw(look(Date.now()), 0); gl.disable(gl.SCISSOR_TEST);
    await frame();
  }

  let shown: Look | null = null;
  let sharp = 1, ease = 1, view = [0, 0, 1, 1]; // ease: less than 1 on a device that can't keep up
  /** A new size empties the canvas, so it's drawn again at once */
  function fit() {
    const w = canvas!.clientWidth, h = canvas!.clientHeight;
    if (!w || !h) return;
    if (middle && w > NARROW) widen();
    const v = houseView(w, h), screen = window.devicePixelRatio || 1;
    // As sharp as the screen, as far as the pictures go; never coarser than one pixel per point
    sharp = Math.max(Math.min(screen, 1), Math.min(screen, 2.5, (WIDE / v.iw) * 1.1) * ease);
    canvas!.width = Math.round(w * sharp); canvas!.height = Math.round(h * sharp);
    view = [v.x * sharp, v.y * sharp, 1 / (v.iw * sharp), 1 / (v.ih * sharp)];
    half = w / 2 / v.ih;
    if (shown) draw(shown, performance.now());
  }

  function draw(s: Look, now: number) {
    const g = gl!, T = now / 1000;
    if (s.open !== sign) { sign = s.open; signAt = now; }
    const K = [...s.K], f = (now - signAt) / 1000;
    if (sign && f < 1.1 && !still) K[5] *= [0, 1, 0, 0, 1, 0.2, 1, 0, 1, 1, 1][Math.floor(f * 10)] ?? 1; // neon stutters awake
    if (!still) K[4] *= 1 + 0.025 * Math.sin(T * 7.1) + 0.02 * Math.sin(T * 11.7 + 1);
    g.viewport(0, 0, canvas!.width, canvas!.height);
    g.uniform2f(U("R"), canvas!.width, canvas!.height); g.uniform4f(U("V"), view[0], view[1], view[2], view[3]);
    g.uniform1f(U("T"), still ? 3 : T % 3600); g.uniform1fv(U("K"), new Float32Array(K));
    for (const n of ["Z", "H", "AM", "SK", "CC"] as const) g.uniform3fv(U(n), s[n]);
    g.uniform4fv(U("SU"), s.SU); g.uniform4fv(U("MO"), s.MO);
    g.uniform1f(U("ST"), s.ST); g.uniform1f(U("WA"), s.WA); g.uniform1f(U("CL"), mix(0.55, 1, 1 - s.dark));
    g.uniform1f(U("PA"), layer); g.uniform1f(U("PF"), still ? 0 : fall);
    g.drawArrays(g.TRIANGLES, 0, 3);
  }

  /* ---------- the day passes on the way down the page ---------- */
  const goal = () => {
    if (still) return 0;
    const b = root.getBoundingClientRect(), vh = window.innerHeight;
    return -11 * 60 * (1 - ss(0, 1, (vh - b.top) / (vh * 0.78))); // minutes from now; 0 once it fills most of the screen
  };
  let offset = -11 * 60, tone = "", said = "";
  function words(ms: number, s: Look) {
    const t = time.format(ms);
    if (clock && t !== said) clock.textContent = said = t;
    const lum = (c: V3) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], to = 0.6 * lum(s.Z) + 0.4 * lum(s.H) > 0.42 ? "day" : "night";
    if (to !== tone) root!.dataset.tone = tone = to;
  }

  let grating = false, ready = false, visible = false, running = false, last = 0, spent = 0, stopAt = 0;
  let lastY = 0, speed = 0; // px per ms: while the page flies by, scrolling comes first
  let slow = 0, frames = 0, sum = 0; // how this device keeps up: 0 fine, 1 and 2 a bit coarser, 3 hardly moving (and sharp again)
  function tick(now: number) {
    if (!visible || document.hidden) { running = false; return; }
    requestAnimationFrame(tick);
    if (shown && document.documentElement.classList.contains("is-slurping")) { last = now; return; } // the noodle needs every frame
    const gap = now - last; last = now; spent += gap;
    speed = mix(speed, Math.abs(window.scrollY - lastY) / Math.max(8, gap), 0.4); lastY = window.scrollY;
    if (gap < 1000 && ++frames > 8) sum += gap;
    if (frames === 32) {
      const mean = sum / 24;
      if (mean > 36 && slow < 3) { slow = Math.min(3, slow + (mean > 90 ? 2 : 1)); ease = [1, 0.75, 0.56, 0.75][slow]; fit(); }
      frames = 0; sum = 0;
    }
    const want = goal(), busy = Math.abs(want - offset) > 0.5 || grating || fall > 0.02;
    if (spent < (still ? 1000 : slow > 2 ? (busy ? 200 : 2000) : speed > 1.2 ? 80 : busy ? 31 : 45)) return;
    const d = Math.min(spent / 1000, 0.25); spent = 0;
    offset = Math.abs(want - offset) < 0.5 ? want : offset + (want - offset) * (1 - Math.exp(-d * 6));
    fall = mix(fall, grating ? 1 : 0, 1 - Math.exp(-d * (grating ? 5 : 2.2)));
    if (grating) layer = Math.min(1, layer + d / 6); else if (layer > 0 && now - stopAt > 45000) layer = Math.max(0, layer - d / 60);
    const ms = Date.now() + offset * 6e4, s = look(ms);
    shown = shown ? blend(shown, s, still ? 1 : 1 - Math.exp(-d * 8)) : s;
    words(ms, shown); draw(shown, now);
  }
  const wake = () => { if (ready && visible && !running) { running = true; last = performance.now(); lastY = window.scrollY; frames = 0; sum = 0; requestAnimationFrame(tick); } };

  /* ---------- "say when" ---------- */
  if (cheese && !still) {
    let word = 0, from = 0, wait = 0, cheeseReady = false;
    const say = (t: string) => { cheese.textContent = t; window.clearTimeout(word); };
    const start = () => {
      window.clearTimeout(wait);
      if (!cheeseReady) { cheeseReady = true; picture("ratio").then((p) => upload(8, "RT", p)).then((show) => show()).catch(() => {}); }
      grating = true; from = performance.now(); say("Say when");
    };
    const stop = () => {
      if (!grating) return;
      window.clearTimeout(wait);
      // A quick tap still gets a good dusting
      wait = window.setTimeout(() => {
        grating = false; stopAt = performance.now(); say("When!");
        word = window.setTimeout(() => (cheese.textContent = layer > 0.96 ? "That is a lot of cheese" : "More parmesan?"), 1600);
      }, Math.max(0, 1800 - (performance.now() - from)));
    };
    cheese.addEventListener("pointerdown", start);
    cheese.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } });
    for (const n of ["pointerup", "pointercancel", "pointerleave", "keyup", "blur"]) cheese.addEventListener(n, stop);
    cheese.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** No WebGL: one photo of it, lying exactly where the picture would */
  const photo = () => {
    ready = false; canvas.hidden = true; if (cheese) cheese.hidden = true; if (clock) clock.parentElement!.hidden = true;
    const img = new Image(), put = () => { const v = houseView(root.clientWidth, root.clientHeight); img.style.cssText = `position:absolute;left:${v.x}px;bottom:${v.y}px;width:${v.iw}px;height:${v.ih}px;max-width:none`; };
    img.alt = ""; img.src = file("closed-at-dusk"); put(); new ResizeObserver(put).observe(root); canvas.after(img);
  };

  window.addEventListener(LIVE_EVENT, (e) => { schedule = liveSchedule(base, (e as CustomEvent<Live>).detail); known = new Map(); });
  document.addEventListener("visibilitychange", wake);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(root);
  const near = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    near.disconnect();
    load().then(() => {
      fit(); new ResizeObserver(fit).observe(canvas);
      canvas.addEventListener("webglcontextlost", photo, { once: true });
      ready = true; root.dataset.ready = ""; if (cheese && !still) cheese.hidden = false; wake();
    }).catch(photo);
  }, { rootMargin: "3000px 0px" });
  near.observe(root);
}
