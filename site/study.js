'use strict';

const canvas = document.querySelector('#water');
const status = document.querySelector('#status');
const options = new URLSearchParams(location.search);
const heroOnly = options.get('view') === 'hero';
const diagnostics = options.has('diagnostics');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

const vertexSource = /* glsl */ '#version 300 es\n' + String.raw`
precision highp float;
precision highp int;

layout(location=0) in vec3 node;
layout(std140) uniform Animal {
  vec4 shutter;
  vec4 lens;
  vec4 placement;
  vec4 axis;
  vec4 right;
  vec4 forward;
  vec4 current;
  vec4 wake;
};
#define uTime shutter.x
#define uSeed shutter.y
#define uPeriod shutter.z
#define uPhase shutter.w
#define uRadius lens.x
#define uAspect lens.y
#define uZoom lens.z
#define uPixel lens.w
#define uOrigin placement.xyz
#define uAxis axis.xyz
#define uRight right.xyz
#define uForward forward.xyz
#define uCurrent current.xyz
#define uWake wake.xyz

out vec3 vPosition;
out vec3 vNormal;
out vec3 vSurface;
out vec3 vState;
out float vCoverage;

const float TAU = 6.283185307;
const float HALF_PI = 1.570796327;

float hash(float x) {
  return fract(sin(x * 67.13 + uSeed * 37.71) * 4378.5453);
}

float pulse(float time, float angle) {
  float offset = 0.10 * sin(angle + uSeed) + 0.038 * sin(angle * 3.0 - uSeed);
  float phase = fract((time + uPhase + offset) / uPeriod);
  float engage = smoothstep(0.15, 0.37, phase);
  float release = smoothstep(0.40, 0.72, phase);
  return engage * (1.0 - release);
}

float releaseAmount(float time, float angle) {
  float delay = 0.075 * sin(angle + uSeed);
  float phase = fract((time + uPhase + delay) / uPeriod);
  return smoothstep(0.42, 0.60, phase) * (1.0 - smoothstep(0.73, 0.94, phase));
}

vec3 world(vec3 local) {
  return uOrigin + uRadius * (uRight * local.x + uAxis * local.y + uForward * local.z);
}

vec3 rotated(vec3 local) {
  return uRight * local.x + uAxis * local.y + uForward * local.z;
}

vec3 project(vec3 p) {
  float magnification = 4.5 / (4.5 - p.z);
  return vec3(p.xy * (2.0 * magnification * uZoom) / vec2(uAspect, 1.0), -p.z * 0.4);
}

// Broad lobes run through the cuff and fringe roots in material coordinates.
float marginalDensity(float a) {
  float patches = sin(a * 9.0 + uSeed * 0.82) * 0.29 + sin(a * 17.0 - uSeed * 1.25) * 0.21
    + sin(a * 30.0 + uSeed * 2.37) * 0.15 + sin(a * 4.0 + 1.4) * 0.12;
  return smoothstep(-0.39, 0.48, patches);
}

vec3 bell(float r, float a, float t, bool inner, out vec3 normal) {
  float p = pulse(t, a);
  float sinR = sin(r * HALF_PI);
  float cosR = max(0.0, cos(r * HALF_PI));
  float scallop = 0.014 * sin(a * 19.0 + uSeed) + 0.009 * sin(a * 27.0 - 0.8);
  float asymmetry = 0.031 * sin(a * 2.0 + t * 0.69 + uSeed) + 0.025 * sin(a * 3.0 - t * 0.52);
  float skirt = r * r * r;
  float shape = -0.27 * p + asymmetry + scallop;
  float radius = sinR * (1.0 + shape * skirt);
  float crown = 0.335 + p * 0.300;
  float lip = 0.034 - 0.092 * p + 0.031 * sin(a * 4.0 + t * 1.4) + scallop;
  float exponent = 1.15 - 0.19 * p;
  float y = crown * pow(cosR, exponent) + skirt * lip;
  float dr = HALF_PI * cosR * (1.0 + shape * skirt) + 3.0 * r * r * sinR * shape;
  float dy = -HALF_PI * crown * exponent * sinR * pow(max(0.016, cosR), exponent - 1.0) + 3.0 * r * r * lip;
  if (inner) {
    // The subumbrella curves into the crown and joins the exumbrella at the margin.
    float pocket = 0.035 * (0.60 + 0.40 * cos(a * 4.0 + uSeed));
    float thickness = 0.105 + 0.030 * p;
    float radial = pow(r, 2.2);
    y -= thickness * pow(1.0 - radial, 1.25) + pocket * sin(r * 3.14159);
    dy += thickness * 2.75 * pow(r, 1.2) * pow(1.0 - radial, 0.25) - pocket * 3.14159 * cos(r * 3.14159);
  }
  float ca = cos(a);
  float sa = sin(a);
  normal = normalize(vec3(-dy * ca, dr, -dy * sa));
  return vec3(radius * ca, y, radius * sa);
}

vec3 bellAnchor(float r, float a, float t) {
  vec3 unused;
  return bell(r, a, t, true, unused);
}

vec3 bellMargin(float a, float b, out vec3 normal, out float density) {
  vec3 anchor = bellAnchor(1.0, a, uTime);
  density = marginalDensity(a);
  float p = pulse(uTime, a);
  vec3 radial = vec3(cos(a), 0.0, sin(a));
  float ca = cos(b);
  float sa = sin(b);
  float bulk = 0.42 + 0.78 * density;
  float breadth = (0.029 + 0.015 * p) * bulk;
  float depth = (0.037 + 0.012 * p) * bulk;
  normal = normalize(radial * ca + vec3(0.0, sa, 0.0));
  return anchor + radial * (breadth * ca - 0.012) + vec3(0.0, depth * sa + 0.008, 0.0);
}

vec3 oralRoot(float t) {
  float p = pulse(t, 0.7);
  return vec3(0.023 * sin(t * 1.3 + uSeed), 0.190 + 0.137 * p, 0.028 * sin(t * 0.8 + uSeed));
}

vec3 rootForArm(float a, float time) {
  return oralRoot(time) + vec3(0.105 * cos(a), -0.14, 0.105 * sin(a));
}

vec3 fringe(float a, float s, float id, out vec3 direction) {
  vec3 n = vec3(cos(a), 0.0, sin(a));
  vec3 tangent = vec3(-sin(a), 0.0, cos(a));
  float density = marginalDensity(a);
  vec3 anchor = bellAnchor(0.997, a, uTime) + n * 0.013 - vec3(0.0, 0.011, 0.0);
  vec3 trail = bellAnchor(1.0, a, uTime - 0.30 * s) - anchor;
  float size = mix(0.077, 0.232, pow(hash(id + 5.0), 1.2)) * (0.57 + 0.91 * density);
  float hook = mix(2.8, 5.1, hash(id + 16.1));
  float p = pulse(uTime - 0.27 * s, a);
  float wave = sin(s * 5.3 + a * 9.0 - uTime * 2.2);
  float sweep = 0.37 * (hash(id + 19.0) - 0.5);
  vec3 curl = n * (0.49 * s + 0.32 * sin(s * hook)) * mix(0.70, 1.12, p)
    + tangent * (0.18 * wave + sweep) * s
    + vec3(0.0, -0.79 * s + 0.25 * sin(s * (hook + 0.45)) + s * s * p * 0.32, 0.0);
  direction = size * (n * (0.49 + 0.32 * hook * cos(s * hook)) * mix(0.70, 1.12, p)
    + tangent * (0.18 * wave + sweep + 0.954 * s * cos(s * 5.3 + a * 9.0 - uTime * 2.2))
    + vec3(0.0, -0.79 + 0.25 * (hook + 0.45) * cos(s * (hook + 0.45)) + s * p * 0.64, 0.0))
    + trail * 0.42 + uCurrent * s * 0.08;
  return anchor + size * curl + trail * s * 0.42 + uCurrent * s * s * 0.04;
}

vec3 filament(float a, float s, float id, out vec3 direction) {
  float edge = mix(0.68, 0.98, hash(id + 19.1));
  vec3 anchor = bellAnchor(edge, a, uTime);
  vec3 lag = bellAnchor(edge, a, uTime - 0.93 * s) - anchor;
  vec3 n = vec3(cos(a), 0.0, sin(a));
  vec3 tangent = vec3(-sin(a), 0.0, cos(a));
  float length = mix(1.82, 4.34, pow(hash(id + 2.0), 0.80));
  length += abs(uAxis.x) * pow(hash(id + 32.3), 4.0) * 1.45;
  float advect = uTime * mix(0.47, 0.95, hash(id + 12.0)) + a;
  float ripple = sin(s * 8.1 - advect * 2.0) * 0.15
    + sin(s * 14.0 - advect * 2.7 + id) * 0.063
    + sin(s * 28.0 - advect * 3.4) * 0.020;
  float spread = (0.09 + hash(id + 31.0) * 0.48) * sin(s * 2.62);
  vec3 drift = vec3(0.0, -length * s * (0.62 + 0.20 * sin(s * 2.7)), 0.0);
  direction = vec3(0.0, -length * (0.62 + 0.20 * sin(s * 2.7) + 0.54 * s * cos(s * 2.7)), 0.0)
    + n * 2.62 * (0.09 + hash(id + 31.0) * 0.48) * cos(s * 2.62)
    + tangent * (1.215 * cos(s * 8.1 - advect * 2.0) + 0.88 * cos(s * 14.0 - advect * 2.7 + id)) * sin(s * HALF_PI)
    + uCurrent * (length * 1.11 * pow(s, 0.82)) + lag * 0.57 + uWake * (length * 1.48 * s);
  return anchor + drift + n * spread + tangent * ripple * sin(s * HALF_PI)
    + uCurrent * (length * 0.61 * pow(s, 1.82)) + lag * (s * 0.57) + uWake * (length * 0.74 * s * s);
}

vec3 ribbon(float a, float s, float w, float id, out vec3 normal) {
  vec3 root = rootForArm(a, uTime);
  vec3 radial = vec3(cos(a), 0.0, sin(a));
  vec3 tangent = vec3(-sin(a), 0.0, cos(a));
  float seed = hash(id + 9.8);
  float profile = hash(id * 9.17 + 23.5);
  float length = mix(1.36, 2.71, smoothstep(0.07, 0.94, seed));
  length *= 0.93 + 0.16 * profile;
  float lag = mix(0.59, 1.42, seed);
  float wakeTime = uTime - lag * s;
  float contraction = pulse(wakeTime - 0.14, a);
  float entry = smoothstep(0.014, 0.13 + 0.14 * profile, s);
  float tip = 0.49 + 0.22 * profile + w * (seed - 0.46) * 0.19;
  float end = 1.0 - smoothstep(tip, 1.0, s);
  float envelope = entry * end;
  float swell = sin(s * (5.9 + 3.7 * profile) - wakeTime * (0.95 + 0.49 * seed) + a + seed * 2.0);
  float compression = mix(1.0, 0.79, smoothstep(0.45, 0.96, abs(uAxis.x)));
  float breadth = mix(0.25, 0.46, profile) * (0.34 + 0.66 * entry) * end * compression
    * (0.90 + 0.18 * swell + 0.17 * contraction);
  float side = sign(w);
  float edge = pow(abs(w), 3.0);
  float scallop = sin(s * (20.0 + 8.0 * profile) + side * (a + seed * 5.0) + seed * 7.0);
  float ripples = sin(s * (43.0 + 13.0 * seed) - side * profile * 8.0 + a);
  breadth *= 1.0 + edge * envelope * (0.17 * scallop + 0.064 * ripples);
  float bend = 0.165 * sin(s * 5.8 - wakeTime * 0.72 + a) + 0.055 * sin(s * 12.2 - wakeTime * 1.0 + a * 2.0);
  float opening = (0.31 + 0.13 * seed) * sin(s * HALF_PI) + 0.09 * sin(s * 4.0);
  vec3 rootLag = (rootForArm(a, wakeTime) - root) * (1.14 * s);
  vec3 drift = uCurrent * (length * 0.24 * pow(s, 1.7)) + uWake * (length * lag * 0.73 * s * s);
  vec3 down = -vec3(uRight.y, uAxis.y, uForward.y);
  float settling = 0.74 * smoothstep(0.22, 0.71, uAxis.y) * smoothstep(-0.10, 0.47, uAxis.x);
  vec3 stem = mix(vec3(0.0, -1.0, 0.0), down, settling * smoothstep(0.06, 0.84, s));
  vec3 center = root + compression * radial * opening + tangent * bend * entry + rootLag
    + stem * (length * s) + drift * (1.0 - 0.48 * settling);

  // The cross-section twists and rolls into a cup. The wide central span stays connected.
  float twist = (0.47 + 0.31 * profile) * sin(s * 4.2 - wakeTime * 0.58 + a)
    + 0.37 * sin(s * (7.0 + 3.0 * seed) + seed * 5.0 + wakeTime * 0.41);
  vec3 wide = cos(twist) * tangent + sin(twist) * radial;
  vec3 cupNormal = cos(twist) * radial - sin(twist) * tangent;
  float cup = (0.076 + 0.036 * profile + 0.076 * swell + 0.068 * contraction) * envelope;
  float crease = (3.5 * w + 8.3 * s) + 0.73 * sin(s * 11.0 - wakeTime + a);
  float fold = (0.049 * sin(crease) + 0.015 * sin(s * 20.5 - 5.2 * w + a - 0.9 * wakeTime)) * envelope;
  float rolledEdge = edge * envelope * (0.057 * sin(s * 17.0 + side * a - wakeTime)
    + 0.016 * sin(s * 35.0 - side * seed * 4.0));
  float cupping = cup * w * w + fold + rolledEdge;
  vec3 across = wide * breadth + cupNormal * (2.0 * cup * w + 0.203 * cos(crease) * envelope);
  vec3 along = vec3(0.0, -length, 0.0) + uCurrent * (length * 0.40 * pow(s, 0.7))
    + uWake * (length * lag * 1.46 * s) + cupNormal * (0.45 * cos(crease) * envelope);
  normal = normalize(cross(along, across) + radial * 0.00001);
  return center + wide * (w * breadth) + cupNormal * cupping
    + vec3(0.0, (0.068 * sin(s * 15.0 + side * seed * 5.0) + 0.028 * ripples) * edge * envelope, 0.0);
}

vec3 armBranch(float a, float s, float w, float id, float branch, out vec3 normal) {
  float key = id * 11.3 + branch * 7.0;
  float seed = hash(key + 14.2);
  float side = hash(key + 13.0) < 0.5 ? -1.0 : 1.0;
  float join = branch == 1.0 ? mix(0.19, 0.39, seed) : mix(0.42, 0.66, seed);
  vec3 root = ribbon(a, join, side * 0.91, id, normal);
  // Root and parent share the same moving surface, including its folded edge.
  if (hash(key + 8.3) < 0.30) return root;

  vec3 down = -vec3(uRight.y, uAxis.y, uForward.y);
  vec3 outward = side * vec3(-sin(a), 0.0, cos(a));
  vec3 stream = mix(vec3(0.0, -1.0, 0.0), down, 0.46 * smoothstep(0.26, 0.78, uAxis.y));
  float length = mix(0.20, 0.74, seed) * (branch == 1.0 ? 1.0 : 0.79);
  float wave = sin(s * (4.0 + 3.0 * seed) - (uTime - 0.71 * s) * 0.92 + a);
  float body = (0.22 + 0.78 * smoothstep(0.0, 0.26, s)) * (1.0 - smoothstep(0.49, 1.0, s));
  float width = mix(0.023, 0.072, seed) * body;
  vec3 across = normalize(outward + 0.48 * wave * normal);
  vec3 offset = stream * (s * length) + outward * (length * s * (0.26 + 0.16 * wave))
    + (uCurrent * 0.12 + uWake * 0.40) * s * s;
  vec3 surfaceNormal = normalize(cross(stream + outward * 0.22, across));
  vec3 cup = normal * (0.055 * wave * w * w * body);
  normal = surfaceNormal;
  return root + offset + across * (w * width) + cup;
}

vec3 oral(float s, float a) {
  vec3 root = oralRoot(uTime);
  float lag = pulse(uTime - s * 0.37, a);
  float radius = (0.105 + 0.094 * sin(s * 2.4) + 0.092 * pow(s, 5.0))
    * (1.0 + 0.27 * cos(a * 4.0 + s * 2.1) + 0.058 * sin(a * 9.0 - s * 7.0));
  return root + vec3(radius * cos(a), -s * (0.64 + 0.11 * lag), radius * sin(a))
    + (uCurrent * 0.11 + uWake * 0.28) * s * s;
}

void main() {
  float s = node.x;
  float a = node.y;
  float w = node.z;
  vec3 p;
  vec3 n = vec3(0.0);
  vSurface = node;
  vState = vec3(0.0);
  vCoverage = 1.0;
  if (uPart <= 1) {
    bool inner = uPart == 1;
    p = bell(s, a, uTime, inner, n);
    vState.x = releaseAmount(uTime, a);
  } else if (uPart == 6) {
    p = bellMargin(a, s * TAU, n, vState.x);
    vState.y = releaseAmount(uTime, a);
  } else if (uPart == 2 || uPart == 3) {
    bool shortHair = uPart == 2;
    float id = w < 0.0 ? -w - 1.0 : w - 1.0;
    float side = sign(w);
    vec3 direction;
    if (shortHair) p = fringe(a, s, id, direction);
    else p = filament(a, s, id, direction);
    vec2 tangent = normalize(rotated(direction).xy + vec2(0.0000001));
    float density = shortHair ? marginalDensity(a) : 0.0;
    float hairType = hash(id + 29.0);
    float thickness = shortHair ? mix(0.0046, 0.0095, hairType) * (0.73 + 0.43 * density)
      : mix(0.0044, 0.0065, hash(id + 20.0));
    thickness *= mix(1.0, 0.32, pow(s, 1.2));
    vec3 position = world(p);
    float naturalWidth = uRadius * thickness;
    float rasterWidth = max(naturalWidth, 1.22 * uPixel);
    position.xy += vec2(-tangent.y, tangent.x) * side * rasterWidth;
    vCoverage = naturalWidth / rasterWidth;
    vPosition = position;
    vNormal = uAxis;
    float reflectance = hash(id + 14.0);
    if (shortHair) reflectance += 0.32 * releaseAmount(uTime, a) * density;
    vState = vec3(side, reflectance, density);
    gl_Position = vec4(project(position), 1.0);
    return;
  } else if (uPart == 4) {
    float id = floor(a / TAU) + 1.0;
    float angle = fract(a / TAU) * TAU + 0.25 * sin(uSeed + id * 4.1);
    if (s < 0.0) {
      // Negative axial coordinates encode the two possible edge attachments.
      float branch = floor(-s);
      s = (-s - branch) * 2.0;
      p = armBranch(angle, s, w, id, branch, n);
      vState.y = 1.0;
    } else {
      p = ribbon(angle, s, w, id, n);
    }
    vSurface.x = s;
    vState.x = hash(id + 2.6);
    vState.z = hash(id * 14.1 + 6.1);
  } else {
    p = oral(s, a);
  }
  vPosition = world(p);
  vNormal = rotated(n);
  gl_Position = vec4(project(vPosition), 1.0);
}
`;

