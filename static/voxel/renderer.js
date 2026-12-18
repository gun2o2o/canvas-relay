// All world units are 3D. One instanced cube draw per batch, including the shadow pass.
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 corner;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 center;
layout(location=3) in vec3 size;
layout(location=4) in vec2 rot;
layout(location=5) in vec4 tint;
uniform vec4 camera;
uniform vec4 frame;
uniform bool depthPass;
out vec3 face;
out vec4 paint;
out vec3 uvDepth;
out float foot;
out vec3 local;

vec3 turn(vec3 v){
 return vec3(v.x*rot.x+v.z*rot.y,v.y,v.z*rot.x-v.x*rot.y);
}
vec3 project(vec3 p,vec4 angle,vec2 scale){
 float horizontal=angle.y*p.x-angle.x*p.z;
 float toward=angle.x*p.x+angle.y*p.z;
 return vec3(horizontal*scale.x,(angle.w*p.y-angle.z*toward)*scale.y,-(angle.z*p.y+angle.w*toward)/45.);
}
void main(){
 vec3 pos=turn(corner*size)+center;

 vec3 shadow=project(pos,vec4(-.8,.6,.83205,.5547),vec2(1./16.5));
 uvDepth=shadow*.5+.5;
 gl_Position=vec4(depthPass?shadow:project(pos,camera,frame.xy),1.);
 if(!depthPass)gl_Position.xy-=frame.zw*frame.xy;
 face=turn(normal);
 paint=tint;
 local=corner;
 foot=(corner.y+.5)*min(1.,size.y);
}`;
const fragment = `#version 300 es
precision highp float;
in vec3 face;
in vec4 paint;
in vec3 uvDepth;
in float foot;
in vec3 local;

