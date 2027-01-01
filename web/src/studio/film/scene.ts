/**
 * The flooded library, drawn with WebGL2 and no library.
 *
 * One picture of the empty room is laid over a grid that a depth picture
 * pushes into 3D, so a moving camera sees real parallax. Past the edges the
 * room is mirrored. The diver is a flat cut-out with a rippling reflection,
 * among drifting pages and dust.
 */
import depthUrl from "./assets/depth.png";
import diverUrl from "./assets/diver.webp";
import plateUrl from "./assets/plate.webp";
import { clamp, DIVER_X, DIVER_Z, smooth, type Pose } from "./moves";

export interface Scene {
	/** `shift` slides the picture sideways (1 is half a screen); `fade` 0 is black. */
	draw(pose: Pose, t: number, shift?: number, fade?: number): void;
	/** Match the canvas to its box. `scale` below 1 trades sharpness for speed. */
	resize(scale: number): void;
	dispose(): void;
}

const HEAD = "#version 300 es\nprecision highp float;";

const PROJECT = `uniform vec3 C;uniform vec3 R;uniform vec3 L;
vec4 proj(vec3 P){vec3 d=P-C;float cy=cos(R.x),sy=sin(R.x),cp=cos(R.y),sp=sin(R.y),cr=cos(R.z),sr=sin(R.z);
d=vec3(d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy);d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);d.xy=vec2(d.x*cr+d.y*sr,-d.x*sr+d.y*cr);
return vec4(d.x/L.x+L.z*d.z,(d.y-.088*d.z)/L.y,1.004*d.z-.1002,d.z);}`;

/** The grade every surface shares: a cool lift and darker corners. */
const FINISH = `uniform float T;uniform float FADE;uniform vec2 RES;
vec3 finish(vec3 c){vec2 s=gl_FragCoord.xy/RES;c=pow(c,vec3(.93))*1.1;c=mix(c,c*vec3(.93,.95,1.12),.5);
c*=1.-.5*pow(length((s-.5)*vec2(1.05,1.)),2.2);return c*FADE;}`;

const ROOM_VERTEX = `${PROJECT}in vec2 a;uniform sampler2D D;out vec2 u;out float w;out vec3 W;
void main(){u=vec2(-.5,-.3)+a*vec2(2.,1.55);vec2 m=abs(u);m=mix(m,2.-m,step(1.,m));vec4 t=textureLod(D,m,0.);
float fit=max(2.771*(u.y-.604)-.1144,0.);w=u.y>1.?1.:smoothstep(.3,.7,t.g);float d=mix(t.r,fit,w),z=1./(d+.1144);
W=vec3((u.x-.5)*1.5072*z,-(u.y-.604)*.848*z,z);gl_Position=proj(W);}`;

const ROOM_FRAGMENT = `${FINISH}in vec2 u;in float w;in vec3 W;uniform sampler2D M;out vec4 o;
void main(){vec2 p=W.xz;float r=length(p-vec2(.003,1.43));
float a=sin(p.x*13.+T*1.1+sin(p.y*6.+T*.7)*1.6),b=sin(p.y*21.-T*1.5+p.x*4.+a*.6),ring=sin(r*44.-T*3.6)*exp(-r*2.4);
vec2 off=w*vec2(.0026*a+.003*ring,.0032*b+.007*ring)/max(W.z*.7,.5);
vec3 c=texture(M,u+off).rgb;c+=w*(pow(max(ring,0.),3.)*.16+max(a*b,0.)*.012)*vec3(.7,.82,1.);
float roof=smoothstep(.62,.95,max(c.r,c.b))*(1.-w);c+=roof*vec3(.10,.13,.2);
c+=(1.-exp(-max(W.z-2.,0.)*.12))*vec3(.035,.05,.085);o=vec4(finish(c),1.);}`;

