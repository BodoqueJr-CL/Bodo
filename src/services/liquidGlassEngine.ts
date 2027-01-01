import { clamp } from "../utils/format";
import { hexToRgb, mixHex } from "./colorUtils";

export interface LiquidGlassPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface LiquidGlassPalette {
  bg: string;
  surface: string;
  accent: string;
}

export interface LiquidGlassParams {
  blur: number; // 0..32 px
  refraction: number; // 0..100 %
  dispersion: number; // 0..100 %
  glare: number; // 0..100 %
}

const MAX_PANELS = 8;
const MAX_BLUR_RADIUS = 36;
const SOURCE_BG_WIDTH = 1280;
const SOURCE_BG_HEIGHT = 720;
const BASE_GLARE_ANGLE = -Math.PI / 4; // -45 deg
const ART_FADE_DURATION_MS = 950;
const AMBIENT_FRAME_MIN_MS = 32; // ~30 fps cap during idle ambient drift

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const SHARED_GLSL_HELPERS = `
const float PI = 3.14159265359;
const int MAX_PANELS = 8;

uniform vec2 u_resolution;
uniform vec2 u_resolution1x;
uniform float u_dpr;
uniform int u_panelCount;
uniform vec4 u_panels[MAX_PANELS];
uniform float u_panelRadii[MAX_PANELS];

float safeAsin(float x) {
  return asin(clamp(x, -1.0, 1.0));
}

float vec2ToAngle(vec2 v) {
  return atan(v.y, v.x);
}

// Rounded box SDF in pixels
float sdRoundedBox(vec2 p, vec2 b, float r) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rr);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

// Returns normalized signed distance divided by backing height so that:
// nmerged = -merged * u_resolution1x.y is exact CSS pixel distance inside edge
float mainSDF(vec2 fragPosPx) {
  float d = 1e6;
  for (int i = 0; i < MAX_PANELS; i++) {
    if (i >= u_panelCount) break;
    vec4 panel = u_panels[i];
    float local = sdRoundedBox(fragPosPx - panel.xy, panel.zw, u_panelRadii[i]);
    d = min(d, local);
  }
  return d / max(u_resolution.y, 1.0);
}

// === sRGB <-> Linear <-> XYZ (D65) <-> CIELAB <-> CIELCH ===
vec3 srgbToLinear(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(
    c / 12.92,
    pow((c + 0.055) / 1.055, vec3(2.4)),
    step(vec3(0.04045), c)
  );
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 res = mix(
    c * 12.92,
    1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), c)
  );
  return clamp(res, 0.0, 1.0);
}

vec3 linearToXyz(vec3 rgb) {
  return vec3(
    dot(rgb, vec3(0.4124564, 0.3575761, 0.1804375)),
    dot(rgb, vec3(0.2126729, 0.7151522, 0.0721750)),
    dot(rgb, vec3(0.0193339, 0.1191920, 0.9503041))
  );
}

vec3 xyzToLinear(vec3 xyz) {
  return vec3(
    dot(xyz, vec3( 3.2404542, -1.5371385, -0.4985314)),
    dot(xyz, vec3(-0.9692660,  1.8760108,  0.0415560)),
    dot(xyz, vec3( 0.0556434, -0.2040259,  1.0572252))
  );
}

float labF(float t) {
  const float delta = 6.0 / 29.0;
  if (t > delta * delta * delta) {
    return pow(max(t, 0.0), 1.0 / 3.0);
  }
  return t / (3.0 * delta * delta) + 4.0 / 29.0;
}

float labFInv(float t) {
  const float delta = 6.0 / 29.0;
  if (t > delta) {
    return t * t * t;
  }
  return 3.0 * delta * delta * (t - 4.0 / 29.0);
}

vec3 SRGB_TO_LCH(vec3 srgb) {
  const vec3 d65 = vec3(0.95047, 1.0, 1.08883);
  vec3 xyz = linearToXyz(srgbToLinear(srgb)) / d65;
  float fx = labF(xyz.x);
  float fy = labF(xyz.y);
  float fz = labF(xyz.z);
  float L = 116.0 * fy - 16.0;
  float a = 500.0 * (fx - fy);
  float b = 200.0 * (fy - fz);
  float C = sqrt(a * a + b * b);
  float H = atan(b, a);
  return vec3(L, C, H);
}

vec3 LCH_TO_SRGB(vec3 lch) {
  const vec3 d65 = vec3(0.95047, 1.0, 1.08883);
  float L = clamp(lch.x, 0.0, 100.0);
  float C = max(lch.y, 0.0);
  float H = lch.z;
  float a = C * cos(H);
  float b = C * sin(H);
  float fy = (L + 16.0) / 116.0;
  float fx = a / 500.0 + fy;
  float fz = fy - b / 200.0;
  vec3 xyz = vec3(labFInv(fx), labFInv(fy), labFInv(fz)) * d65;
  return linearToSrgb(xyzToLinear(xyz));
}
`;

const BG_PASS_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_baseBg;
uniform sampler2D u_ribbons;
uniform sampler2D u_artPrev;
uniform sampler2D u_artCurr;
uniform vec2 u_artPrevSize;
uniform vec2 u_artCurrSize;
uniform float u_hasPrevArt;
uniform float u_hasCurrArt;
uniform float u_artMix;
uniform float u_time;
uniform float u_animStrength;
${SHARED_GLSL_HELPERS}

vec3 sampleCoverArt(
  sampler2D tex,
  vec2 uv,
  vec2 imgSize,
  float viewAspect,
  float t,
  float extraZoom
) {
  float imgAspect = max(imgSize.x, 1.0) / max(imgSize.y, 1.0);
  vec2 p = uv - 0.5;

  // Subtle aspect-corrected rotation sway
  float angle = sin(t * 0.15) * 0.03 * u_animStrength;
  vec2 pa = vec2(p.x * viewAspect, p.y);
  float ca = cos(angle);
  float sa = sin(angle);
  pa = vec2(ca * pa.x - sa * pa.y, sa * pa.x + ca * pa.y);
  p = vec2(pa.x / max(viewAspect, 0.001), pa.y);

  // Aspect-preserving cover mapping
  vec2 coverScale = viewAspect > imgAspect
    ? vec2(1.0, imgAspect / viewAspect)
    : vec2(viewAspect / imgAspect, 1.0);

  // Gentle breathing Ken Burns zoom & organic drift (stays well inside edges)
  float breathe = 1.19 + 0.045 * sin(t * 0.27) * u_animStrength;
  float zoom = breathe * extraZoom;
  vec2 drift = vec2(
    sin(t * 0.21) * 0.022 + cos(t * 0.13) * 0.01,
    cos(t * 0.17) * 0.018 + sin(t * 0.11) * 0.009
  ) * u_animStrength;

  vec2 artUv = clamp((p / zoom) * coverScale + 0.5 + drift * coverScale, 0.002, 0.998);
  vec3 col = texture(tex, artUv).rgb;

  // Rich vibrancy boost so refracted glass rims catch vivid color
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(luma), col, 1.38);
  col = (col - 0.5) * 1.08 + 0.5;
  return clamp(col, 0.0, 1.0);
}