const fragmentSource = /* glsl */ '#version 300 es\n' + String.raw`
precision highp float;
precision highp int;

in vec3 vPosition;
in vec3 vNormal;
in vec3 vSurface;
in vec3 vState;
in float vCoverage;
uniform int uPass;
uniform sampler2D uTexture;
layout(std140) uniform Animal {
  vec4 shutter;
  vec4 lens;
  vec4 placement;
  vec4 axis;
  vec4 right;
  vec4 forward;
  vec4 current;
  vec4 wake;
};
#define uTone placement.w
#define uSeed shutter.y
#define uAxis axis.xyz
out vec4 fragment;

const float TAU = 6.283185307;
const vec3 KEY = vec3(-0.423, 0.668, 0.611);
const vec3 BONE = vec3(0.96, 0.908, 0.787);
const vec3 SHADOW = vec3(0.366, 0.331, 0.271);

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return texture(uTexture, (i + u + 0.5) / 128.0).r;
}

float ridgeArea(float phase, float radius) {
  float shifted = phase + 0.5;
  return floor(shifted) * (2.0 * radius) + clamp(fract(shifted) - (0.5 - radius), 0.0, 2.0 * radius);
}

float ridge(float x, float radius) {
  // Integrate the repeating line over the pixel, including when several lines share it.
  float footprint = max(fwidth(x), 0.03);
  return (ridgeArea(x + 0.5 * footprint, radius) - ridgeArea(x - 0.5 * footprint, radius)) / footprint;
}

void main() {
  float s = vSurface.x;
  float a = vSurface.y;
  float w = vSurface.z;
  float alpha = 0.0;
  vec3 pigment = BONE;
  if (uPart <= 1) {
    vec3 n = normalize(vNormal);
    float grazing = pow(1.0 - abs(n.z), 1.61);
    float light = smoothstep(-0.23, 0.75, dot(n, KEY));
    vec2 point = vec2(cos(a), sin(a)) * s;
    float broad = noise(point * 6.0 + vec2(uSeed, uSeed * 0.73));
    float small = noise(point * 18.0 - vec2(uSeed * 1.4, uSeed));
    float gel = smoothstep(0.20, 0.77, 0.73 * broad + 0.27 * small);
    float band = smoothstep(0.77, 0.99, s);
    float lobe = 0.5 + 0.5 * sin(a * 4.0 + uSeed * 0.8 + 2.7 * s + broad * 1.1);
    float deposits = smoothstep(0.47, 0.82, gel * 0.57 + lobe * 0.31 + small * 0.12);
    float bellTop = smoothstep(-0.91, -0.19, uAxis.z);
    float crown = 1.0 - smoothstep(0.045, 0.78, s);
    float angle = a / TAU;
    float channels = angle * 92.0 + 0.56 * sin(a * 7.0 + s * 4.0 + uSeed)
      + 0.30 * sin(a * 15.0 - s * 8.0) + 0.24 * sin(a * 25.0 + s * s * 12.0);
    float channelMask = (0.24 + 0.76 * smoothstep(0.36, 0.75, gel * 0.63 + lobe * 0.37));
    channelMask *= smoothstep(0.21, 0.58, s) * (1.0 - 0.48 * smoothstep(0.94, 1.0, s));
    float rib = ridge(channels, 0.049 + small * 0.021) * channelMask;
    float branches = ridge(angle * 147.0 + 0.37 * sin(a * 13.0 + s * 20.0), 0.032)
      * smoothstep(0.68, 0.96, s) * deposits;
    float veil = smoothstep(0.35, 0.73, (1.0 - s) * 0.43 + gel * 0.26 + lobe * 0.33);
    float releaseCap = vState.x * smoothstep(0.28, 0.72, veil * 0.69 + crown * 0.31)
      * (0.61 + 0.39 * bellTop) * (0.48 + 0.52 * smoothstep(0.05, 0.31, s));
    if (uPart == 0) {
      float density = 0.076 + crown * (0.136 + 0.15 * gel)
        + bellTop * (0.28 * light * (0.63 + 0.37 * gel) + 0.26 * veil);
      float margin = band * (0.056 + deposits * 0.145);
      alpha = density + margin + grazing * (0.09 + 0.10 * bellTop)
        + 0.023 * rib + 0.042 * deposits + 0.26 * releaseCap;
      if (uPass == 0) alpha *= 0.64 + light * 0.11;
      pigment = mix(SHADOW, BONE, clamp(0.40 + light * 0.32 + grazing * 0.10
        + gel * 0.14 + crown * 0.16 + releaseCap * 0.17, 0.0, 1.0));
    } else {
      float collar = (1.0 - smoothstep(0.10, 0.49, s)) * (0.34 + gel * 0.25);
      float skirt = smoothstep(0.48, 0.88, s) * (1.0 - 0.46 * band);
      float membrane = 0.055 + 0.083 * gel + skirt * deposits * 0.16 + grazing * 0.061
        + bellTop * (0.097 * crown + 0.26 * veil);
      float rim = band * (0.058 + deposits * 0.19);
      alpha = membrane + collar + rim + rib * 0.36 + branches * 0.17 + releaseCap * 0.15;
      if (uPass == 1) alpha *= 0.36;
      pigment = mix(SHADOW, BONE, clamp(0.46 + collar * 0.56 + deposits * 0.23 + gel * 0.11
        + rib * 0.36 + light * 0.17 + band * 0.08 + bellTop * veil * 0.25, 0.0, 1.0));
    }
  } else if (uPart == 6) {
    vec3 n = normalize(vNormal);
    float facing = abs(n.z);
    float light = smoothstep(-0.38, 0.81, abs(dot(n, KEY)));
    float islands = vState.x * (0.74 + 0.26 * noise(vec2(a * 12.4, s * 4.0 + uSeed)));
    float bulk = islands * islands;
    float edge = pow(1.0 - facing, 1.8);
    float releaseRim = vState.y * bulk;
    alpha = (0.059 + 0.34 * bulk + light * 0.060 + edge * 0.067 + releaseRim * 0.09)
      * (uPass == 0 ? 0.51 : 1.0);
    pigment = mix(SHADOW, BONE, 0.37 + light * 0.23 + bulk * 0.29 + edge * 0.06);
  } else if (uPart == 2 || uPart == 3) {
    float core = 1.0 - smoothstep(0.05, 1.0, abs(vState.x));
    float taper = 1.0 - smoothstep(0.56, 1.0, s);
    float dapple = 0.91 + 0.09 * sin(s * 32.0 + a * 19.0);
    float light = 0.70 + 0.29 * vState.y;
    if (uPart == 2) {
      alpha = core * taper * vCoverage * (0.37 + 0.27 * vState.y + 0.44 * vState.z) * dapple;
      pigment = mix(SHADOW, BONE, light * (0.85 + 0.15 * vState.z));
    } else {
      alpha = core * taper * vCoverage * (0.15 + 0.37 * vState.y) * dapple;
      pigment = mix(SHADOW, BONE, 0.47 + 0.35 * light);
    }
  } else {
    vec3 du = dFdx(vPosition);
    vec3 dv = dFdy(vPosition);
    vec3 faceNormal = normalize(cross(du, dv));
    vec3 n = faceNormal;
    if (uPart == 4) {
      vec3 smoothNormal = normalize(vNormal);
      if (dot(faceNormal, smoothNormal) < 0.0) faceNormal = -faceNormal;
      n = normalize(mix(smoothNormal, faceNormal, 0.19));
    }
    float light = abs(dot(n, KEY));
    float grazing = pow(1.0 - abs(n.z), 1.68);
    if (uPart == 4) {
      float edge = smoothstep(0.60, 0.97, abs(w));
      float trim = smoothstep(0.0, clamp(fwidth(w), 0.021, 0.17), 1.0 - abs(w));
      float folds = 0.5 + 0.5 * sin(3.5 * w + 8.3 * s + 0.73 * sin(s * 11.0 + a));
      float cloudy = noise(vec2(s * (6.0 + vState.z * 6.0) + vState.x * 11.0,
        w * 3.8 + uSeed * 0.47));
      float gel = noise(vec2(s * 3.7 + vState.z * 12.5, w * 2.7 - vState.x * 6.3));
      float translucent = smoothstep(0.16, 0.81, cloudy * 0.44 + gel * 0.29 + folds * 0.27);
      float shoulders = (1.0 - smoothstep(0.08, 0.60, s)) * (0.81 + 0.31 * vState.x);
      float rolled = edge * (0.14 + 0.86 * translucent);
      float taper = 1.0 - smoothstep(0.84 + vState.z * 0.08, 1.0, s);
      // Delicate striae catch light only in the folded margins and near a branch.
      float tissue = ridge(w * (4.0 + 2.0 * vState.z) + 0.43 * sin(s * 11.5 + a)
        + 0.30 * sin(s * 19.0 - a), 0.035);
      float edgeTissue = tissue * edge * smoothstep(0.46, 0.79, translucent) * (0.64 + 0.36 * grazing);
      float branchOpacity = mix(1.0, 0.64, vState.y);
      alpha = trim * taper * branchOpacity * (0.076 + translucent * 0.159 + shoulders * 0.164
        + 0.074 * light + 0.141 * grazing + 0.114 * rolled + 0.095 * edgeTissue);
      pigment = mix(SHADOW, BONE, clamp(0.23 + 0.26 * light + 0.22 * grazing
        + 0.23 * shoulders + 0.14 * translucent + 0.13 * rolled + 0.09 * edgeTissue, 0.0, 1.0));
    } else {
      float taper = (1.0 - smoothstep(0.60, 1.0, s)) * smoothstep(0.0, 0.12, s);
      float gland = noise(vec2(s * 10.0, sin(a) * 3.6 + cos(a) * 2.7 + uSeed));
      alpha = (0.43 + light * 0.17 + grazing * 0.20 + gland * 0.11) * taper;
      pigment = mix(SHADOW, BONE, clamp(0.54 + light * 0.24 + grazing * 0.22 + gland * 0.10, 0.0, 1.0));
    }
  }
  pigment *= uTone;
  alpha = clamp(alpha, 0.0, 0.94);
  fragment = vec4(pigment * alpha, alpha);
}
`;