/** The diver, and with FLIP set the reflection. */
const DIVER_VERTEX = `${PROJECT}in vec2 a;uniform float TURN;uniform float FLIP;out vec2 u;
void main(){u=a;float x=mix(-.1395,.1458,a.x)-.003,y=mix(.2339,-.3146,a.y);if(FLIP>.5)y=-.612-y-.004;
gl_Position=proj(vec3(.003+x*cos(TURN),y,1.43+x*sin(TURN)));}`;

const DIVER_FRAGMENT = `${FINISH}in vec2 u;uniform sampler2D M;uniform float FLIP;uniform float SEEN;out vec4 o;
void main(){vec2 q=u;if(FLIP>.5)q.x+=(sin(q.y*46.+T*2.4)*.03+sin(q.y*21.-T*1.7)*.03)*(1.05-q.y);
vec4 c=texture(M,clamp(q,0.,1.));float al=c.a;
if(FLIP>.5)al*=.5*smoothstep(.05,1.,q.y);else al*=1.-smoothstep(.93,.985,q.y+.008*sin(q.x*30.+T*2.));
o=vec4(finish(c.rgb*(FLIP>.5?.42:1.)),1.)*al*SEEN;}`;

const DUST_VERTEX = `${PROJECT}in vec4 a;uniform float T;uniform float PX;out float k;
void main(){vec3 p=a.xyz;p.y=mod(p.y-T*.012*a.w+.3,1.7)-.3;p.x+=.06*sin(T*.2*a.w+a.z*9.);gl_Position=proj(p);
k=a.w*smoothstep(.2,.6,gl_Position.w);gl_PointSize=clamp(PX*.0035*a.w/max(gl_Position.w,.1),1.,PX*.02);}`;

const DUST_FRAGMENT = `in float k;out vec4 o;uniform float FADE;
void main(){float d=length(gl_PointCoord-.5);o=vec4(vec3(.62,.72,1.)*smoothstep(.5,.0,d)*.34*k*FADE,0.);}`;

const PAGE_VERTEX = `${PROJECT}in vec2 a;uniform vec3 AT;uniform vec3 SPIN;out vec2 u;out float light;
mat3 rx(float t){float c=cos(t),s=sin(t);return mat3(1,0,0,0,c,s,0,-s,c);}
mat3 ry(float t){float c=cos(t),s=sin(t);return mat3(c,0,-s,0,1,0,s,0,c);}
mat3 rz(float t){float c=cos(t),s=sin(t);return mat3(c,s,0,-s,c,0,0,0,1);}
void main(){u=a;vec2 q=a-.5;mat3 m=ry(SPIN.y)*rx(SPIN.x)*rz(SPIN.z);vec3 p=m*vec3(q.x*.05,q.y*.068,.012*(q.x*q.x*4.));
light=abs((m*vec3(q.x*.6,0,1)).y)*.55+.3;gl_Position=proj(AT+p);}`;

const PAGE_FRAGMENT = `${FINISH}in vec2 u;in float light;out vec4 o;
float speck(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec3 c=vec3(.74,.75,.74)*light;
float line=step(.5,fract(u.y*13.))*step(.12,u.x)*step(u.x,.88)*step(.1,u.y)*step(u.y,.9);
c*=1.-.35*line*step(speck(vec2(floor(u.y*13.),floor(u.x*9.))),.85);o=vec4(finish(c),1.);}`;

interface Program {
	program: WebGLProgram;
	uniform(name: string): WebGLUniformLocation | null;
}

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
	const program = gl.createProgram();
	for (const [type, source] of [
		[gl.VERTEX_SHADER, vertex],
		[gl.FRAGMENT_SHADER, fragment],
	] as const) {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, HEAD + source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	}
	gl.bindAttribLocation(program, 0, "a");
	gl.linkProgram(program);
	const found = new Map<string, WebGLUniformLocation | null>();
	return {
		program,
		uniform(name) {
			if (!found.has(name)) found.set(name, gl.getUniformLocation(program, name));
			return found.get(name)!;
		},
	};
}