void main() {
  vec4 base = texture(u_baseBg, v_uv);
  float viewAspect = u_resolution1x.x / max(u_resolution1x.y, 1.0);
  float mixEased = smoothstep(0.0, 1.0, clamp(u_artMix, 0.0, 1.0));

  float wPrev = (1.0 - mixEased) * u_hasPrevArt;
  float wCurr = mixEased * u_hasCurrArt;
  float wSum = wPrev + wCurr;
  float artPresence = clamp(wSum, 0.0, 1.0);

  if (wSum > 0.0001) {
    vec3 prevCol = u_hasPrevArt > 0.5
      ? sampleCoverArt(u_artPrev, v_uv, u_artPrevSize, viewAspect, u_time - 2.4, 1.0 + mixEased * 0.045)
      : vec3(0.0);
    vec3 currCol = u_hasCurrArt > 0.5
      ? sampleCoverArt(u_artCurr, v_uv, u_artCurrSize, viewAspect, u_time, 1.0 + (1.0 - mixEased) * 0.055)
      : vec3(0.0);
    vec3 blendedArt = (prevCol * wPrev + currCol * wCurr) / wSum;

    // Smooth radial vignette around edges
    vec2 vp = v_uv - vec2(0.5, 0.45);
    float vigT = clamp(length(vp * vec2(1.0, 0.92)) / 0.78, 0.0, 1.0);
    float vigAlpha = mix(0.06, 0.36, vigT * vigT);

    base.rgb = mix(base.rgb, blendedArt, 0.68 * artPresence);
    base.rgb = mix(base.rgb, vec3(0.02, 0.03, 0.07), vigAlpha * artPresence);
  }

  // Animated silk ribbons & caustic orbs (screen blend)
  vec2 ribUv = (v_uv - 0.5) / 1.08 + 0.5;
  ribUv += vec2(
    sin(u_time * 0.19 + v_uv.y * 2.4) * 0.022,
    cos(u_time * 0.16 + v_uv.x * 2.0) * 0.018
  ) * u_animStrength;
  vec3 ribCol = texture(u_ribbons, clamp(ribUv, 0.002, 0.998)).rgb;
  float artBoost = mix(1.0, 0.56, artPresence);
  base.rgb = 1.0 - (1.0 - base.rgb) * (1.0 - ribCol * artBoost);

  // Subtle flowing aurora sheen so even dark covers breathe gently behind glass
  if (u_animStrength > 0.001) {
    float wave = sin(v_uv.x * 3.1 + v_uv.y * 1.9 - u_time * 0.36) * 0.5 + 0.5;
    float band = pow(wave, 3.0) * 0.045 * u_animStrength * mix(0.75, 1.0, artPresence);
    base.rgb = clamp(base.rgb + vec3(0.58, 0.80, 1.0) * band, 0.0, 1.0);
  }

  if (u_panelCount > 0) {
    // Two-layer floating shadow (wide ambient lift + tight contact edge)
    vec2 ambientPos = gl_FragCoord.xy + vec2(0.0, 14.0 * u_dpr);
    float ambientDistPx = mainSDF(ambientPos) * u_resolution1x.y;
    float ambient = ambientDistPx > 0.0
      ? exp(-ambientDistPx / 15.5) * 0.28
      : 0.28;

    vec2 contactPos = gl_FragCoord.xy + vec2(0.0, 3.0 * u_dpr);
    float contactDistPx = mainSDF(contactPos) * u_resolution1x.y;
    float contact = contactDistPx > 0.0
      ? exp(-contactDistPx / 4.2) * 0.16
      : 0.16;

    base.rgb = mix(base.rgb, vec3(0.0), clamp(ambient + contact, 0.0, 0.52));
  }

  fragColor = vec4(base.rgb, 1.0);
}
`;

const BLUR_PASS_FRAG_SRC = `#version 300 es
precision highp float;

const int MAX_BLUR_RADIUS = 36;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_inputTex;
uniform vec2 u_direction;
uniform vec2 u_texelSize;
uniform int u_blurRadius;
uniform float u_blurWeights[MAX_BLUR_RADIUS + 1];