const TAU = 2 * Math.PI;
const ARM_AZIMUTHS = [0.07, 1.59, 3.03, 4.74];
const specimens = [
  // Each row is time, horizontal position, vertical position, heading and pitch.
  { z: -.34, radius: .128, period: 3.18, phase: .61, seed: .66, tone: .98, track: [
    [0, .273, .282, .06, -.31], [2.375, .361, .278, .07, -.24], [3.25, .391, .275, .04, -.37],
    [4, .420, .278, .03, -.28], [8.667, .537, .262, .035, -.23], [11.58, .580, .246, .02, -.32],
    [20, .511, .179, .19, -.43], [29, .246, .208, .12, -.36], [39, .273, .282, .06, -.31],
  ] },
  { z: -.14, radius: .135, period: 3.26, phase: 1.05, seed: 2.31, tone: 1.00, track: [
    [0, .164, .038, .23, -.37], [2.375, .233, .058, .21, -.34], [3.25, .259, .062, .18, -.48],
    [4, .288, .063, .14, -.40], [8.667, .381, .134, .10, -.38], [11.58, .490, .149, .054, -.34],
    [20, .470, .166, .10, -.44], [31, .112, .046, .33, -.29], [39, .164, .038, .23, -.37],
  ] },
  { z: .13, radius: .153, period: 3.04, phase: .94, seed: 5.12, tone: 1.02, track: [
    [0, -.085, .159, 1.66, -.24], [2.375, -.105, .214, 1.78, -.24],
    [3.25, -.102, .231, 1.66, -.30], [4, -.112, .256, 1.47, -.56],
    [8.667, -.034, .405, 1.49, -.59], [11.58, .015, .463, 1.50, -.52],
    [19, -.012, .353, 1.81, -.44], [30, -.145, .109, 1.63, -.38], [39, -.085, .159, 1.66, -.24],
  ] },
  { z: .21, radius: .175, period: 3.06, phase: .79, seed: 8.41, tone: 1.02, hero: true, track: [
    [0, -.059, -.169, 2.27, -.96], [2.375, -.084, -.151, 2.40, -1.28],
    [3.25, -.091, -.157, 2.26, -1.06], [4, -.098, -.121, 1.98, -.82],
    [6.45, -.089, -.067, 1.60, -.53], [8.667, -.080, -.049, 1.48, -.43],
    [10.15, -.059, -.019, 1.29, -.41], [11.58, -.038, .016, 1.06, -.45], [17, -.055, .029, 1.55, -.62],
    [27, -.128, -.098, 1.97, -.84], [39, -.059, -.169, 2.27, -.96],
  ] },
  { z: -.035, radius: .095, period: 2.88, phase: 1.38, seed: 12.73, tone: .93, track: [
    [0, .014, -.348, 1.25, -.37], [2.375, -.020, -.314, 1.60, -.57], [4, -.004, -.301, 1.34, -.48],
    [8.667, .134, -.259, 1.49, -.28], [11.58, .165, -.220, 1.54, -.31],
    [22, .127, -.195, 1.29, -.40], [34, -.011, -.326, 1.17, -.37], [39, .014, -.348, 1.25, -.37],
  ] },
  { z: -.43, radius: .081, period: 3.57, phase: 1.91, seed: 20.42, tone: .86, track: [
    [0, .316, -.396, -.94, -.63], [3.25, .374, -.465, -.70, -.53], [8.667, .427, -.564, -.83, -.52],
    [14, .387, -.572, -.76, -.49], [27, .255, -.429, -.83, -.73], [39, .316, -.396, -.94, -.63],
  ] },
  { z: -.35, radius: .067, period: 3.35, phase: 1.22, seed: 26.30, tone: .81, track: [
    [0, -.264, -.538, -1.20, -.68], [3.25, -.276, -.565, -1.16, -.58], [8.667, -.300, -.615, -1.16, -.64],
    [17, -.348, -.577, -1.14, -.76], [30, -.218, -.486, -1.42, -.52], [39, -.264, -.538, -1.20, -.68],
  ] },
];

