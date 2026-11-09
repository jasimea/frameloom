import { SHADERS, VERT } from './shader-transitions.glsl'

/**
 * GPU shader transitions (whip pan, light leak, glow iris, glitch…), ported from HyperFrames
 * (Apache-2.0). Both sides of a cut arrive as output-size layers, which may be see-through (a
 * graphic, or a letterboxed clip): each shader runs once on colour and once on transparency, and a
 * last pass puts the two together, so the effect keeps the layers' alpha. Works wherever WebGL does
 * (editor, export, cloud render); elsewhere the caller falls back to a dissolve.
 */

export const SHADER_TRANSITIONS = Object.keys(SHADERS)
export const isShaderTransition = (kind: string) => Object.hasOwn(SHADERS, kind)

const COMBINE_VERT =
  'attribute vec2 a_pos; varying vec2 v_uv; void main(){v_uv=a_pos*0.5+0.5; gl_Position=vec4(a_pos,0,1);}'
const COMBINE_FRAG =
  'precision mediump float; varying vec2 v_uv; uniform sampler2D u_color, u_alpha;' +
  'void main(){vec3 c=texture2D(u_color,v_uv).rgb; float a=clamp(texture2D(u_alpha,v_uv).r,0.,1.);' +
  'gl_FragColor=vec4(min(c,vec3(a)),a);}'

interface Gl {
  canvas: OffscreenCanvas
  gl: WebGLRenderingContext
  quad: WebGLBuffer
  programs: Map<string, WebGLProgram>
  combine: WebGLProgram
  from: WebGLTexture
  to: WebGLTexture
  passes: { tex: WebGLTexture; fb: WebGLFramebuffer }[]
  w: number
  h: number
}

let state: Gl | null | undefined
/** WebGL is not available here: remember it, so later frames go straight to the fallback. */
function fail(): null {
  state = null
  return null
}

function compile(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
  const prog = gl.createProgram()
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('[transitions] shader compile failed:', gl.getShaderInfoLog(s))
      return null
    }
    return s
  }
  const v = sh(gl.VERTEX_SHADER, vs)
  const f = sh(gl.FRAGMENT_SHADER, fs)
  if (!prog || !v || !f) return null
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null
}

function texture(gl: WebGLRenderingContext) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  return t
}

function setup(w: number, h: number): Gl | null {
  if (state === null) return null
  if (state && state.w === w && state.h === h) return state
  if (!state) {
    if (typeof OffscreenCanvas === 'undefined') return fail()
    const canvas = new OffscreenCanvas(w, h)
    const gl = canvas.getContext('webgl', {
      premultipliedAlpha: true,
      antialias: false,
    }) as WebGLRenderingContext | null
    if (!gl) return fail()
    const combine = compile(gl, COMBINE_VERT, COMBINE_FRAG)
    if (!combine) return fail()
    const quad = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
    const passes = [0, 1].map(() => {
      const tex = texture(gl)
      const fb = gl.createFramebuffer()!
      return { tex, fb }
    })
    state = { canvas, gl, quad, programs: new Map(), combine, from: texture(gl), to: texture(gl), passes, w: 0, h: 0 }
  }
  const s = state
  s.canvas.width = w
  s.canvas.height = h
  for (const p of s.passes) {
    s.gl.bindTexture(s.gl.TEXTURE_2D, p.tex)
    s.gl.texImage2D(s.gl.TEXTURE_2D, 0, s.gl.RGBA, w, h, 0, s.gl.RGBA, s.gl.UNSIGNED_BYTE, null)
    s.gl.bindFramebuffer(s.gl.FRAMEBUFFER, p.fb)
    s.gl.framebufferTexture2D(s.gl.FRAMEBUFFER, s.gl.COLOR_ATTACHMENT0, s.gl.TEXTURE_2D, p.tex, 0)
  }
  s.gl.bindFramebuffer(s.gl.FRAMEBUFFER, null)
  s.w = w
  s.h = h
  return s
}

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '')
  const f = h.length === 3 ? h.replace(/./g, (c) => c + c) : h.slice(0, 6)
  const n = Number.parseInt(f, 16)
  return Number.isNaN(n) ? [1, 0.6, 0.2] : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function draw(gl: WebGLRenderingContext, prog: WebGLProgram, quad: WebGLBuffer) {
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, quad)
  const loc = gl.getAttribLocation(prog, 'a_pos')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  gl.drawArrays(gl.TRIANGLES, 0, 6)
}

/**
 * The frame of shader transition `kind` at `progress` (0 → all `from`, 1 → all `to`), as a canvas
 * the caller draws (premultiplied, same size as the layers). Null when WebGL is unavailable or the
 * shader fails: the caller falls back. `accent` (hex) tints glows, leaks and burns.
 */
export function renderShaderTransition(
  kind: string,
  from: CanvasImageSource | null,
  to: CanvasImageSource | null,
  w: number,
  h: number,
  progress: number,
  accent = '#ff8a3d',
): OffscreenCanvas | null {
  const def = SHADERS[kind]
  if (!def) return null
  const s = setup(w, h)
  if (!s) return null
  const { gl } = s
  let prog = s.programs.get(kind)
  if (!prog) {
    const p = compile(gl, VERT, def.frag)
    if (!p) return null
    prog = p
    s.programs.set(kind, prog)
  }
  // Upload both sides (an empty side is transparent).
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  for (const [tex, src] of [
    [s.from, from],
    [s.to, to],
  ] as const) {
    gl.bindTexture(gl.TEXTURE_2D, tex)
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  }
  const a = rgb(accent)
  const dark = a.map((x) => x * 0.4) as [number, number, number]
  const bright = a.map((x) => x + (1 - x) * 0.5) as [number, number, number]
  gl.viewport(0, 0, w, h)
  gl.disable(gl.BLEND)
  // Two passes of the transition: colour, then transparency.
  for (const [i, pass] of s.passes.entries()) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, pass.fb)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, s.from)
    gl.uniform1i(gl.getUniformLocation(prog, 'u_from'), 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, s.to)
    gl.uniform1i(gl.getUniformLocation(prog, 'u_to'), 1)
    gl.uniform1f(gl.getUniformLocation(prog, 'u_progress'), Math.min(1, Math.max(0, progress)))
    gl.uniform2f(gl.getUniformLocation(prog, 'u_resolution'), w, h)
    gl.uniform3f(gl.getUniformLocation(prog, 'u_accent'), ...a)
    gl.uniform3f(gl.getUniformLocation(prog, 'u_accent_dark'), ...dark)
    gl.uniform3f(gl.getUniformLocation(prog, 'u_accent_bright'), ...bright)
    gl.uniform1f(gl.getUniformLocation(prog, 'u_alphaPass'), i)
    draw(gl, prog, s.quad)
  }
  // Put colour and transparency together on the canvas.
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(s.combine)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, s.passes[0]!.tex)
  gl.uniform1i(gl.getUniformLocation(s.combine, 'u_color'), 0)
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_2D, s.passes[1]!.tex)
  gl.uniform1i(gl.getUniformLocation(s.combine, 'u_alpha'), 1)
  draw(gl, s.combine, s.quad)
  return s.canvas
}