/** Decoded off the main thread, with the diver's soft edges as they were saved. */
async function picture(url: string): Promise<ImageBitmap> {
	const response = await fetch(url);
	if (!response.ok) throw new Error("A picture of the film did not load.");
	return createImageBitmap(await response.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
}

/** Lets the page answer a tap or a scroll between two pieces of setting up. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

/** The room's grid. The depth picture bends it in the vertex shader. */
function grid(columns: number, rows: number): { points: Float32Array; order: Uint32Array } {
	const points = new Float32Array((columns + 1) * (rows + 1) * 2);
	const order = new Uint32Array(columns * rows * 6);
	let k = 0;
	for (let y = 0; y <= rows; y++) {
		for (let x = 0; x <= columns; x++) {
			points[k++] = x / columns;
			points[k++] = y / rows;
		}
	}
	k = 0;
	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < columns; x++) {
			const i = y * (columns + 1) + x;
			order[k++] = i;
			order[k++] = i + 1;
			order[k++] = i + columns + 1;
			order[k++] = i + 1;
			order[k++] = i + columns + 2;
			order[k++] = i + columns + 1;
		}
	}
	return { points, order };
}

const DUST = 220;
const PAGES = 15;

/** Rejects when WebGL2 or one of the pictures isn't available. */
export async function createScene(canvas: HTMLCanvasElement, small: boolean): Promise<Scene> {
	const context = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
	if (!context) throw new Error("WebGL2 is not available.");
	const gl = context;
	const [plate, depth, diver] = await Promise.all([picture(plateUrl), picture(depthUrl), picture(diverUrl)]);

	const room = compile(gl, ROOM_VERTEX, ROOM_FRAGMENT);
	const figure = compile(gl, DIVER_VERTEX, DIVER_FRAGMENT);
	const dust = compile(gl, DUST_VERTEX, DUST_FRAGMENT);
	const page = compile(gl, PAGE_VERTEX, PAGE_FRAGMENT);

	function texture(image: ImageBitmap, unit: number, wrap: number, mipmaps: boolean) {
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
		if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
		image.close();
	}
	await breathe();
	texture(diver, 2, gl.CLAMP_TO_EDGE, true);
	texture(depth, 1, gl.CLAMP_TO_EDGE, false);
	await breathe();
	texture(plate, 0, gl.MIRRORED_REPEAT, true);
	const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
	if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);

	function shape(data: Float32Array, size: number, order?: Uint32Array): WebGLVertexArrayObject {
		const array = gl.createVertexArray();
		gl.bindVertexArray(array);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, size, gl.FLOAT, false, 0, 0);
		if (order) {
			gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
			gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
		}
		return array;
	}
	await breathe();
	const mesh = small ? grid(380, 210) : grid(760, 400);
	const roomShape = shape(mesh.points, 2, mesh.order);
	const square = shape(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2);

	// The same scatter on every visit.
	let seed = 7;
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const specks = new Float32Array(DUST * 4);
	for (let i = 0; i < DUST; i++) specks.set([(random() - 0.5) * 3.4, random() * 1.7, 0.3 + random() * 4, 0.4 + random()], i * 4);
	const dustShape = shape(specks, 4);
	const pages = Array.from({ length: PAGES }, () => {
		let x = (random() - 0.5) * 2.2;
		// Keep the space in front of the diver clear.
		if (Math.abs(x) < 0.22) x += 0.35 * Math.sign(x || 1);
		return { x, y: random() * 1.5, z: 0.95 + random() * 2.6, speed: 0.5 + random() * 0.7, turn: random() * 6.28 };
	});
	const behind = pages.filter((p) => p.z > DIVER_Z);
	const inFront = pages.filter((p) => p.z <= DIVER_Z);

	gl.enable(gl.DEPTH_TEST);
	gl.depthFunc(gl.LEQUAL);
	await breathe();
	// Asked last: the shaders have been compiling side by side meanwhile.
	for (const { program } of [room, figure, dust, page]) {
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("The film's shaders did not compile.");
	}

	return {
		draw(pose, t, shift = 0, fade = 1) {
			const { width, height } = canvas;
			const aspect = width / height;
			const lens = Math.min(0.424, 0.7536 / aspect) / pose.zoom;
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.012 * fade, 0.02 * fade, 0.04 * fade, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

			const use = (p: Program) => {
				gl.useProgram(p.program);
				gl.uniform3f(p.uniform("C"), pose.x, pose.y, pose.z);
				gl.uniform3f(p.uniform("R"), pose.yaw, pose.pitch, pose.roll);
				gl.uniform3f(p.uniform("L"), lens * aspect, lens, shift);
				gl.uniform1f(p.uniform("T"), t);
				gl.uniform1f(p.uniform("FADE"), fade);
				gl.uniform2f(p.uniform("RES"), width, height);
			};
			const drawPages = (list: typeof pages) => {
				gl.disable(gl.BLEND);
				gl.bindVertexArray(square);
				use(page);
				for (const p of list) {
					if (p.z - pose.z < 0.3) continue;
					const y = ((((p.y - t * 0.035 * p.speed) % 1.5) + 1.5) % 1.5) - 0.29;
					// A page that has reached the water stops turning.
					const falling = y < -0.27 ? 0 : 1;
					gl.uniform3f(page.uniform("AT"), p.x + 0.09 * Math.sin(t * 0.5 * p.speed + p.turn), y, p.z);
					gl.uniform3f(
						page.uniform("SPIN"),
						p.turn + t * 0.6 * p.speed * falling,
						p.turn * 2 + t * 0.35 * p.speed * falling,
						Math.sin(t * 0.7 * p.speed + p.turn) * 0.8,
					);
					gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				}
			};

			gl.disable(gl.BLEND);
			use(room);
			gl.uniform1i(room.uniform("M"), 0);
			gl.uniform1i(room.uniform("D"), 1);
			gl.bindVertexArray(roomShape);
			gl.drawElements(gl.TRIANGLES, mesh.order.length, gl.UNSIGNED_INT, 0);
			drawPages(behind);

			const away = DIVER_Z - pose.z;
			const seen = smooth(0.12, 0.34, away);
			if (seen > 0) {
				gl.enable(gl.BLEND);
				gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
				gl.disable(gl.DEPTH_TEST);
				gl.bindVertexArray(square);
				use(figure);
				gl.uniform1i(figure.uniform("M"), 2);
				gl.uniform1f(figure.uniform("SEEN"), seen);
				gl.uniform1f(figure.uniform("TURN"), Math.atan2(pose.x - DIVER_X, Math.max(away, 0.3)) * 0.8);
				for (const flip of [1, 0]) {
					gl.uniform1f(figure.uniform("FLIP"), flip);
					gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				}
				gl.enable(gl.DEPTH_TEST);
			}
			drawPages(inFront);

			gl.enable(gl.BLEND);
			gl.blendFunc(gl.ONE, gl.ONE);
			gl.depthMask(false);
			use(dust);
			gl.uniform1f(dust.uniform("PX"), height);
			gl.bindVertexArray(dustShape);
			gl.drawArrays(gl.POINTS, 0, DUST);
			gl.depthMask(true);
		},
		resize(scale) {
			const density = clamp(window.devicePixelRatio || 1, 1, small ? 1.75 : 1.5) * scale;
			const width = Math.round(canvas.clientWidth * density);
			const height = Math.round(canvas.clientHeight * density);
			if (width && height && (canvas.width !== width || canvas.height !== height)) {
				canvas.width = width;
				canvas.height = height;
			}
		},
		dispose() {
			gl.getExtension("WEBGL_lose_context")?.loseContext();
		},
	};
}