function pathVelocity(before, point, after, coordinate, period) {
  const previousTime = before[0] < point[0] ? before[0] : before[0] - period;
  const nextTime = after[0] > point[0] ? after[0] : after[0] + period;
  const incoming = (point[coordinate] - before[coordinate]) / (point[0] - previousTime);
  const outgoing = (after[coordinate] - point[coordinate]) / (nextTime - point[0]);
  return incoming * outgoing <= 0 ? 0 : 2 * incoming * outgoing / (incoming + outgoing);
}

function prepareTrack(poses) {
  const period = poses.at(-1)[0];
  const track = poses.slice(0, -1);
  return track.map((point, index) => {
    const before = track[(index + track.length - 1) % track.length];
    const after = track[(index + 1) % track.length];
    const endTime = after[0] || period;
    return {
      point, endTime,
      spans: [1, 2, 3, 4].map((coordinate) => {
        const next = track[(index + 2) % track.length];
        const span = endTime - point[0];
        return [point[coordinate], after[coordinate],
          pathVelocity(before, point, after, coordinate, period) * span,
          pathVelocity(point, after, next, coordinate, period) * span];
      }),
    };
  });
}

function poseAt(track, time) {
  const period = track.at(-1).endTime;
  const age = (time % period + period) % period;
  const { point, endTime, spans } = track.find(({ endTime }) => age < endTime);
  const s = (age - point[0]) / (endTime - point[0]);
  const s2 = s * s;
  const s3 = s2 * s;
  return spans.map(([from, to, departure, arrival]) => from * (2 * s3 - 3 * s2 + 1)
    + to * (-2 * s3 + 3 * s2) + departure * (s3 - 2 * s2 + s) + arrival * (s3 - s2));
}