uniform highp sampler2D shadowMap;
uniform vec3 ambient;
uniform vec3 keylight;
uniform float rimStrength;
out vec4 color;
void main(){
 vec3 n=normalize(face);
 float l=dot(n,vec3(-.44376,.83205,.33282));
 float visibility=0.;
 if(l>0.){
   float bias=.00038+.00055*(1.-l);
   for(int i=-1;i<=1;++i)for(int j=-1;j<=1;++j){
     float z=texture(shadowMap,uvDepth.xy+vec2(i,j)/1536.).r;
     visibility+=step(uvDepth.z-bias,z)/9.;
   }
 }
 vec3 hemi=ambient*(.90+.19*n.y-.07*n.x+.05*n.z+foot*.06);
 vec3 lit=paint.rgb*(hemi+keylight*max(l,0.)*visibility);
 // A narrow rim makes individual cubes legible even on similar colors.
 vec3 margins=.5-abs(local);
 float edge=min(min(max(margins.x,margins.y),max(margins.y,margins.z)),max(margins.z,margins.x));
 float rim=1.-smoothstep(.0,.095,edge);
 color=vec4(mix(lit,paint.rgb,paint.a*min(1.,ambient.x*1.48))*(1.-rimStrength*rim),1.);
}`;
const depthFragment = `#version 300 es
precision highp float;
void main(){}`;

function program(gl, frag) {
  const result = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, frag],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(result, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(result);
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(result));
  return result;
}
function cube() {
  const vertices = [];
  for (let axis = 0; axis < 3; axis++)
    for (const side of [-1, 1]) {
      const normal = [0, 0, 0];
      normal[axis] = side;
      for (const [u, v] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const corner = [...normal];
        corner[(axis + 1) % 3] = u * side;
        corner[(axis + 2) % 3] = v;
        vertices.push(...corner.map((c) => c / 2), ...normal);
      }
    }
  return new Float32Array(vertices);
}
export function renderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  if (!gl) throw Error('WebGL2');
  const lit = program(gl, fragment),
    depth = program(gl, depthFragment);
  const loc = (p, name) => gl.getUniformLocation(p, name);
  const uniforms = Object.fromEntries(
    ['camera', 'frame', 'ambient', 'keylight', 'rimStrength'].map((k) => [k, loc(lit, k)])
  );
  gl.useProgram(depth);
  gl.uniform1i(loc(depth, 'depthPass'), 1);
  const mesh = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
  gl.bufferData(gl.ARRAY_BUFFER, cube(), gl.STATIC_DRAW);

  function batch() {
    const vao = gl.createVertexArray(),
      buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    function attrib(id, length, stride, start, divisor) {
      gl.vertexAttribPointer(id, length, gl.FLOAT, false, stride * 4, start * 4);
      gl.enableVertexAttribArray(id);
      gl.vertexAttribDivisor(id, divisor);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
    attrib(0, 3, 6, 0, 0);
    attrib(1, 3, 6, 3, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    attrib(2, 3, 12, 0, 1);
    attrib(3, 3, 12, 3, 1);
    attrib(4, 2, 12, 6, 1);
    attrib(5, 4, 12, 8, 1);
    let count = 0;
    return {
      set(data) {
        count = data.length / 12;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      },
      render() {
        if (count) {
          gl.bindVertexArray(vao);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, count);
        }
      },
      dispose() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(buf);
      },
    };
  }
  const island = batch(),
    actors = batch(),
    effects = batch();
  const target = gl.createFramebuffer(),
    texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 1536, 1536);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('WebGL2');
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 0);

  // Frame each new work using its own geometry, independent of aspect ratio.
  // Reuse the resting pose while objects move so the camera never wobbles.
  let geometry = [],
    solid = false,
    lastYaw,
    lastPitch,
    box;
  function bounds(yaw, pitch) {
    if ((solid || lastYaw === yaw) && lastPitch === pitch) return box;
    const a = Math.sin(yaw),
      b = Math.cos(yaw),
      c = Math.sin(pitch),
      d = Math.cos(pitch);
    let left = Infinity,
      right = -Infinity,
      top = -Infinity,
      bottom = Infinity;
    for (const data of geometry)
      for (let i = 0; i < data.length; i += 12) {
        if (solid) {
          // Fit the whole turntable once. Rotation must not move the pivot or
          // zoom the camera each time a corner comes to the front.
          const radius = Math.hypot(
            Math.abs(data[i]) + data[i + 3] / 2,
            Math.abs(data[i + 2]) + data[i + 5] / 2
          );
          right = Math.max(right, radius);
          left = -right;
          top = Math.max(top, d * (data[i + 1] + data[i + 4] / 2) + c * radius);
          bottom = Math.min(bottom, d * (data[i + 1] - data[i + 4] / 2) - c * radius);
          continue;
        }
        const x = b * data[i] - a * data[i + 2],
          y = d * data[i + 1] - c * (a * data[i] + b * data[i + 2]);
        const dx = (Math.abs(b) * data[i + 3] + Math.abs(a) * data[i + 5]) / 2;
        const dy =
          (d * data[i + 4] + c * (Math.abs(a) * data[i + 3] + Math.abs(b) * data[i + 5])) / 2;
        left = Math.min(left, x - dx);
        right = Math.max(right, x + dx);
        bottom = Math.min(bottom, y - dy);
        top = Math.max(top, y + dy);
      }
    lastYaw = yaw;
    lastPitch = pitch;
    box = {
      width: right - left,
      height: top - bottom,
      x: (left + right) / 2,
      y: (top + bottom) / 2,
    };
    return box;
  }
  function set(scene) {
    solid = !!scene.solid;
    gl.useProgram(lit);
    gl.uniform1f(uniforms.rimStrength, solid ? 0.019 : 0.095);
    island.set(scene.fixed);
    geometry = [scene.fixed, scene.rest];
    lastYaw = lastPitch = undefined;
  }
  function draw({ yaw, pitch, zoom, weather }, moving, particles) {
    const width = canvas.width,
      height = canvas.height;
    const fit = bounds(yaw, pitch);
    const scale =
      zoom * Math.min(width / (fit.width * 1.12), height / (fit.height * (solid ? 1.115 : 1.21)));
    actors.set(moving);
    effects.set(particles);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, 1536, 1536);
    gl.useProgram(depth);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    island.render();
    actors.render();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(lit);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(uniforms.camera, Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch));
    gl.uniform4f(uniforms.frame, (scale * 2) / width, (scale * 2) / height, fit.x, fit.y);
    const night = weather === 'night',
      rain = weather === 'rain';
    gl.uniform3fv(
      uniforms.ambient,
      night ? [0.33, 0.42, 0.6] : rain ? [0.52, 0.61, 0.73] : [0.67, 0.71, 0.81]
    );
    gl.uniform3fv(
      uniforms.keylight,
      night ? [0.3, 0.31, 0.43] : rain ? [0.34, 0.36, 0.39] : [0.6, 0.5, 0.35]
    );
    island.render();
    actors.render();
    effects.render();
  }
  function dispose() {
    island.dispose();
    actors.dispose();
    effects.dispose();
    gl.deleteBuffer(mesh);
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(target);
    gl.deleteProgram(depth);
    gl.deleteProgram(lit);
  }
  return { set, draw, dispose };
}
