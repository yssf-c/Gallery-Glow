// Keeps a picture on the GPU and only ever adds the strokes that are new.
import { FLOATS, before, draws, keeping, position, settling } from './film.mjs';
import { screenFragment, screenVertex, strokeFragment, strokeVertex } from './shaders.mjs';

const PRIMED = [0.905, 0.880, 0.825, 1];

export class PaintedCanvas {
  constructor(element) {
    this.element = element;
    const gl = this.gl = element.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL 2.');
    this.brush = this.program(strokeVertex, strokeFragment);
    this.screen = this.program(screenVertex, screenFragment);
    this.reached = { stroke: 0, part: 0 };
    this.kept = null;
  }

  program(vertex, fragment) {
    const gl = this.gl, program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return new Proxy({ program }, { get: (own, name) => name === 'program' ? program : own[name] ??= gl.getUniformLocation(program, name) });
  }

  texture(width, height, format, wrap, filter, data) {
    const gl = this.gl, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else if (data) gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    if (data) gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap], [gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return texture;
  }

  layer() {
    const gl = this.gl, { width, height } = this;
    const paint = this.texture(width, height, gl.RGBA8, gl.CLAMP_TO_EDGE, gl.NEAREST), relief = this.texture(width, height, gl.RGBA8, gl.CLAMP_TO_EDGE, gl.NEAREST);
    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, paint, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, relief, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return { paint, relief, target };
  }

  open(film, artwork, tile, width) {
    const gl = this.gl;
    gl.getExtension('EXT_color_buffer_float');
    this.film = film;
    this.width = this.element.width = width; this.height = this.element.height = width * 9 / 16;
    if (this.now) for (const l of [this.now, this.spare]) if (l) { gl.deleteTexture(l.paint); gl.deleteTexture(l.relief); gl.deleteFramebuffer(l.target); }
    if (this.art) gl.deleteTexture(this.art);
    this.tile ??= this.texture(512, 512, gl.RGBA8, gl.REPEAT, gl.LINEAR_MIPMAP_NEAREST, tile);
    this.art = this.texture(0, 0, gl.RGBA8, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_NEAREST, artwork);
    this.now = this.layer(); this.spare = null; this.kept = null;
    this.vertices ??= gl.createVertexArray();
    gl.bindVertexArray(this.vertices);
    this.buffer ??= gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, film.values, gl.STATIC_DRAW);
    for (let i = 0; i < 7; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
    this.wipe();
  }

  wipe() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.now.target);
    gl.clearBufferfv(gl.COLOR, 0, PRIMED); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]);
    this.reached = { stroke: 0, part: 0 };
  }

  copy(from, to) {
    const gl = this.gl, { width, height } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.target); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.target);
    for (const i of [0, 1]) {
      gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
      gl.drawBuffers(i ? [gl.NONE, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0, gl.NONE]);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  }

  /** Remembers this moment, so looking back at it later is instant. */
  keep() {
    this.spare ??= this.layer();
    this.copy(this.now, this.spare);
    this.kept = { ...this.reached };
  }

  /** Moves toward a moment. Returns false while there are strokes left to catch up on. */
  advance(progress, seconds, screens = 6) {
    const goal = keeping(position(this.film, progress, seconds), this.reached);
    if (before(goal, this.reached)) {
      if (this.kept && !before(goal, this.kept)) { this.copy(this.spare, this.now); this.reached = { ...this.kept }; }
      else this.wipe();
    }
    const work = draws(this.film, this.reached, goal, screens);
    if (work.draws.length) this.stroke(work.draws);
    this.reached = work.reached;
    return !before(this.reached, goal);
  }

  stroke(list) {
    const gl = this.gl, p = this.brush;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.now.target);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(p.program);
    gl.bindVertexArray(this.vertices); gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tile);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.art);
    gl.uniform1i(p.tile, 0); gl.uniform1i(p.art, 1);
    gl.uniform4fv(p.frame, this.film.frame); gl.uniform1f(p.scale, this.width / 3840);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const d of list) {
      for (let i = 0; i < 7; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, FLOATS * 4, (d.first * FLOATS + i * 4) * 4);
      gl.uniform2f(p.range, d.from, d.to);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 50, d.count);
    }
    gl.disable(gl.BLEND);
  }

  show(progress, settle = settling(this.film, progress)) {
    const gl = this.gl, p = this.screen;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(p.program);
    [[this.now.paint, 'paint'], [this.now.relief, 'relief'], [this.tile, 'tile'], [this.art, 'art']].forEach(([texture, name], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(p[name], i);
    });
    gl.uniform4fv(p.frame, this.film.frame); gl.uniform2f(p.size, this.width, this.height);
    gl.uniform1f(p.settle, settle);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