function swimmingAxis(heading, tilt) {
  const cp = Math.cos(tilt);
  return [Math.cos(heading) * cp, Math.sin(heading) * cp, Math.sin(tilt)];
}

function grid(rows, columns, point) {
  const vertices = [];
  const indices = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= columns; j++) {
      vertices.push(...point(i / rows, j / columns));
      if (i === rows || j === columns) continue;
      const a = i * (columns + 1) + j;
      const b = a + columns + 1;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  return { vertices, indices };
}

function group(count, build) {
  const vertices = [];
  const indices = [];
  for (let i = 0; i < count; i++) {
    const geometry = build(i);
    const start = vertices.length / 3;
    for (const index of geometry.indices) indices.push(start + index);
    for (const component of geometry.vertices) vertices.push(component);
  }
  return { vertices, indices };
}

function strandMesh(count, steps, scatter) {
  return group(count, (i) => {
    const angle = ((i + scatter * Math.sin(i * 4.617)) / count) * TAU;
    return grid(steps, 1, (s, side) => [s, angle, (side * 2 - 1) * (i + 1)]);
  });
}

function fringeMesh() {
  const clusterCount = 31;
  const roots = [];
  let clusterId = 0;
  for (let cluster = 0; cluster < clusterCount; cluster++) {
    const center = TAU * (cluster + 0.25 * Math.sin(cluster * 8.61)) / clusterCount;
    const count = 4 + ((cluster * 17 + 3) % 5);
    const span = 0.075 + 0.028 * Math.sin(cluster * 2.67);
    for (let index = 0; index < count; index++) {
      const f = index / (count - 1) - 0.5;
      roots.push({ angle: center + f * span + 0.010 * Math.sin(clusterId++ * 4.38) });
    }
    roots.push({ angle: center + 0.112 + 0.018 * Math.cos(cluster * 4.21) });
  }
  return group(roots.length, (i) => grid(8, 1, (s, side) => [
    s, roots[i].angle, (side * 2 - 1) * (i + 1),
  ]));
}