void main() {
  if (u_blurRadius <= 0) {
    fragColor = texture(u_inputTex, v_uv);
    return;
  }

  vec3 sum = texture(u_inputTex, v_uv).rgb * u_blurWeights[0];
  for (int i = 1; i <= MAX_BLUR_RADIUS; i++) {
    if (i > u_blurRadius) break;
    vec2 offset = u_direction * u_texelSize * float(i);
    float w = u_blurWeights[i];
    sum += texture(u_inputTex, clamp(v_uv + offset, 0.001, 0.999)).rgb * w;
    sum += texture(u_inputTex, clamp(v_uv - offset, 0.001, 0.999)).rgb * w;
  }

  fragColor = vec4(sum, 1.0);
}
`;

const MAIN_PASS_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_bg;
uniform sampler2D u_blurredBg;

uniform vec4 u_tint;
uniform float u_refThickness;
uniform float u_refStrength;
uniform float u_refFactor;
uniform float u_refDispersion;
uniform float u_fresnelFactor;
uniform float u_fresnelRange;
uniform float u_fresnelHardness;
uniform float u_glareFactor;
uniform float u_glareRange;
uniform float u_glareHardness;
uniform float u_glareConvergence;
uniform float u_glareOppositeFactor;
uniform float u_glareAngle;

${SHARED_GLSL_HELPERS}

vec2 getNormal(vec2 fragPosPx) {
  float eps = max(1.0, u_dpr);
  vec2 e = vec2(eps, 0.0);
  float dx = mainSDF(fragPosPx + e.xy) - mainSDF(fragPosPx - e.xy);
  float dy = mainSDF(fragPosPx + e.yx) - mainSDF(fragPosPx - e.yx);
  vec2 grad = vec2(dx, dy);
  float len = length(grad);
  if (len < 1e-6) {
    return vec2(0.0, 1.0);
  }
  return grad / len;
}

vec3 sampleSpectral(sampler2D tex, vec2 uv, vec2 baseOffset, vec2 dispVec) {
  vec2 centerUv = clamp(uv + baseOffset, 0.001, 0.999);
  if (dot(dispVec, dispVec) < 1e-10) {
    return texture(tex, centerUv).rgb;
  }

  // 5-tap spectral dispersion across red -> yellow -> green -> cyan -> blue
  vec3 r = texture(tex, clamp(uv + baseOffset + dispVec, 0.001, 0.999)).rgb;
  vec3 y = texture(tex, clamp(uv + baseOffset + dispVec * 0.5, 0.001, 0.999)).rgb;
  vec3 g = texture(tex, centerUv).rgb;
  vec3 c = texture(tex, clamp(uv + baseOffset - dispVec * 0.5, 0.001, 0.999)).rgb;
  vec3 b = texture(tex, clamp(uv + baseOffset - dispVec, 0.001, 0.999)).rgb;

  return vec3(
    r.r * 0.65 + y.r * 0.35,
    y.g * 0.25 + g.g * 0.50 + c.g * 0.25,
    c.b * 0.35 + b.b * 0.65
  );
}

void main() {
  vec4 bgPixel = texture(u_bg, v_uv);

  if (u_panelCount <= 0) {
    fragColor = bgPixel;
    return;
  }

  float merged = mainSDF(gl_FragCoord.xy);
  float distPx = merged * u_resolution.y;
  float insideMask = 1.0 - smoothstep(-0.85, 0.85, distPx);

  if (insideMask <= 0.001) {
    fragColor = bgPixel;
    return;
  }

  float nmerged = max(-merged * u_resolution1x.y, 0.0);
  vec2 normal = getNormal(gl_FragCoord.xy);

  // Snell's Law edge refraction (ported from iyinchao/liquid-glass-studio)
  float x_R_ratio = clamp(1.0 - nmerged / max(u_refThickness, 0.001), 0.0, 1.0);
  float thetaI = safeAsin(x_R_ratio * x_R_ratio);
  float thetaT = safeAsin(sin(thetaI) / max(u_refFactor, 1.001));
  float edgeFactor = nmerged >= u_refThickness ? 0.0 : -tan(thetaT - thetaI);

  vec2 aspect = vec2(u_resolution.y / max(u_resolution.x, 1.0), 1.0);
  vec2 refOffset = -normal * edgeFactor * u_refStrength * aspect;

  // Dedicated bevel curve for crisp spectral chromatic dispersion (works even at low refraction)
  float dispNorm = clamp(u_refDispersion, 0.0, 1.0);
  float bevelW = max(u_refThickness, 20.0);
  float bevelT = clamp(1.0 - nmerged / bevelW, 0.0, 1.0);
  float bevelCurve = bevelT > 0.0001 ? pow(bevelT, 1.65) : 0.0;
  vec2 pxToUv = vec2(1.0 / max(u_resolution1x.x, 1.0), 1.0 / max(u_resolution1x.y, 1.0));
  float dispSpreadPx = dispNorm * (6.0 + 26.0 * bevelCurve) * (0.45 + 0.55 * clamp(abs(edgeFactor) * 1.4 + bevelCurve * 0.6, 0.0, 1.5));
  vec2 dispVec = -normal * dispSpreadPx * pxToUv;

  // Spectral dispersion across blurred interior and crystal-sharp curved bevel
  vec3 blurredDisp = sampleSpectral(u_blurredBg, v_uv, refOffset, dispVec);
  vec3 sharpDisp = sampleSpectral(u_bg, v_uv, refOffset, dispVec);
  float sharpBevel = clamp(max(abs(edgeFactor) * 1.15, bevelCurve * 0.92), 0.0, 0.94);
  vec3 glassColor = mix(blurredDisp, sharpDisp, sharpBevel);

  // Apple vibrancy boost so refracted artwork and light ribbons stay rich inside glass
  float glassLuma = dot(glassColor, vec3(0.299, 0.587, 0.114));
  glassColor = clamp(mix(vec3(glassLuma), glassColor, 1.18) * 1.02, 0.0, 1.0);

  // Ultra-clear crystal glass tint: almost transparent at the curved rim, gently frosted in interior
  float bevelClearMask = smoothstep(0.0, bevelW * 0.92, nmerged);
  float interiorTint = clamp(u_tint.a, 0.12, 0.34);
  float rimTint = interiorTint * 0.24;
  float tintAlpha = mix(rimTint, interiorTint, bevelClearMask);
  vec4 outColor = vec4(mix(glassColor, u_tint.rgb, tintAlpha), 1.0);

  // Keep text readable over pale artwork without dimming the rim.
  outColor.rgb *= 1.0 - 0.36 * smoothstep(0.28, 0.85, glassLuma) * bevelClearMask;

  // Soft cool-white convex edge Fresnel cushion (WWDC25 curved glass volume)
  float fresnelRange = max(u_fresnelRange, 1.0);
  float fresnelScale = 500.0 / fresnelRange;
  float fresnelBase = 1.0 + merged * u_resolution1x.y / 1500.0 * (fresnelScale * fresnelScale) + u_fresnelHardness;
  float f1 = max(fresnelBase, 0.0);
  float f2 = f1 * f1;
  float fresnelFactor = clamp(f2 * f2 * f1, 0.0, 1.0);
  if (fresnelFactor > 0.001 && u_fresnelFactor > 0.001) {
    vec3 lch = SRGB_TO_LCH(outColor.rgb);
    lch.x += 26.0 * fresnelFactor * u_fresnelFactor;
    outColor.rgb = LCH_TO_SRGB(lch);
  }

  // Directional specular glare in CIELCH color space (tracks pointer softly)
  float glareRange = max(u_glareRange, 1.0);
  float glareScale = 500.0 / glareRange;
  float glareGeoBase = 1.0 + merged * u_resolution1x.y / 1500.0 * (glareScale * glareScale) + u_glareHardness;
  float g1 = max(glareGeoBase, 0.0);
  float g2 = g1 * g1;
  float glareGeoFactor = clamp(g2 * g2 * g1, 0.0, 1.0);
  if (glareGeoFactor > 0.001 && u_glareFactor > 0.001) {
    float glareAngle = (vec2ToAngle(normal) - PI / 4.0 + u_glareAngle) * 2.0;
    float glareFarside = float((glareAngle > PI * 0.5 && glareAngle < PI * 1.5) || glareAngle < -PI * 0.5);
    float glareAngleFactor = (0.5 + sin(glareAngle) * 0.5)
      * (glareFarside > 0.5 ? 1.15 * u_glareOppositeFactor : 1.0)
      * u_glareFactor;
    float glarePowBase = max(glareAngleFactor, 0.0);
    glareAngleFactor = glarePowBase > 0.0001
      ? clamp(pow(glarePowBase, 0.1 + u_glareConvergence * 2.0), 0.0, 1.0)
      : 0.0;

    vec3 lch = SRGB_TO_LCH(outColor.rgb);
    lch.x += 110.0 * glareAngleFactor * glareGeoFactor * 0.28;
    lch.y += 22.0 * glareAngleFactor * glareGeoFactor * 0.28;
    outColor.rgb = LCH_TO_SRGB(lch);
  }

  // Delicate prismatic optical rim fringe (subtle rainbow only on high-curvature rim)
  if (dispNorm > 0.001) {
    float prismRim = (1.0 - smoothstep(1.2, bevelW * 0.58, nmerged)) * smoothstep(0.0, 1.2, nmerged);
    float prismPhase = sin(vec2ToAngle(normal) * 2.0 + u_glareAngle * 1.6 - 0.5);
    vec3 warmSpec = vec3(1.00, 0.45, 0.38);
    vec3 coolSpec = vec3(0.30, 0.80, 1.00);
    float bandOuter = (1.0 - smoothstep(1.4, 8.5, nmerged)) * smoothstep(0.0, 0.9, nmerged);
    float bandInner = (1.0 - smoothstep(4.5, 13.0, nmerged)) * smoothstep(1.2, 4.0, nmerged);
    float lumaGate = 0.25 + 0.95 * clamp(glassLuma, 0.0, 1.0);
    vec3 edgeSpectrum =
      mix(warmSpec, coolSpec, smoothstep(-0.85, 0.85, prismPhase)) * bandOuter * 0.18 +
      mix(coolSpec, warmSpec, smoothstep(-0.85, 0.85, prismPhase)) * bandInner * 0.11;
    vec3 neutralLuma = vec3(dot(sharpDisp, vec3(0.299, 0.587, 0.114)));
    vec3 chromaBoost = (sharpDisp - neutralLuma) * bevelCurve * 0.34 * prismRim;
    outColor.rgb = clamp(
      outColor.rgb + (edgeSpectrum * lumaGate * (0.45 + 0.55 * u_glareFactor) + chromaBoost) * dispNorm,
      0.0,
      1.0
    );
  }

  // Signature WWDC25 dual-corner crisp specular rim (bright top-left + opposing bottom-right bounce)
  vec2 keyLightDir = normalize(vec2(-0.62, 0.78));
  float ndotl = dot(normal, keyLightDir);
  float cornerKey = max(ndotl, 0.0);
  float cornerBounce = max(-ndotl, 0.0);
  float dualLobe = (cornerKey * cornerKey * 0.82) + (cornerBounce * cornerBounce * 0.62);

  // Subtle ambient rim connects sides cleanly without losing 3D pill silhouette
  float hairline = 1.0 - smoothstep(0.0, 1.45, nmerged);
  float outerGlassRim = hairline * (0.10 + dualLobe * (0.36 + 0.16 * u_glareFactor));

  // Inner convex milky cushion right inside the razor-sharp hairline
  float cushionBand = (1.0 - smoothstep(0.8, 12.0, nmerged)) * smoothstep(0.0, 1.8, nmerged);
  float innerCushion = cushionBand * (0.04 + dualLobe * 0.09) * (0.7 + 0.3 * u_glareFactor);

  // Delicate crisp micro dark line inside rim for physical glass thickness contrast
  float glassGroove = (1.0 - smoothstep(1.2, 3.0, nmerged)) * smoothstep(0.5, 1.4, nmerged) * 0.09;
  outColor.rgb = mix(outColor.rgb, vec3(0.0), glassGroove);
  outColor.rgb = mix(outColor.rgb, vec3(1.0), clamp(outerGlassRim + innerCushion, 0.0, 0.82));

  fragColor = vec4(mix(bgPixel.rgb, outColor.rgb, insideMask), 1.0);
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Could not create WebGL2 shader");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? "Unknown shader error";
    gl.deleteShader(shader);
    throw new Error(`Shader compilation failed: ${info}`);
  }
  return shader;
}

function createProgram(
  gl: WebGL2RenderingContext,
  vsSource: string,
  fsSource: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("Could not create WebGL2 program");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "a_position");
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? "Unknown link error";
    gl.deleteProgram(program);
    throw new Error(`Program link failed: ${info}`);
  }
  return program;
}

interface RenderTarget {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
  width: number;
  height: number;
}

function createRenderTarget(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): RenderTarget {
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) {
    if (texture) gl.deleteTexture(texture);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    throw new Error("Could not allocate WebGL2 render target");
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    width,
    height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null,
  );

  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    texture,
    0,
  );
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  return { framebuffer, texture, width, height };
}

function deleteRenderTarget(
  gl: WebGL2RenderingContext,
  rt: RenderTarget | null,
) {
  if (!rt) return;
  gl.deleteFramebuffer(rt.framebuffer);
  gl.deleteTexture(rt.texture);
}

function computeGaussianWeights(radius: number): Float32Array {
  const out = new Float32Array(MAX_BLUR_RADIUS + 1);
  if (radius <= 0) {
    out[0] = 1.0;
    return out;
  }
  const sigma = Math.max(radius / 3.0, 0.5);
  const twoSigmaSq = 2 * sigma * sigma;
  let total = 0;
  for (let i = 0; i <= radius; i++) {
    const w = Math.exp(-(i * i) / twoSigmaSq);
    out[i] = w;
    total += i === 0 ? w : w * 2;
  }
  if (total > 0) {
    for (let i = 0; i <= radius; i++) {
      out[i] /= total;
    }
  }
  return out;
}

interface UniformCache {
  [key: string]: WebGLUniformLocation | null;
}

function cacheUniforms(
  gl: WebGL2RenderingContext,
  program: WebGLProgram,
  names: string[],
): UniformCache {
  const cache: UniformCache = {};
  for (const name of names) {
    cache[name] = gl.getUniformLocation(program, name);
  }
  return cache;
}

const SHARED_UNIFORM_NAMES = [
  "u_resolution",
  "u_resolution1x",
  "u_dpr",
  "u_panelCount",
  "u_panels[0]",
  "u_panelRadii[0]",
];

export class LiquidGlassEngine {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;

  private bgProgram: WebGLProgram | null = null;
  private blurProgram: WebGLProgram | null = null;
  private mainProgram: WebGLProgram | null = null;

  private bgUniforms: UniformCache = {};
  private blurUniforms: UniformCache = {};
  private mainUniforms: UniformCache = {};

  private baseBgCanvas: HTMLCanvasElement;
  private ribbonsCanvas: HTMLCanvasElement;
  private baseBgTex: WebGLTexture | null = null;
  private ribbonsTex: WebGLTexture | null = null;
  private artPrevTex: WebGLTexture | null = null;
  private artCurrTex: WebGLTexture | null = null;
  private bgRT: RenderTarget | null = null;
  private vBlurRT: RenderTarget | null = null;
  private hBlurRT: RenderTarget | null = null;

  private cssWidth = 1;
  private cssHeight = 1;
  private dpr = 1;
  private backWidth = 1;
  private backHeight = 1;
  private bgScale = 0.7;
  private blurScale = 0.4;
  private hidden = false;

  private panels: LiquidGlassPanelRect[] = [];
  private panelVecs = new Float32Array(MAX_PANELS * 4);
  private panelRadii = new Float32Array(MAX_PANELS);
  private palette: LiquidGlassPalette = {
    bg: "#07080d",
    surface: "#171a29",
    accent: "#ff375f",
  };
  private params: LiquidGlassParams = {
    blur: 15,
    refraction: 100,
    dispersion: 50,
    glare: 50,
  };
  private artworkImage: HTMLImageElement | null = null;
  private refreshLenses = true;
  private hasPrevArt = false;
  private hasCurrArt = false;
  private artPrevSize: [number, number] = [1, 1];
  private artCurrSize: [number, number] = [1, 1];
  private artMix = 1;
  private artFadeStartTs = 0;

  private reducedMotion = false;
  private glareAngleCurrent = BASE_GLARE_ANGLE;
  private glareAngleTarget = BASE_GLARE_ANGLE;

  private paletteDirty = true;
  private bgDirty = true;
  private mainDirty = true;
  private ready = false;
  private destroyed = false;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private lastAmbientRenderTs = 0;
  private animTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.baseBgCanvas = document.createElement("canvas");
    this.baseBgCanvas.width = SOURCE_BG_WIDTH;
    this.baseBgCanvas.height = SOURCE_BG_HEIGHT;
    this.ribbonsCanvas = document.createElement("canvas");
    this.ribbonsCanvas.width = SOURCE_BG_WIDTH;
    this.ribbonsCanvas.height = SOURCE_BG_HEIGHT;
    this.init();
  }

  private init() {
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
        preserveDrawingBuffer: true,
      });
    } catch {
      gl = null;
    }

    if (!gl) {
      this.ready = false;
      return;
    }

    try {
      this.gl = gl;
      this.bgProgram = createProgram(gl, VERTEX_SHADER_SRC, BG_PASS_FRAG_SRC);
      this.blurProgram = createProgram(gl, VERTEX_SHADER_SRC, BLUR_PASS_FRAG_SRC);
      this.mainProgram = createProgram(gl, VERTEX_SHADER_SRC, MAIN_PASS_FRAG_SRC);

      this.bgUniforms = cacheUniforms(gl, this.bgProgram, [
        "u_baseBg",
        "u_ribbons",
        "u_artPrev",
        "u_artCurr",
        "u_artPrevSize",
        "u_artCurrSize",
        "u_hasPrevArt",
        "u_hasCurrArt",
        "u_artMix",
        "u_time",
        "u_animStrength",
        ...SHARED_UNIFORM_NAMES,
      ]);
      this.blurUniforms = cacheUniforms(gl, this.blurProgram, [
        "u_inputTex",
        "u_direction",
        "u_texelSize",
        "u_blurRadius",
        "u_blurWeights[0]",
      ]);
      this.mainUniforms = cacheUniforms(gl, this.mainProgram, [
        "u_bg",
        "u_blurredBg",
        "u_tint",
        "u_refThickness",
        "u_refStrength",
        "u_refFactor",
        "u_refDispersion",
        "u_fresnelFactor",
        "u_fresnelRange",
        "u_fresnelHardness",
        "u_glareFactor",
        "u_glareRange",
        "u_glareHardness",
        "u_glareConvergence",
        "u_glareOppositeFactor",
        "u_glareAngle",
        ...SHARED_UNIFORM_NAMES,
      ]);

      // Fullscreen quad VAO/VBO
      this.vao = gl.createVertexArray();
      this.vbo = gl.createBuffer();
      if (!this.vao || !this.vbo) {
        throw new Error("Could not create quad geometry");
      }
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      // Allocate textures (base sweep, silk ribbons, previous & current artwork)
      const createManagedTexture = (init1x1: boolean): WebGLTexture => {
        const tex = gl.createTexture();
        if (!tex) {
          throw new Error("Could not create WebGL2 texture");
        }
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          init1x1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
        );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (init1x1) {
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array([0, 0, 0, 255]),
          );
          gl.generateMipmap(gl.TEXTURE_2D);
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        return tex;
      };

      this.baseBgTex = createManagedTexture(false);
      this.ribbonsTex = createManagedTexture(false);
      this.artPrevTex = createManagedTexture(true);
      this.artCurrTex = createManagedTexture(true);

      this.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
      this.ready = true;
      this.scheduleRender();
    } catch {
      this.destroy();
      this.ready = false;
    }
  }

  public isReady(): boolean {
    return this.ready && !this.destroyed && this.gl !== null;
  }

  public resize(cssWidth: number, cssHeight: number, rawDpr: number) {
    if (!this.gl || this.destroyed) return;
    const w = Math.max(1, Math.round(cssWidth));
    const h = Math.max(1, Math.round(cssHeight));
    const isCompactViewport = w < 768;
    const dpr = clamp(rawDpr || 1, 1, isCompactViewport ? 1.15 : 1.5);
    const bgScale = isCompactViewport ? 0.75 : 1.0;
    const blurScale = isCompactViewport ? 0.25 : 0.35;

    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    const bgW = Math.max(1, Math.round(w * bgScale));
    const bgH = Math.max(1, Math.round(h * bgScale));
    const blurW = Math.max(1, Math.round(w * blurScale));
    const blurH = Math.max(1, Math.round(h * blurScale));

    if (
      w === this.cssWidth &&
      h === this.cssHeight &&
      dpr === this.dpr &&
      this.bgRT !== null
    ) {
      return;
    }

    this.cssWidth = w;
    this.cssHeight = h;
    this.dpr = dpr;
    this.backWidth = bw;
    this.backHeight = bh;
    this.bgScale = bgScale;
    this.blurScale = blurScale;

    this.canvas.width = bw;
    this.canvas.height = bh;

    const gl = this.gl;
    deleteRenderTarget(gl, this.bgRT);
    deleteRenderTarget(gl, this.vBlurRT);
    deleteRenderTarget(gl, this.hBlurRT);

    this.bgRT = createRenderTarget(gl, bgW, bgH);
    this.vBlurRT = createRenderTarget(gl, blurW, blurH);
    this.hBlurRT = createRenderTarget(gl, blurW, blurH);

    this.bgDirty = true;
    this.mainDirty = true;
    this.scheduleRender();
  }

  public setPanels(panels: LiquidGlassPanelRect[]) {
    const next = panels.slice(0, MAX_PANELS);
    if (next.length === this.panels.length) {
      let unchanged = true;
      for (let i = 0; i < next.length; i++) {
        const a = next[i];
        const b = this.panels[i];
        if (
          Math.abs(a.x - b.x) > 0.25 ||
          Math.abs(a.y - b.y) > 0.25 ||
          Math.abs(a.width - b.width) > 0.25 ||
          Math.abs(a.height - b.height) > 0.25 ||
          Math.abs(a.radius - b.radius) > 0.25
        ) {
          unchanged = false;
          break;
        }
      }
      if (unchanged) return;
    }
    this.panels = next;
    this.bgDirty = true;
    this.mainDirty = true;
    this.scheduleRender();
  }

  public setPalette(palette: LiquidGlassPalette) {
    if (
      palette.bg === this.palette.bg &&
      palette.surface === this.palette.surface &&
      palette.accent === this.palette.accent
    ) {
      return;
    }
    this.palette = { ...palette };
    this.refreshLenses = true;
    this.paletteDirty = true;
    this.bgDirty = true;
    this.mainDirty = true;
    this.scheduleRender();
  }

  public setGlassParams(params: LiquidGlassParams) {
    const next: LiquidGlassParams = {
      blur: clamp(params.blur, 0, 32),
      refraction: clamp(params.refraction, 0, 100),
      dispersion: clamp(params.dispersion, 0, 100),
      glare: clamp(params.glare, 0, 100),
    };
    const blurChanged = Math.abs(next.blur - this.params.blur) > 0.01;
    const anyChanged =
      blurChanged ||
      Math.abs(next.refraction - this.params.refraction) > 0.01 ||
      Math.abs(next.dispersion - this.params.dispersion) > 0.01 ||
      Math.abs(next.glare - this.params.glare) > 0.01;
    if (!anyChanged) return;
    this.params = next;
    if (blurChanged) this.bgDirty = true;
    this.mainDirty = true;
    this.scheduleRender();
  }

  public setArtworkImage(img: HTMLImageElement | null) {
    if (img === this.artworkImage) return;
    this.artworkImage = img;
    this.refreshLenses = true;

    const gl = this.gl;
    if (gl && this.artPrevTex && this.artCurrTex) {
      // On rapid skips while outgoing cover still dominates, keep outgoing prev instead of popping
      if (this.artMix >= 0.5 || !this.hasPrevArt) {
        const oldPrev = this.artPrevTex;
        this.artPrevTex = this.artCurrTex;
        this.artCurrTex = oldPrev;
        this.hasPrevArt = this.hasCurrArt;
        this.artPrevSize = [...this.artCurrSize];
      }

      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        try {
          gl.bindTexture(gl.TEXTURE_2D, this.artCurrTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            img,
          );
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.bindTexture(gl.TEXTURE_2D, null);
          this.hasCurrArt = true;
          this.artCurrSize = [img.naturalWidth, img.naturalHeight];
        } catch {
          gl.bindTexture(gl.TEXTURE_2D, null);
          this.hasCurrArt = false;
          this.artCurrSize = [1, 1];
        }
      } else {
        this.hasCurrArt = false;
        this.artCurrSize = [1, 1];
      }

      if (this.reducedMotion) {
        this.artMix = 1;
      } else {
        this.artMix = 0;
        this.artFadeStartTs = performance.now();
      }
    }

    this.bgDirty = true;
    this.mainDirty = true;
    this.scheduleRender();
  }

  public setReducedMotion(reduced: boolean) {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    if (reduced) {
      this.glareAngleTarget = BASE_GLARE_ANGLE;
      this.glareAngleCurrent = BASE_GLARE_ANGLE;
      this.artMix = 1;
      this.bgDirty = true;
      this.mainDirty = true;
      this.scheduleRender();
    } else {
      this.lastFrameTs = performance.now();
      this.bgDirty = true;
      this.mainDirty = true;
      this.scheduleRender();
    }
  }

  public setHidden(hidden: boolean) {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    if (hidden) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else {
      this.lastFrameTs = performance.now();
      this.lastAmbientRenderTs = 0;
      this.bgDirty = true;
      this.mainDirty = true;
      this.scheduleRender();
    }
  }

  public setMouseTarget(normX: number, normY: number) {
    if (this.reducedMotion || this.hidden) return;
    const cx = clamp(normX, 0, 1) - 0.5;
    const cy = clamp(normY, 0, 1) - 0.5;
    // Shift glare angle ±18° subtly based on pointer position
    const maxShift = (18 * Math.PI) / 180;
    const target = BASE_GLARE_ANGLE + (cx * 0.75 - cy * 0.45) * maxShift * 2;
    if (Math.abs(target - this.glareAngleTarget) < 0.006) return;
    this.glareAngleTarget = target;
    this.scheduleRender();
  }

  private scheduleRender() {
    if (this.destroyed || !this.ready || this.hidden || this.rafId !== null) return;
    this.lastFrameTs = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  public renderNow() {
    if (this.destroyed || !this.ready || this.hidden) return;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.tick(performance.now());
  }

  private tick = (now: number) => {
    this.rafId = null;
    if (this.destroyed || !this.gl || !this.ready || this.hidden) return;

    const dt = clamp((now - this.lastFrameTs) / 1000, 0.001, 0.05);
    this.lastFrameTs = now;

    // Advance crossfade progress
    let fadingArtwork = false;
    if (this.artMix < 1) {
      if (this.reducedMotion) {
        this.artMix = 1;
      } else {
        this.artMix = clamp(
          (now - this.artFadeStartTs) / ART_FADE_DURATION_MS,
          0,
          1,
        );
        fadingArtwork = this.artMix < 1;
      }
      this.bgDirty = true;
    }

    // Spring-smoothed pointer glare interpolation
    const angleDiff = this.glareAngleTarget - this.glareAngleCurrent;
    let animatingGlare = false;
    if (!this.reducedMotion && Math.abs(angleDiff) > 0.002) {
      const k = 1 - Math.exp(-8.5 * dt);
      this.glareAngleCurrent += angleDiff * k;
      this.mainDirty = true;
      animatingGlare = Math.abs(this.glareAngleTarget - this.glareAngleCurrent) > 0.002;
    } else if (Math.abs(angleDiff) > 0) {
      this.glareAngleCurrent = this.glareAngleTarget;
    }

    // Advance ambient clock independently of pointer glare so moving the mouse never freezes the backdrop
    if (!this.reducedMotion) {
      this.animTime += dt;
      if (fadingArtwork || now - this.lastAmbientRenderTs >= AMBIENT_FRAME_MIN_MS) {
        this.bgDirty = true;
      }
    }

    if (!this.paletteDirty && !this.bgDirty && !this.mainDirty) {
      if (!this.reducedMotion || fadingArtwork || animatingGlare) {
        this.rafId = requestAnimationFrame(this.tick);
      }
      return;
    }

    if (this.paletteDirty) {
      this.rebuildPaletteTextures();
      this.paletteDirty = false;
      this.bgDirty = true;
      this.mainDirty = true;
    }

    if (this.bgDirty) {
      this.renderBackgroundAndBlurPasses();
      this.bgDirty = false;
      this.mainDirty = true;
      this.lastAmbientRenderTs = now;
    }

    if (this.mainDirty) {
      this.renderMainPass();
      this.mainDirty = false;
      if (this.refreshLenses && !fadingArtwork) {
        this.refreshLenses = false;
        window.dispatchEvent(new Event("bodo:glass-sample"));
      }
    }

    if (
      !this.reducedMotion ||
      fadingArtwork ||
      animatingGlare ||
      this.paletteDirty ||
      this.bgDirty ||
      this.mainDirty
    ) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private rebuildPaletteTextures() {
    const gl = this.gl;
    if (!gl || !this.baseBgTex || !this.ribbonsTex) return;

    const w = SOURCE_BG_WIDTH;
    const h = SOURCE_BG_HEIGHT;
    const baseCtx = this.baseBgCanvas.getContext("2d");
    const ribCtx = this.ribbonsCanvas.getContext("2d");
    if (!baseCtx || !ribCtx) return;

    const deepBg = mixHex(this.palette.bg, "#081226", 0.42);
    const accentGlow = mixHex(this.palette.accent, "#ffffff", 0.18);
    const coolCyan = "#38bdf8";
    const iceBlue = "#bae6fd";

    // Layer 1: Luminous macOS Tahoe–inspired base sweep (no artwork baked in)
    baseCtx.globalCompositeOperation = "source-over";
    baseCtx.globalAlpha = 1;
    baseCtx.fillStyle = deepBg;
    baseCtx.fillRect(0, 0, w, h);

    const baseGrad = baseCtx.createLinearGradient(0, 0, w, h);
    baseGrad.addColorStop(0, mixHex(deepBg, "#1d4ed8", 0.34));
    baseGrad.addColorStop(0.45, mixHex(deepBg, "#0ea5e9", 0.26));
    baseGrad.addColorStop(0.8, mixHex(deepBg, this.palette.accent, 0.26));
    baseGrad.addColorStop(1, mixHex(deepBg, "#1e1b4b", 0.55));
    baseCtx.fillStyle = baseGrad;
    baseCtx.fillRect(0, 0, w, h);

    // Layer 2: Silk ribbons & caustic orbs on black (for GPU screen blend + drift)
    ribCtx.globalCompositeOperation = "source-over";
    ribCtx.globalAlpha = 1;
    ribCtx.fillStyle = "#000000";
    ribCtx.fillRect(0, 0, w, h);

    const drawOrb = (
      cx: number,
      cy: number,
      r: number,
      color: string,
      alpha: number,
    ) => {
      const { r: cr, g: cg, b: cb } = hexToRgb(color);
      const grad = ribCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${alpha})`);
      grad.addColorStop(0.5, `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.4})`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      ribCtx.fillStyle = grad;
      ribCtx.fillRect(cx - r, cy - r, r * 2, r * 2);
    };

    ribCtx.save();
    ribCtx.globalCompositeOperation = "screen";

    drawOrb(w * 0.14, h * 0.18, w * 0.44, coolCyan, 0.54);
    drawOrb(w * 0.86, h * 0.22, w * 0.38, iceBlue, 0.38);
    drawOrb(w * 0.78, h * 0.84, w * 0.44, accentGlow, 0.48);
    drawOrb(w * 0.26, h * 0.86, w * 0.4, "#818cf8", 0.38);

    const drawRibbon = (
      yStart: number,
      yCtrl1: number,
      yCtrl2: number,
      yEnd: number,
      lineWidth: number,
      color: string,
      alpha: number,
    ) => {
      const { r: cr, g: cg, b: cb } = hexToRgb(color);
      const grad = ribCtx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      grad.addColorStop(0.28, `rgba(${cr}, ${cg}, ${cb}, ${alpha})`);
      grad.addColorStop(0.72, `rgba(${cr}, ${cg}, ${cb}, ${alpha * 0.9})`);
      grad.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      ribCtx.strokeStyle = grad;
      ribCtx.lineWidth = lineWidth;
      ribCtx.lineCap = "round";
      ribCtx.beginPath();
      ribCtx.moveTo(-40, yStart);
      ribCtx.bezierCurveTo(w * 0.28, yCtrl1, w * 0.68, yCtrl2, w + 40, yEnd);
      ribCtx.stroke();
    };

    drawRibbon(h * 0.76, h * 0.16, h * 0.94, h * 0.22, 168, coolCyan, 0.3);
    drawRibbon(h * 0.22, h * 0.78, h * 0.06, h * 0.68, 132, accentGlow, 0.24);
    drawRibbon(h * 0.74, h * 0.15, h * 0.92, h * 0.2, 28, "#ffffff", 0.24);
    drawRibbon(h * 0.24, h * 0.76, h * 0.08, h * 0.66, 20, iceBlue, 0.22);
    ribCtx.restore();

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.bindTexture(gl.TEXTURE_2D, this.baseBgTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.baseBgCanvas,
    );
    gl.bindTexture(gl.TEXTURE_2D, this.ribbonsTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.ribbonsCanvas,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private uploadPanelUniforms(
    uniforms: UniformCache,
    resW: number,
    resH: number,
    scale: number,
  ) {
    const gl = this.gl;
    if (!gl) return;

    const count = Math.min(this.panels.length, MAX_PANELS);
    for (let i = 0; i < count; i++) {
      const p = this.panels[i];
      const cx = (p.x + p.width * 0.5) * scale;
      const cy = (this.cssHeight - (p.y + p.height * 0.5)) * scale;
      const hw = p.width * 0.5 * scale;
      const hh = p.height * 0.5 * scale;
      const base = i * 4;
      this.panelVecs[base] = cx;
      this.panelVecs[base + 1] = cy;
      this.panelVecs[base + 2] = hw;
      this.panelVecs[base + 3] = hh;
      this.panelRadii[i] = Math.min(p.radius * scale, hw, hh);
    }

    gl.uniform2f(uniforms["u_resolution"], resW, resH);
    gl.uniform2f(uniforms["u_resolution1x"], this.cssWidth, this.cssHeight);
    gl.uniform1f(uniforms["u_dpr"], scale);
    gl.uniform1i(uniforms["u_panelCount"], count);
    gl.uniform4fv(uniforms["u_panels[0]"], this.panelVecs);
    gl.uniform1fv(uniforms["u_panelRadii[0]"], this.panelRadii);
  }

  private renderBackgroundAndBlurPasses() {
    const gl = this.gl;
    if (
      !gl ||
      !this.vao ||
      !this.bgProgram ||
      !this.blurProgram ||
      !this.bgRT ||
      !this.vBlurRT ||
      !this.hBlurRT ||
      !this.baseBgTex ||
      !this.ribbonsTex ||
      !this.artPrevTex ||
      !this.artCurrTex
    ) {
      return;
    }

    gl.bindVertexArray(this.vao);

    // Pass 1: Animated background + crossfaded artwork + panel drop shadows
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bgRT.framebuffer);
    gl.viewport(0, 0, this.bgRT.width, this.bgRT.height);
    gl.useProgram(this.bgProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.baseBgTex);
    gl.uniform1i(this.bgUniforms["u_baseBg"], 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ribbonsTex);
    gl.uniform1i(this.bgUniforms["u_ribbons"], 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.artPrevTex);
    gl.uniform1i(this.bgUniforms["u_artPrev"], 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.artCurrTex);
    gl.uniform1i(this.bgUniforms["u_artCurr"], 3);
    gl.uniform2f(
      this.bgUniforms["u_artPrevSize"],
      this.artPrevSize[0],
      this.artPrevSize[1],
    );
    gl.uniform2f(
      this.bgUniforms["u_artCurrSize"],
      this.artCurrSize[0],
      this.artCurrSize[1],
    );
    gl.uniform1f(this.bgUniforms["u_hasPrevArt"], this.hasPrevArt ? 1 : 0);
    gl.uniform1f(this.bgUniforms["u_hasCurrArt"], this.hasCurrArt ? 1 : 0);
    gl.uniform1f(this.bgUniforms["u_artMix"], this.artMix);
    gl.uniform1f(this.bgUniforms["u_time"], this.reducedMotion ? 0 : this.animTime);
    gl.uniform1f(this.bgUniforms["u_animStrength"], this.reducedMotion ? 0 : 1);
    const bgScaleX = this.bgRT.width / Math.max(1, this.cssWidth);
    this.uploadPanelUniforms(
      this.bgUniforms,
      this.bgRT.width,
      this.bgRT.height,
      bgScaleX || this.bgScale,
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Separable Gaussian blur weights (scaled to blur render target resolution)
    const blurRadius = Math.round(
      clamp(this.params.blur * this.blurScale, 0, MAX_BLUR_RADIUS),
    );
    const weights = computeGaussianWeights(blurRadius);

    // Pass 2: Vertical Gaussian blur
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.vBlurRT.framebuffer);
    gl.viewport(0, 0, this.vBlurRT.width, this.vBlurRT.height);
    gl.useProgram(this.blurProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgRT.texture);
    gl.uniform1i(this.blurUniforms["u_inputTex"], 0);
    gl.uniform2f(this.blurUniforms["u_direction"], 0.0, 1.0);
    gl.uniform2f(
      this.blurUniforms["u_texelSize"],
      1.0 / this.vBlurRT.width,
      1.0 / this.vBlurRT.height,
    );
    gl.uniform1i(this.blurUniforms["u_blurRadius"], blurRadius);
    gl.uniform1fv(this.blurUniforms["u_blurWeights[0]"], weights);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 3: Horizontal Gaussian blur
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hBlurRT.framebuffer);
    gl.viewport(0, 0, this.hBlurRT.width, this.hBlurRT.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.vBlurRT.texture);
    gl.uniform1i(this.blurUniforms["u_inputTex"], 0);
    gl.uniform2f(this.blurUniforms["u_direction"], 1.0, 0.0);
    gl.uniform2f(
      this.blurUniforms["u_texelSize"],
      1.0 / this.hBlurRT.width,
      1.0 / this.hBlurRT.height,
    );
    gl.uniform1i(this.blurUniforms["u_blurRadius"], blurRadius);
    gl.uniform1fv(this.blurUniforms["u_blurWeights[0]"], weights);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
  }

  private renderMainPass() {
    const gl = this.gl;
    if (
      !gl ||
      !this.vao ||
      !this.mainProgram ||
      !this.bgRT ||
      !this.hBlurRT
    ) {
      return;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.backWidth, this.backHeight);
    gl.useProgram(this.mainProgram);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgRT.texture);
    gl.uniform1i(this.mainUniforms["u_bg"], 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.hBlurRT.texture);
    gl.uniform1i(this.mainUniforms["u_blurredBg"], 1);

    this.uploadPanelUniforms(
      this.mainUniforms,
      this.backWidth,
      this.backHeight,
      this.dpr,
    );

    const surfaceRgb = hexToRgb(this.palette.surface);
    gl.uniform4f(
      this.mainUniforms["u_tint"],
      surfaceRgb.r / 255,
      surfaceRgb.g / 255,
      surfaceRgb.b / 255,
      0.22,
    );

    const refT = this.params.refraction / 100;
    const dispT = this.params.dispersion / 100;
    const glareT = this.params.glare / 100;

    gl.uniform1f(this.mainUniforms["u_refThickness"], 14.0 + refT * 28.0);
    gl.uniform1f(this.mainUniforms["u_refStrength"], refT * 0.11);
    gl.uniform1f(this.mainUniforms["u_refFactor"], 1.08 + refT * 0.68);
    gl.uniform1f(this.mainUniforms["u_refDispersion"], dispT);

    gl.uniform1f(this.mainUniforms["u_fresnelFactor"], 0.28 + 0.18 * glareT);
    gl.uniform1f(this.mainUniforms["u_fresnelRange"], 32.0);
    gl.uniform1f(this.mainUniforms["u_fresnelHardness"], 0.2);

    gl.uniform1f(this.mainUniforms["u_glareFactor"], glareT * 1.15);
    gl.uniform1f(this.mainUniforms["u_glareRange"], 30.0);
    gl.uniform1f(this.mainUniforms["u_glareHardness"], 0.2);
    gl.uniform1f(this.mainUniforms["u_glareConvergence"], 0.5);
    gl.uniform1f(this.mainUniforms["u_glareOppositeFactor"], 0.8);
    gl.uniform1f(this.mainUniforms["u_glareAngle"], this.glareAngleCurrent);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const gl = this.gl;
    if (gl) {
      deleteRenderTarget(gl, this.bgRT);
      deleteRenderTarget(gl, this.vBlurRT);
      deleteRenderTarget(gl, this.hBlurRT);
      if (this.baseBgTex) gl.deleteTexture(this.baseBgTex);
      if (this.ribbonsTex) gl.deleteTexture(this.ribbonsTex);
      if (this.artPrevTex) gl.deleteTexture(this.artPrevTex);
      if (this.artCurrTex) gl.deleteTexture(this.artCurrTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.bgProgram) gl.deleteProgram(this.bgProgram);
      if (this.blurProgram) gl.deleteProgram(this.blurProgram);
      if (this.mainProgram) gl.deleteProgram(this.mainProgram);
    }

    this.bgRT = null;
    this.vBlurRT = null;
    this.hBlurRT = null;
    this.baseBgTex = null;
    this.ribbonsTex = null;
    this.artPrevTex = null;
    this.artCurrTex = null;
    this.vbo = null;
    this.vao = null;
    this.bgProgram = null;
    this.blurProgram = null;
    this.mainProgram = null;
    this.gl = null;
  }
}