function shader(gl, type, source) {
  const result = gl.createShader(type);
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(result));
  return result;
}

function mesh(gl, { vertices, indices }) {
  const vertexArray = gl.createVertexArray();
  gl.bindVertexArray(vertexArray);
  const geometry = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, geometry);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const elements = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  return { vertexArray, count: indices.length };
}

function noiseTile(gl) {
  const size = 128;
  const values = new Uint8Array(size * size);
  let random = 1930288595;
  for (let i = 0; i < values.length; i++) {
    random ^= random << 13;
    random ^= random >>> 17;
    random ^= random << 5;
    values[i] = random & 255;
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, values);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}

function material(gl, part) {
  // Separate programs let the GL driver remove unrelated geometry and shading branches.
  const specialize = (source) => source.replace('#version 300 es\n', '#version 300 es\n#define uPart ' + part + '\n');
  const program = gl.createProgram();
  const vertex = shader(gl, gl.VERTEX_SHADER, specialize(vertexSource));
  const fragment = shader(gl, gl.FRAGMENT_SHADER, specialize(fragmentSource));
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, 'Animal'), 0);
  return { program, pass: gl.getUniformLocation(program, 'uPass') };
}

function armMesh() {
  const armCount = ARM_AZIMUTHS.length;
  return group(armCount * 3, (index) => {
    const arm = index % armCount;
    const branch = Math.floor(index / armCount);
    const angle = ARM_AZIMUTHS[arm] + TAU * arm;
    const columns = branch ? 5 : 10;
    const rows = branch ? 15 : 39;
    return grid(rows, columns, (s, w) => [branch ? -(branch + 0.5 * s) : s, angle, w * 2 - 1]);
  });
}

function setupRenderer(gl) {
  const bell = mesh(gl, grid(18, 104, (s, a) => [s, a * TAU, 0]));
  const geometry = [
    bell, bell,
    mesh(gl, fringeMesh()),
    mesh(gl, strandMesh(12, 29, .43)),
    mesh(gl, armMesh()),
    mesh(gl, grid(15, 37, (s, a) => [s, a * TAU, 0])),
    mesh(gl, grid(9, 104, (b, a) => [b, a * TAU, 0])),
  ];
  const materials = geometry.map((_, part) => material(gl, part));
  const animalData = new Float32Array(32);
  const animalBuffer = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, animalBuffer);
  gl.bufferData(gl.UNIFORM_BUFFER, animalData.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, animalBuffer);
  noiseTile(gl);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(23 / 255, 22 / 255, 20 / 255, 1);

  function draw(part, pass = 2) {
    const { vertexArray, count } = geometry[part];
    const { program, pass: passUniform } = materials[part];
    gl.useProgram(program);
    if (part <= 1 || part === 6) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(pass === 0 ? gl.FRONT : gl.BACK);
      gl.uniform1i(passUniform, pass);
    } else {
      gl.disable(gl.CULL_FACE);
    }
    gl.bindVertexArray(vertexArray);
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
  }

  return function render(time, aspect, animals, solo) {
    gl.clear(gl.COLOR_BUFFER_BIT);
    const viewportFit = Math.max(.80, Math.min(1, aspect / .64));
    const zoom = (solo ? 1 : 1.054 - .054 * Math.cos(time * Math.PI / 12)) * viewportFit;
    animalData.set([aspect, zoom, 1 / gl.drawingBufferHeight], 5);
    const spread = 1 + Math.max(0, Math.min(.21, (aspect - .75) * .18));
    for (const animal of animals) {
      const { seed, radius, period, phase, tone, track } = animal;
      const [pathX, pathY, turn, pitch] = poseAt(track, time);
      const [oldX, oldY, oldTurn, oldPitch] = poseAt(track, time - .94);
      const heading = turn + .035 * Math.sin(time * .49 + seed);
      const tilt = pitch + .028 * Math.sin(time * .71 + seed);
      const axis = swimmingAxis(heading, tilt);
      const pastAxis = swimmingAxis(oldTurn + .035 * Math.sin((time - .94) * .49 + seed),
        oldPitch + .028 * Math.sin((time - .94) * .71 + seed));
      const cr = Math.cos(heading);
      const sr = Math.sin(heading);
      const right = [sr, -cr, 0];
      const forward = [-cr * axis[2], -sr * axis[2], Math.cos(tilt)];
      const inertiaX = axis[0] - pastAxis[0] + (solo ? 0 : .28 * (oldX - pathX) / radius);
      const inertiaY = axis[1] - pastAxis[1] + (solo ? 0 : .28 * (oldY - pathY) / radius);
      const inertiaZ = axis[2] - pastAxis[2];
      const projectWake = (v) => inertiaX * v[0] + inertiaY * v[1] + inertiaZ * v[2];

      // The same world-space current drives all animals. Each appendage responds at its own rate.
      const currentX = -.83 + .10 * Math.sin(time * .36 + pathY * 5);
      const currentY = -.25 + .13 * Math.sin(time * .48 + pathX * 3);
      const currentZ = -.09 + .13 * Math.sin(time * .26 + seed);
      const projectCurrent = (v) => currentX * v[0] + currentY * v[1] + currentZ * v[2];
      const cycle = (time + phase) / period % 1;
      const acceleration = Math.max(0, Math.min(1, (cycle - .28) / .38));
      const glide = acceleration * acceleration * (3 - 2 * acceleration);
      const thrust = .038 * (glide - cycle);
      const x = solo ? -.045 + .014 * Math.sin(time * .47) : spread * pathX;
      const y = solo ? .068 + .022 * Math.sin(time * .45) : pathY;
      const z = animal.z + .031 * Math.sin(time * .36 + seed);

      animalData.set([time, seed, period, phase, solo ? .205 : radius], 0);
      animalData.set([x + thrust * axis[0], y + thrust * axis[1], z, tone], 8);
      animalData.set(axis, 12);
      animalData.set(right, 16);
      animalData.set(forward, 20);
      animalData.set([projectCurrent(right), projectCurrent(axis), projectCurrent(forward)], 24);
      animalData.set([projectWake(right), projectWake(axis), projectWake(forward)], 28);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, animalData);

      draw(3);
      draw(6, 0);
      draw(0, 0);
      draw(1, 1);
      draw(0, 1);
      draw(1, 0);
      draw(5);
      draw(4);
      draw(6, 1);
      draw(2);
    }
  };
}

const animals = specimens
  .filter((animal) => !heroOnly || animal.hero)
  .map((animal) => ({ ...animal, track: prepareTrack(animal.track) }))
  .sort((left, right) => left.z - right.z);

let gl;
let render;
let time = motionPreference.matches ? 2.38 : 0;
let lastFrame;
let animation = 0;
let paused = diagnostics && options.has('paused');
let lastSize = { width: 0, height: 0 };
let frameCount = 0;

function notice(message) {
  status.textContent = message;
  status.hidden = !message;
}

function repaint() {
  if (!render || gl.isContextLost()) return;
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  const densityLimit = Math.min(width, height) < 600 ? 1.40 : 1.65;
  const density = Math.min(devicePixelRatio || 1, densityLimit, Math.sqrt(1500000 / (width * height)));
  const pixelWidth = Math.round(width * density);
  const pixelHeight = Math.round(height * density);
  if (lastSize.width !== pixelWidth || lastSize.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    lastSize = { width: pixelWidth, height: pixelHeight };
    gl.viewport(0, 0, pixelWidth, pixelHeight);
  }
  render(time, width / height, animals, heroOnly);
  frameCount++;
}

function frame(timestamp) {
  animation = 0;
  if (lastFrame !== undefined) time += (timestamp - lastFrame) / 1000;
  lastFrame = timestamp;
  repaint();
  queueFrame();
}

function queueFrame() {
  if (animation || paused || motionPreference.matches || document.hidden || !render) return;
  animation = requestAnimationFrame(frame);
}

function resetSchedule() {
  if (animation) cancelAnimationFrame(animation);
  animation = 0;
  lastFrame = undefined;
  queueFrame();
}

function initialize() {
  try {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) throw Error('WebGL 2 is unavailable');
    render = setupRenderer(gl);
    lastSize = { width: 0, height: 0 };
    notice('');
    repaint();
    resetSchedule();
    document.documentElement.dataset.ready = 'true';
  } catch (error) {
    console.error(error);
    notice('This study requires WebGL 2.');
  }
}

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  render = undefined;
  resetSchedule();
  notice('Restoring the water scene…');
});
canvas.addEventListener('webglcontextrestored', initialize);
document.addEventListener('visibilitychange', resetSchedule);
motionPreference.addEventListener('change', resetSchedule);
addEventListener('resize', repaint, { passive: true });

if (diagnostics) {
  window.study = {
    seek(value) {
      paused = true;
      time = value;
      repaint();
      resetSchedule();
    },
    play(value = time) {
      time = value;
      paused = false;
      repaint();
      resetSchedule();
    },
    state() {
      return {
        time, frameCount, reducedMotion: motionPreference.matches, animals: animals.length,
        size: { ...lastSize }, viewport: { width: innerWidth, height: innerHeight },
      };
    },
  };
}

initialize();
