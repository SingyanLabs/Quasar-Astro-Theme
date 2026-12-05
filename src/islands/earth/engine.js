// 3D 地球渲染引擎（保留原版外层大气，融合精密天文轨道环、巡航卫星光点、星座星图、银河/晴空穹顶、环形山月球与洋流/灾害系统）
import { loadGsap } from '../../core/island-scheduler.js';

const TEXTURE_BASE = 'https://unpkg.com/three-globe@2.45.7/example/img';
const EONET_CACHE_KEY = 'quasar_earth_eonet_v1';
const EONET_TTL_MS = 6 * 60 * 60 * 1000;

const OCEAN_CURRENTS = [
  { name: 'Kuroshio', warm: 1, pts: [[14, 126], [20, 123], [26, 126], [31, 132], [35, 141], [38, 152], [40, 166], [42, 180]] },
  { name: 'NorthPacific', warm: 1, pts: [[42, 180], [43, -162], [42, -144], [38, -128]] },
  { name: 'California', warm: 0, pts: [[42, -126], [35, -124], [27, -118], [19, -112], [13, -108]] },
  { name: 'NorthEquatorialPac', warm: 1, pts: [[12, -108], [12, -135], [13, -165], [14, 165], [14, 138]] },
  { name: 'GulfStream', warm: 1, pts: [[24, -82], [29, -79], [35, -73], [39, -63], [43, -49], [48, -32], [54, -15], [61, 2]] },
  { name: 'Canary', warm: 0, pts: [[40, -12], [32, -14], [24, -18], [16, -21], [11, -24]] },
  { name: 'NorthEquatorialAtl', warm: 1, pts: [[11, -25], [12, -42], [15, -58], [19, -72]] },
  { name: 'Humboldt', warm: 0, pts: [[-44, -76], [-34, -74], [-22, -73], [-12, -79], [-4, -84]] },
  { name: 'Brazil', warm: 1, pts: [[-9, -34], [-18, -37], [-28, -44], [-36, -50]] },
  { name: 'Agulhas', warm: 1, pts: [[-18, 42], [-27, 35], [-34, 26], [-38, 18]] },
  { name: 'EastAustralian', warm: 1, pts: [[-16, 152], [-25, 155], [-34, 153], [-41, 149]] },
  { name: 'AntarcticCircumpolarA', warm: 0, pts: [[-54, -65], [-55, -20], [-53, 25], [-54, 75], [-56, 125], [-55, 170]] },
  { name: 'AntarcticCircumpolarB', warm: 0, pts: [[-56, 170], [-57, -145], [-56, -105], [-54, -65]] },
];

// 背景天球经典星座连线（球面方位角 [altDeg, azDeg]）
const CONSTELLATIONS = [
  // 北斗七星形态（左上深空）
  [[28, -58], [32, -46], [29, -36], [23, -29], [16, -27], [15, -17], [22, -16]],
  // 仙后座 W 形态（右上深空）
  [[34, 18], [26, 26], [30, 35], [22, 43], [28, 52]],
  // 猎户座腰带与轮廓（左下深空）
  [[-12, -46], [-18, -38], [-19, -33], [-20, -28], [-29, -24]],
  [[-12, -46], [-27, -42], [-20, -28]],
  // 天鹅座十字形态（右下深空）
  [[-14, 26], [-21, 35], [-29, 44]],
  [[-15, 42], [-21, 35], [-28, 28]],
];

function latLonToVec3(THREE, latDeg, lonDeg, radius) {
  const phi = (90 - latDeg) * (Math.PI / 180);
  const theta = (lonDeg + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

// 1. 昼夜双境穹顶（深色更饱满的银河星云带 / 浅色通透天蓝卷云晨光）
const nebulaVertexShader = `
  precision mediump float;
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const nebulaFragmentShader = `
  precision highp float;
  uniform float uTime;
  uniform float uIsLightMode;
  varying vec3 vDir;

  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = p * 2.04 + vec3(2.3, 5.1, 1.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 d = normalize(vDir);

    // 深色模式：更有层次的倾斜银河带与深蓝/靛紫/暖金银心星云
    float galPlane = abs(d.y * 0.84 - d.x * 0.44 + d.z * 0.31);
    float band = exp(-pow(galPlane / 0.32, 2.0));
    vec3 p = d * 2.5 + vec3(uTime * 0.002, 0.0, -uTime * 0.0015);
    float cloudA = fbm(p);
    float cloudB = fbm(p * 2.0 + vec3(cloudA * 1.35));
    float dustRift = smoothstep(0.48, 0.76, noise(d * 5.2 + vec3(4.1, 1.8, 2.9)));

    vec3 deepBlue = vec3(0.04, 0.11, 0.28);
    vec3 cosmicIndigo = vec3(0.12, 0.08, 0.30);
    vec3 tealMist = vec3(0.06, 0.22, 0.36);
    vec3 warmCore = vec3(0.28, 0.17, 0.24);

    vec3 neb = mix(deepBlue, cosmicIndigo, cloudA);
    neb = mix(neb, tealMist, smoothstep(0.42, 0.80, cloudB) * 0.62);
    float coreSpot = exp(-pow(length(d - normalize(vec3(0.45, 0.18, -0.87))) / 0.56, 2.0));
    neb += warmCore * coreSpot * cloudB * 0.82;

    float darkIntensity = band * (0.34 + 0.66 * cloudB) * (1.0 - dustRift * 0.48) + cloudA * 0.10;
    vec4 darkSky = vec4(neb * darkIntensity * 2.05, clamp(darkIntensity * 0.90, 0.0, 0.92));

    // 浅色模式：自然清透的晴空蓝雾 + 轻柔卷云 + 微暖晨光
    float skyGrad = smoothstep(-0.32, 0.62, d.y);
    vec3 horizonMist = vec3(0.93, 0.95, 0.98);
    vec3 ceruleanSky = vec3(0.75, 0.85, 0.97);
    vec3 warmSunMist = vec3(1.0, 0.94, 0.88);

    vec3 cirrusP = d * vec3(1.7, 3.4, 1.7) + vec3(uTime * 0.0028, 0.0, -uTime * 0.0018);
    float cA = fbm(cirrusP);
    float cB = fbm(cirrusP * 2.1 + vec3(cA * 1.05));
    float silkWisps = smoothstep(0.44, 0.76, cB) * smoothstep(-0.22, 0.42, d.y);

    float sunSpot = exp(-pow(length(d - normalize(vec3(0.52, 0.36, -0.77))) / 0.66, 2.0));
    vec3 dayBase = mix(horizonMist, ceruleanSky, skyGrad * 0.76);
    dayBase = mix(dayBase, warmSunMist, sunSpot * 0.42);
    dayBase = mix(dayBase, vec3(1.0, 1.0, 1.0), silkWisps * 0.54);

    float lightAlpha = clamp(0.40 + skyGrad * 0.30 + silkWisps * 0.20 + sunSpot * 0.12, 0.0, 0.78);
    vec4 lightSky = vec4(dayBase, lightAlpha);

    gl_FragColor = mix(darkSky, lightSky, uIsLightMode);
  }
`;

// 2. 精密天文经纬轨道环着色器（含沿轨道滑行的流光脉冲，深/浅色双适配）
const orbitRingVertexShader = `
  precision mediump float;
  attribute float aAngle;
  varying float vAngle;
  void main() {
    vAngle = aAngle;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const orbitRingFragmentShader = `
  precision mediump float;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uIsLightMode;
  varying float vAngle;

  void main() {
    // 沿轨道循环推进的纤细光弧 + 轻微刻度感
    float phase = fract(vAngle / 6.2831853 - uTime * uSpeed);
    float comet = smoothstep(0.65, 1.0, phase);
    float ticks = 0.82 + 0.18 * step(0.88, fract(vAngle * 11.459));

    vec3 darkBase = vec3(0.42, 0.68, 1.0);
    vec3 darkComet = vec3(0.88, 0.95, 1.0);
    vec3 lightBase = vec3(0.18, 0.34, 0.62);
    vec3 lightComet = vec3(0.01, 0.37, 0.98);

    vec3 col = mix(
      mix(darkBase, darkComet, comet),
      mix(lightBase, lightComet, comet),
      uIsLightMode
    );
    float baseAlpha = mix(0.13, 0.15, uIsLightMode) * ticks;
    float pulseAlpha = comet * mix(0.38, 0.32, uIsLightMode);
    gl_FragColor = vec4(col, baseAlpha + pulseAlpha);
  }
`;

// 3. 精密远景月球着色器（Worley 多尺度环形山浮雕法线 + Lommel-Seeliger 哑光月壤）
const moonVertexShader = `
  precision highp float;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;
  void main() {
    vLocalPos = normalize(position);
    vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const moonFragmentShader = `
  precision highp float;
  uniform vec3 uSunDirection;
  uniform vec3 uCameraPosition;
  uniform float uIsLightMode;
  varying vec3 vNormal;
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  vec3 hash33(vec3 p) {
    p = vec3(
      dot(p, vec3(127.1, 311.7, 74.7)),
      dot(p, vec3(269.5, 183.3, 246.1)),
      dot(p, vec3(113.5, 271.9, 124.6))
    );
    return fract(sin(p) * 43758.5453123);
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash33(i + vec3(0,0,0)).x;
    float n100 = hash33(i + vec3(1,0,0)).x;
    float n010 = hash33(i + vec3(0,1,0)).x;
    float n110 = hash33(i + vec3(1,1,0)).x;
    float n001 = hash33(i + vec3(0,0,1)).x;
    float n101 = hash33(i + vec3(1,0,1)).x;
    float n011 = hash33(i + vec3(0,1,1)).x;
    float n111 = hash33(i + vec3(1,1,1)).x;
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 2; i++) {
      v += a * noise(p);
      p = p * 2.12 + vec3(1.7, 3.1, 2.3);
      a *= 0.5;
    }
    return v;
  }

  vec2 craterField(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    float minD = 1.5;
    vec3 bestDiff = vec3(0.0);
    for (int z = -1; z <= 1; z++) {
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 nb = vec3(float(x), float(y), float(z));
          vec3 rnd = hash33(i + nb);
          vec3 diff = nb + (0.15 + 0.7 * rnd) - f;
          float d = length(diff);
          if (d < minD) { minD = d; bestDiff = diff; }
        }
      }
    }
    float bowl = smoothstep(0.0, 0.36, minD) - 1.0;
    float rim = exp(-pow((minD - 0.38) / 0.08, 2.0)) * 0.28;
    return vec2(bowl * 0.55 + rim, dot(bestDiff, vec3(0.577)));
  }

  void main() {
    vec3 p = normalize(vLocalPos);
    vec3 n = normalize(vNormal);
    vec3 viewDir = normalize(uCameraPosition - vWorldPos);

    vec2 cr = craterField(p * 3.8);
    float hC = cr.x * 0.54 + (fbm(p * 6.8 + vec3(4.2)) - 0.5) * 0.28;
    vec3 upA = abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tA = normalize(cross(upA, n));
    vec3 tB = cross(n, tA);
    vec3 bumpedN = normalize(n + (tA * cr.y + tB * (hC * 0.6)) * 0.85);

    float mariaMask = smoothstep(0.42, 0.62, fbm(p * 2.3 + vec3(0.8, -0.4, 1.1)));
    float microDust = fbm(p * 18.0);
    vec3 mariaCol = vec3(0.36, 0.38, 0.42);
    vec3 highlandCol = vec3(0.76, 0.77, 0.79);
    vec3 albedo = mix(mariaCol, highlandCol, mariaMask);
    albedo *= (0.88 + 0.22 * microDust + hC * 0.14);

    float ndl = max(dot(bumpedN, uSunDirection), 0.0);
    float rawNdl = dot(n, uSunDirection);
    float ndv = max(dot(n, viewDir), 0.05);
    float lommel = (ndl / (ndl + ndv + 0.12)) * 1.85;
    float terminator = smoothstep(-0.08, 0.16, rawNdl);
    float lit = mix(0.0, lommel, terminator);

    vec3 earthshine = vec3(0.04, 0.065, 0.11) * (1.0 - terminator);
    vec3 nightMoon = albedo * lit + albedo * earthshine;

    vec3 daySkyBlend = vec3(0.86, 0.91, 0.97);
    vec3 dayMoon = mix(daySkyBlend, albedo * (0.74 + lit * 0.42), 0.38 + 0.52 * terminator);
    vec3 finalCol = mix(nightMoon, dayMoon, uIsLightMode);

    float alpha = mix(0.98, 0.28 + 0.64 * terminator, uIsLightMode);
    gl_FragColor = vec4(finalCol, alpha);
  }
`;

// 4. 多光谱深空星空
const bgStarVertexShader = `
  precision mediump float;
  attribute float aSize;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aTemp;
  uniform float uTime;
  varying float vTwinkle;
  varying float vTemp;
  void main() {
    vTwinkle = 0.45 + 0.55 * sin(uTime * aSpeed + aPhase);
    vTemp = aTemp;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (0.48 + 0.52 * vTwinkle) * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const starFragmentShader = `
  precision mediump float;
  uniform float uIsLightMode;
  varying float vTwinkle;
  varying float vTemp;
  void main() {
    float vis = 1.0 - uIsLightMode;
    if (vis <= 0.02) discard;
    vec2 coord = gl_PointCoord - vec2(0.5);
    float dist = length(coord);
    if (dist > 0.5) discard;
    float core = smoothstep(0.20, 0.0, dist);
    float halo = smoothstep(0.50, 0.06, dist) * 0.58;
    float alpha = (core + halo) * (0.28 + 0.72 * vTwinkle) * vis;

    vec3 warmStar = vec3(1.0, 0.86, 0.68);
    vec3 whiteStar = vec3(0.97, 0.98, 1.0);
    vec3 coolStar = vec3(0.68, 0.84, 1.0);
    vec3 starColor = vTemp < 0.45
      ? mix(warmStar, whiteStar, vTemp / 0.45)
      : mix(whiteStar, coolStar, (vTemp - 0.45) / 0.55);

    gl_FragColor = vec4(starColor, clamp(alpha, 0.0, 1.0) * 0.94);
  }
`;

// 5. 地球本体着色器（浅色模式饱满丝绒哑光色彩，不发淡、不塑料反光）
const earthVertexShader = `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vLocalDir;
  void main() {
    vUv = uv;
    vLocalDir = normalize(position);
    vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const earthFragmentShader = `
  precision highp float;
  uniform sampler2D tDay;
  uniform sampler2D tNight;
  uniform sampler2D tSpecular;
  uniform vec3 uSunDirection;
  uniform vec3 uCameraPosition;
  uniform float uTime;
  uniform float uSaturation;
  uniform float uIsLightMode;
  uniform float uTexReady;
  uniform vec4 uThermalEvents[10];
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vLocalDir;

  float thermalHash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float thermalNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(thermalHash(i + vec3(0,0,0)), thermalHash(i + vec3(1,0,0)), f.x),
          mix(thermalHash(i + vec3(0,1,0)), thermalHash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(thermalHash(i + vec3(0,0,1)), thermalHash(i + vec3(1,0,1)), f.x),
          mix(thermalHash(i + vec3(0,1,1)), thermalHash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(uCameraPosition - vWorldPosition);
    vec3 localDir = normalize(vLocalDir);

    vec2 texel = vec2(0.00075, 0.0015);
    vec4 dayColor = texture2D(tDay, vUv);
    vec4 nightColor = texture2D(tNight, vUv);
    vec4 specColor = texture2D(tSpecular, vUv);

    vec3 rawDay = dayColor.rgb;
    float rawSpec = specColor.r;
    if (uTexReady < 0.999) {
      float cont = thermalNoise(localDir * 2.4 + vec3(1.2, 0.4, -0.8)) * 0.65
                 + thermalNoise(localDir * 5.2 + vec3(-2.1, 1.7, 0.9)) * 0.35;
      float pLand = smoothstep(0.50, 0.62, cont);
      float polar = smoothstep(0.76, 0.94, abs(localDir.y));
      vec3 pOcean = vec3(0.06, 0.21, 0.48);
      vec3 pContinent = mix(vec3(0.12, 0.31, 0.34), vec3(0.25, 0.38, 0.30), smoothstep(0.58, 0.78, cont));
      vec3 procDay = mix(pOcean, pContinent, pLand);
      procDay = mix(procDay, vec3(0.78, 0.87, 0.96), polar * 0.72);
      rawDay = mix(procDay, rawDay, uTexReady);
      rawSpec = mix(1.0 - pLand, rawSpec, uTexReady);
    }

    float lC = dot(rawDay, vec3(0.299, 0.587, 0.114));
    float lX = mix(lC, dot(texture2D(tDay, vUv + vec2(texel.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114)), uTexReady);
    float lY = mix(lC, dot(texture2D(tDay, vUv + vec2(0.0, texel.y)).rgb, vec3(0.299, 0.587, 0.114)), uTexReady);
    float waterMask = smoothstep(0.15, 0.55, rawSpec);
    float landMask = 1.0 - waterMask;

    vec3 upAxis = abs(normal.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tangent = normalize(cross(upAxis, normal));
    vec3 bitangent = cross(normal, tangent);
    vec3 bumpedNormal = normalize(normal + (tangent * (lC - lX) + bitangent * (lC - lY)) * 2.4 * landMask);

    float rawDot = dot(normal, uSunDirection);
    float reliefDot = dot(bumpedNormal, uSunDirection);
    float dayMix = smoothstep(-0.18, 0.16, rawDot);
    float reliefShade = mix(0.84, 1.16, clamp(reliefDot * 0.5 + 0.5, 0.0, 1.0));

    // 浅色模式 1:1 还原原版清透冷蓝调色，深色模式保留浮雕立体感
    vec3 origLightDay = clamp(rawDay * vec3(0.82, 0.94, 1.15), 0.0, 1.0);
    float origLuma = dot(origLightDay, vec3(0.299, 0.587, 0.114));
    origLightDay = mix(origLightDay, vec3(0.12, 0.28, 0.52) * origLuma * 1.4, 0.1);

    vec3 darkDay = clamp(rawDay * mix(vec3(0.92, 0.97, 1.06) * reliefShade, vec3(0.76, 0.92, 1.18), waterMask), 0.0, 1.0);
    float darkLuma = dot(darkDay, vec3(0.299, 0.587, 0.114));
    darkDay = mix(darkDay, vec3(0.07, 0.23, 0.49) * darkLuma * 1.42, 0.12 * waterMask + 0.05);

    vec3 gradedDay = mix(darkDay, origLightDay, uIsLightMode);

    float ndv = max(dot(normal, viewDir), 0.0);
    float innerHaze = pow(1.0 - ndv, 3.6);
    float sunFacing = smoothstep(-0.22, 0.35, rawDot);
    vec3 hazeTint = vec3(0.32, 0.62, 1.0);
    gradedDay = mix(gradedDay, hazeTint, innerHaze * 0.34 * sunFacing * (1.0 - uIsLightMode));

    float shimmer = 0.95 + 0.05 * sin(uTime * 1.3 + vUv.x * 180.0 + vUv.y * 100.0);
    vec3 cityLights = pow(max(nightColor.rgb, 0.0), vec3(0.9)) * vec3(2.8, 1.62, 0.72) * shimmer;
    vec3 darkEarthBase = gradedDay * vec3(0.055, 0.098, 0.195);
    vec3 lightModeShadow = gradedDay * 0.8;
    vec3 darkSide = mix(cityLights + darkEarthBase, lightModeShadow, uIsLightMode);

    vec3 finalColor = mix(darkSide, gradedDay, dayMix);

    // 三波段晨昏线瑞利散射
    float goldenBand = exp(-pow((rawDot - 0.02) / 0.10, 2.0));
    float crimsonBand = exp(-pow((rawDot + 0.05) / 0.09, 2.0));
    float indigoBand = exp(-pow((rawDot + 0.14) / 0.13, 2.0));
    vec3 rayleighTerminator =
      vec3(1.0, 0.52, 0.18) * goldenBand * 0.34 +
      vec3(0.88, 0.24, 0.14) * crimsonBand * 0.26 +
      vec3(0.16, 0.30, 0.78) * indigoBand * 0.22;
    finalColor += rayleighTerminator * (1.0 - uIsLightMode * 0.85);

    // 火山/野火有机地表热斑
    float nightVisibility = mix(1.0, 0.42, dayMix) * (1.0 - uIsLightMode * 0.65);
    for (int i = 0; i < 10; i++) {
      float meta = uThermalEvents[i].w;
      if (abs(meta) < 0.01) continue;
      vec3 center = normalize(uThermalEvents[i].xyz);
      float ang = acos(clamp(dot(localDir, center), -1.0, 1.0));
      float isVolcano = step(0.0, meta);
      float strength = abs(meta);
      float rad = mix(0.048, 0.026, isVolcano);
      if (ang < rad) {
        float organic = thermalNoise(localDir * 115.0 + vec3(uTime * 0.15, 0.0, -uTime * 0.12));
        float detail = thermalNoise(localDir * 240.0);
        float mask = smoothstep(rad, 0.004, ang) * smoothstep(0.32, 0.78, organic * 0.65 + detail * 0.35);
        float flicker = 0.85 + 0.15 * sin(uTime * 3.1 + float(i) * 2.3);
        vec3 lavaCol = vec3(1.0, 0.28, 0.06) * 2.2;
        vec3 fireCol = vec3(1.0, 0.52, 0.12) * 1.65;
        finalColor += mix(fireCol, lavaCol, isVolcano) * mask * strength * flicker * nightVisibility;
      }
    }

    // 海洋丝绒高光（浅色模式柔和哑光，彻底无塑料感）
    vec3 halfDir = normalize(uSunDirection + viewDir);
    float ndh = max(dot(normal, halfDir), 0.0);
    float tightSpec = pow(ndh, mix(58.0, 24.0, uIsLightMode)) * rawSpec * mix(1.05, 0.14, uIsLightMode);
    float broadSpec = pow(ndh, 14.0) * rawSpec * mix(0.26, 0.10, uIsLightMode);
    finalColor += (vec3(0.88, 0.94, 1.0) * tightSpec + vec3(0.28, 0.54, 0.94) * broadSpec) * dayMix;

    float fresnel = pow(1.0 - ndv, 5.0);
    finalColor += vec3(0.20, 0.52, 1.0) * fresnel * dayMix * 0.60;

    float gray = dot(finalColor, vec3(0.299, 0.587, 0.114));
    finalColor = mix(vec3(gray), finalColor, uSaturation);

    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

// 6. Pixel 风格气旋动态浮云层
const cloudVertexShader = `
  precision mediump float;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = normalize(position);
    vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const cloudFragmentShader = `
  precision highp float;
  uniform vec3 uSunDirection;
  uniform vec3 uCameraPosition;
  uniform float uTime;
  uniform float uIsLightMode;
  uniform vec4 uStorms[6];
  uniform vec4 uThermalEvents[10];
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying vec3 vLocalPos;

  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
          mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
          mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.54;
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = p * 2.08 + vec3(1.9, 7.4, 3.7);
      a *= 0.46;
    }
    return v;
  }

  void main() {
    vec3 origDir = normalize(vLocalPos);
    vec3 dir = origDir;
    float cycloneBoost = 0.0;
    float cycloneEyeCut = 0.0;
    float smokePlume = 0.0;

    for (int i = 0; i < 6; i++) {
      float strength = uStorms[i].w;
      if (strength <= 0.01) continue;
      vec3 center = normalize(uStorms[i].xyz);
      float angDist = acos(clamp(dot(dir, center), -1.0, 1.0));
      float radius = 0.26 * strength;
      if (angDist < radius) {
        float falloff = 1.0 - angDist / radius;
        float hemiSign = center.y >= 0.0 ? 1.0 : -1.0;
        float swirlAngle = hemiSign * (falloff * falloff * 6.4 + uTime * 1.05 * falloff);
        vec3 tangentA = normalize(cross(abs(center.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), center));
        vec3 tangentB = cross(center, tangentA);
        vec3 rel = dir - center * dot(dir, center);
        float tx = dot(rel, tangentA);
        float ty = dot(rel, tangentB);
        float cA = cos(swirlAngle);
        float sA = sin(swirlAngle);
        vec3 rotatedRel = tangentA * (tx * cA - ty * sA) + tangentB * (tx * sA + ty * cA);
        dir = normalize(center * dot(dir, center) + rotatedRel);

        float spiralTheta = atan(ty, tx);
        float rainband = 0.5 + 0.5 * sin(spiralTheta * 3.0 - hemiSign * (angDist * 32.0 - uTime * 1.6));
        float eye = smoothstep(0.026, 0.006, angDist);
        float wall = exp(-pow((angDist - 0.052) / 0.058, 2.0));
        cycloneBoost = max(cycloneBoost, (wall * 0.76 + falloff * (0.24 + 0.28 * rainband)) * strength);
        cycloneEyeCut = max(cycloneEyeCut, eye * 0.90 * strength);
      }
    }

    for (int i = 0; i < 10; i++) {
      float meta = uThermalEvents[i].w;
      if (abs(meta) < 0.01) continue;
      vec3 center = normalize(uThermalEvents[i].xyz);
      vec3 downwindCenter = normalize(center + vec3(-center.z, 0.08, center.x) * 0.045);
      float ang = acos(clamp(dot(origDir, downwindCenter), -1.0, 1.0));
      if (ang < 0.09) {
        float wisp = fbm(origDir * 24.0 + vec3(uTime * 0.04, 0.0, 0.0));
        smokePlume = max(smokePlume, smoothstep(0.09, 0.01, ang) * smoothstep(0.42, 0.75, wisp) * abs(meta) * 0.55);
      }
    }

    // 行星风带差异漂移（低纬信风西行、中纬西风东行）+ 肉眼可见的云团涌动
    float windShift = uTime * 0.032 * mix(-1.0, 1.15, smoothstep(0.18, 0.58, abs(dir.y)));
    float cw = cos(windShift);
    float sw = sin(windShift);
    vec3 windDir = vec3(dir.x * cw - dir.z * sw, dir.y, dir.x * sw + dir.z * cw);
    vec3 p = windDir * vec3(2.8, 4.1, 2.8);
    float t = uTime * 0.048;
    float qx = fbm(p + vec3(t, 0.0, 0.0));
    float qy = fbm(p + vec3(5.2, -t * 0.7, 1.3));
    vec3 q = vec3(qx, qy, qx * 0.6 + qy * 0.4);

    float macroClouds = fbm(p + 1.45 * q + vec3(1.7, 3.2, t * 0.5));
    float wisps = fbm(p * 2.25 + q * 1.35);
    float combined = macroClouds * 0.70 + wisps * 0.30 + cycloneBoost * 0.38;
    float density = smoothstep(0.51, 0.77, combined) * (1.0 - cycloneEyeCut);
    float totalAlphaBase = max(density, smokePlume);
    if (totalAlphaBase < 0.01) discard;

    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(uCameraPosition - vWorldPosition);
    float rawDot = dot(normal, uSunDirection);
    float dayMix = smoothstep(-0.14, 0.24, rawDot);
    float sunsetBand = exp(-pow((rawDot + 0.01) / 0.11, 2.0));

    vec3 dayCloud = vec3(0.97, 0.99, 1.0);
    vec3 sunsetCloud = vec3(1.0, 0.56, 0.30);
    vec3 nightCloud = mix(vec3(0.04, 0.07, 0.15), vec3(0.76, 0.80, 0.88), uIsLightMode);

    vec3 cloudColor = mix(nightCloud, dayCloud, dayMix);
    cloudColor = mix(cloudColor, sunsetCloud, sunsetBand * 0.48 * (1.0 - uIsLightMode * 0.82));

    vec3 smokeCol = mix(vec3(0.52, 0.32, 0.22), vec3(0.72, 0.64, 0.58), dayMix);
    cloudColor = mix(cloudColor, smokeCol, clamp(smokePlume * 1.4, 0.0, 0.75));

    float edgeFade = smoothstep(0.04, 0.36, max(dot(normal, viewDir), 0.0));
    float alpha = totalAlphaBase * mix(0.20, mix(0.62, 0.44, uIsLightMode), dayMix) * (0.45 + 0.55 * edgeFade);
    gl_FragColor = vec4(cloudColor, clamp(alpha, 0.0, 0.88));
  }
`;

// 7. 全球洋流动态流线着色器
const currentVertexShader = `
  precision mediump float;
  attribute float aProgress;
  attribute float aWarm;
  varying float vProgress;
  varying float vWarm;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  void main() {
    vProgress = aProgress;
    vWarm = aWarm;
    vNormal = normalize((modelMatrix * vec4(normalize(position), 0.0)).xyz);
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const currentFragmentShader = `
  precision mediump float;
  uniform float uTime;
  uniform vec3 uSunDirection;
  uniform vec3 uCameraPosition;
  uniform float uIsLightMode;
  varying float vProgress;
  varying float vWarm;
  varying vec3 vNormal;
  varying vec3 vWorldPos;

  void main() {
    float flow = fract(vProgress * 3.0 - uTime * 0.16);
    float pulse = smoothstep(0.0, 0.55, flow) * smoothstep(1.0, 0.72, flow);
    float endsFade = smoothstep(0.0, 0.12, vProgress) * smoothstep(1.0, 0.88, vProgress);

    vec3 viewDir = normalize(uCameraPosition - vWorldPos);
    float facing = smoothstep(0.05, 0.38, dot(normalize(vNormal), viewDir));
    float dayFactor = smoothstep(-0.35, 0.25, dot(normalize(vNormal), uSunDirection));

    vec3 coldCol = mix(vec3(0.25, 0.78, 1.0), vec3(0.14, 0.44, 0.76), uIsLightMode);
    vec3 warmCol = mix(vec3(1.0, 0.62, 0.34), vec3(0.84, 0.42, 0.22), uIsLightMode);
    vec3 col = mix(coldCol, warmCol, vWarm);

    float alpha = (0.10 + 0.58 * pulse) * endsFade * facing * mix(0.42, 0.82, dayFactor);
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col, alpha * mix(0.62, 0.52, uIsLightMode));
  }
`;

// 8. 远景微流星着色器
const meteorVertexShader = `
  precision mediump float;
  attribute float aTail;
  varying float vTail;
  void main() {
    vTail = aTail;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const meteorFragmentShader = `
  precision mediump float;
  uniform float uOpacity;
  varying float vTail;
  void main() {
    float a = pow(vTail, 2.2) * uOpacity;
    if (a < 0.01) discard;
    vec3 col = mix(vec3(0.55, 0.78, 1.0), vec3(1.0, 0.99, 0.96), vTail);
    gl_FragColor = vec4(col, a);
  }
`;

// 9. 原版外层大气着色器（保持 100% 原貌不变）
const atmosphereVertexShader = `
  precision mediump float;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  void main() {
    vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const atmosphereFragmentShader = `
  precision mediump float;
  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  uniform vec3 uSunDirection;
  uniform vec3 uCameraPosition;
  uniform float uSaturation;
  uniform float uIsLightMode;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 viewDir = normalize(uCameraPosition - vWorldPosition);
    float rim = 1.0 + dot(normal, viewDir);
    float glow = pow(max(rim, 0.0), 12.8) * 0.5;
    float sunBlend = smoothstep(-0.2, 0.25, dot(normal, uSunDirection));

    // 深色模式：100% 原版叠加辉光
    vec3 dayGlow = vec3(0.18, 0.52, 1.0) * glow * sunBlend * 4.0;
    vec3 nightGlow = vec3(0.02, 0.08, 0.22) * glow * (1.0 - sunBlend) * 0.35;
    vec3 darkGlow = dayGlow + nightGlow;
    float grayGlow = dot(darkGlow, vec3(0.299, 0.587, 0.114));
    darkGlow = mix(vec3(grayGlow), darkGlow, uSaturation);
    vec4 darkOut = vec4(darkGlow, (darkGlow.r + darkGlow.b) * 1.5);

    // 浅色模式：改用正常混合的清澈蔚蓝边缘光，彻底杜绝浅底相加溢出“发白”
    float lightRim = pow(max(rim, 0.0), 9.5);
    vec3 lightAzure = mix(vec3(0.16, 0.44, 0.88), vec3(0.06, 0.42, 0.98), sunBlend);
    float lightAlpha = clamp(lightRim * mix(0.22, 0.62, sunBlend), 0.0, 0.68);
    vec4 lightOut = vec4(lightAzure, lightAlpha);

    gl_FragColor = mix(darkOut, lightOut, uIsLightMode);
  }
`;

async function loadEarthTelemetry(signal) {
  let events = [];
  try {
    const res = await fetch('/earth-telemetry.json', { signal });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.events)) events = data.events;
    }
  } catch {}

  try {
    const cachedRaw = localStorage.getItem(EONET_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (Date.now() - (cached.ts || 0) < EONET_TTL_MS && Array.isArray(cached.events) && cached.events.length) {
        return cached.events;
      }
    }
  } catch {}

  try {
    const liveRes = await fetch(
      'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=24&category=severeStorms,wildfires,volcanoes',
      { signal }
    );
    if (liveRes.ok) {
      const liveJson = await liveRes.json();
      const parsed = [];
      for (const ev of liveJson?.events || []) {
        const cid = ev?.categories?.[0]?.id;
        const category = cid === 'severeStorms' ? 'storm' : cid === 'wildfires' ? 'wildfire' : cid === 'volcanoes' ? 'volcano' : null;
        if (!category) continue;
        const latest = ev?.geometry?.[ev.geometry.length - 1];
        const coords = latest?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const lon = Number(coords[0]);
        const lat = Number(coords[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const mag = Number(latest?.magnitudeValue || 0);
        const intensity = category === 'storm' ? Math.min(1.0, Math.max(0.55, mag > 0 ? mag / 110 : 0.82)) : 0.85;
        parsed.push({ id: ev.id, title: ev.title, category, lat, lon, intensity });
      }
      if (parsed.length) {
        try {
          localStorage.setItem(EONET_CACHE_KEY, JSON.stringify({ ts: Date.now(), events: parsed }));
        } catch {}
        return parsed;
      }
    }
  } catch {}

  return events;
}

const activeInstances = new WeakMap();
let cachedTextures = null;

export async function mountEarthInstance(container, externalSignal) {
  if (!container || externalSignal?.aborted) return () => {};

  if (activeInstances.has(container)) {
    activeInstances.get(container)?.();
    activeInstances.delete(container);
  }

  window._isEarthTexturesLoaded = false;
  if (typeof window._quasarAnimationSpeedMultiplier !== 'number') {
    window._quasarAnimationSpeedMultiplier = 1.0;
  }

  const yieldMain = () => new Promise((resolve) => setTimeout(resolve, 0));
  const THREE = await import('three');
  if (externalSignal?.aborted || !container.isConnected) return () => {};
  await yieldMain();
  if (externalSignal?.aborted || !container.isConnected) return () => {};

  const width = container.clientWidth || window.innerWidth || 300;
  const height = container.clientHeight || window.innerHeight || 300;

  const latConfig = parseFloat(container.dataset.lat || '51.4769');
  const lonConfig = parseFloat(container.dataset.lon || '0.0005');
  const isMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
  const satConfig = parseFloat(container.dataset.saturation || '0.88');
  const rawStarConfig = Math.max(25, parseInt(container.dataset.starcount || '58000', 10));
  const starConfig = isMobile ? Math.min(rawStarConfig, 6500) : rawStarConfig;

  const sunVec = new THREE.Vector3();
  let lastSunUpdate = 0;
  const getLiveSunDirection = (force = false) => {
    const nowMs = Date.now();
    if (!force && nowMs - lastSunUpdate < 1000) return sunVec;
    lastSunUpdate = nowMs;
    const now = new Date(nowMs);
    const declination = 21.5 * (Math.PI / 180);
    const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60 + now.getUTCSeconds() / 3600;
    const sunLon = (12 - utcHours) * 15 * (Math.PI / 180);
    return sunVec
      .set(
        Math.cos(declination) * Math.sin(sunLon),
        Math.sin(declination),
        Math.cos(declination) * Math.cos(sunLon)
      )
      .normalize();
  };

  let animationFrameId = null;
  let isElementVisible = true;
  let isDestroyed = false;
  let controls = null;
  let controlsLoading = false;
  let starChunkTimer = null;
  const telemetryAbort = new AbortController();

  const viewportObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        isElementVisible = entry.isIntersecting;
      });
    },
    { threshold: 0.02 }
  );
  viewportObserver.observe(container);

  const getRestCamZ = () => (window.matchMedia('(max-width: 768px), (pointer: coarse)').matches ? 255 : 200);
  const getStartCamZ = () => (window.matchMedia('(max-width: 768px), (pointer: coarse)').matches ? 275 : 218);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 2500);
  camera.position.set(0, 0, getRestCamZ());

  const renderer = new THREE.WebGLRenderer({
    alpha: true,
    antialias: !isMobile,
    powerPreference: 'high-performance',
    precision: 'highp',
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.0 : 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.618;
  container.appendChild(renderer.domElement);
  await yieldMain();
  if (externalSignal?.aborted || !container.isConnected) {
    renderer.dispose();
    return () => {};
  }

  const ensureControls = () => {
    if (controls || controlsLoading || isDestroyed) return;
    controlsLoading = true;
    import('three/examples/jsm/controls/OrbitControls.js')
      .then(({ OrbitControls }) => {
        if (isDestroyed) return;
        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;
        controls.enablePan = false;
        controls.enableZoom = false;
      })
      .catch(() => {
        controlsLoading = false;
      });
  };
  renderer.domElement.addEventListener('pointerenter', ensureControls, { once: true, passive: true });
  renderer.domElement.addEventListener('pointerdown', ensureControls, { once: true, passive: true });

  scene.add(new THREE.AmbientLight(0x040404));

  let dayTexLoaded = Boolean(cachedTextures && window._isEarthTexturesLoaded);
  const manager = new THREE.LoadingManager();
  manager.onLoad = () => {
    dayTexLoaded = true;
    window._isEarthTexturesLoaded = true;
  };

  const isMini = container.dataset.mini === 'true';
  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
  let dayMap, nightMap, specMap;
  if (cachedTextures) {
    dayMap = cachedTextures.dayMap;
    nightMap = cachedTextures.nightMap;
    specMap = cachedTextures.specMap;
    dayTexLoaded = true;
    window._isEarthTexturesLoaded = true;
  } else {
    const textureLoader = new THREE.TextureLoader(manager);
    textureLoader.setCrossOrigin('anonymous');
    dayMap = textureLoader.load(`${TEXTURE_BASE}/earth-blue-marble.jpg`, () => {
      dayTexLoaded = true;
    });
    nightMap = textureLoader.load(`${TEXTURE_BASE}/earth-night.jpg`);
    specMap = textureLoader.load(`${TEXTURE_BASE}/earth-water.png`);
    dayMap.anisotropy = maxAnisotropy;
    nightMap.anisotropy = maxAnisotropy;
    specMap.anisotropy = maxAnisotropy;
    cachedTextures = { dayMap, nightMap, specMap };
  }

  let isDegradedMode =
    document.documentElement.classList.contains('perf-degraded') ||
    document.getElementById('quasar-navbar-element')?.classList.contains('perf-degraded');

  const initialSun = getLiveSunDirection(true).clone();

  // 背景层 1：昼夜双境穹顶（深色银河星云 / 浅色晴空卷云）
  const nebulaGeo = new THREE.SphereGeometry(1250, 48, 32);
  const nebulaMat = new THREE.ShaderMaterial({
    vertexShader: nebulaVertexShader,
    fragmentShader: nebulaFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uIsLightMode: { value: 0.0 },
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });
  const nebulaSky = new THREE.Mesh(nebulaGeo, nebulaMat);
  nebulaSky.visible = false;

  // 背景层 2：天文经纬轨道环 + 巡航轨道卫星微光（深浅双模式皆具精密仪器美感）
  const orbitRingGeos = [];
  const orbitRingMats = [];
  const orbitsGroup = new THREE.Group();

  const buildOrbitRing = (radius, tiltX, tiltZ, speed) => {
    const segs = 180;
    const pos = new Float32Array((segs + 1) * 3);
    const angles = new Float32Array(segs + 1);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * radius;
      pos[i * 3 + 1] = 0;
      pos[i * 3 + 2] = Math.sin(a) * radius;
      angles[i] = a;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: orbitRingVertexShader,
      fragmentShader: orbitRingFragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: speed },
        uIsLightMode: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
    });
    orbitRingGeos.push(geo);
    orbitRingMats.push(mat);
    const ring = new THREE.Line(geo, mat);
    ring.rotation.set(tiltX, 0, tiltZ);
    orbitsGroup.add(ring);
    return ring;
  };

  buildOrbitRing(76, 0.42, -0.28, 0.035);
  buildOrbitRing(104, -0.56, 0.36, -0.022);
  orbitsGroup.visible = false;

  // 背景层 3：天球星座连线与亮星节点（深色星图 / 浅色极细工程星图线）
  const constellationGroup = new THREE.Group();
  const constellationLineMat = new THREE.LineBasicMaterial({
    color: 0x7cb0ff,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const constellationNodeMat = new THREE.PointsMaterial({
    color: 0xdbeafe,
    size: 3.4,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const constellationGeos = [];
  const nodePositions = [];

  for (const chain of CONSTELLATIONS) {
    const pts = chain.map(([alt, az]) => {
      const aRad = (alt * Math.PI) / 180;
      const zRad = (az * Math.PI) / 180;
      const r = 420;
      const v = new THREE.Vector3(
        r * Math.cos(aRad) * Math.sin(zRad),
        r * Math.sin(aRad),
        -r * Math.cos(aRad) * Math.cos(zRad)
      );
      nodePositions.push(v.x, v.y, v.z);
      return v;
    });
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    constellationGeos.push(g);
    constellationGroup.add(new THREE.Line(g, constellationLineMat));
  }
  const nodeGeo = new THREE.BufferGeometry();
  nodeGeo.setAttribute('position', new THREE.Float32BufferAttribute(nodePositions, 3));
  constellationGeos.push(nodeGeo);
  constellationGroup.add(new THREE.Points(nodeGeo, constellationNodeMat));
  constellationGroup.visible = false;

  // 背景层 4：高精度环形山远景月球
  const moonGeo = new THREE.SphereGeometry(7.2, isMobile ? 28 : 48, isMobile ? 28 : 48);
  const moonMat = new THREE.ShaderMaterial({
    vertexShader: moonVertexShader,
    fragmentShader: moonFragmentShader,
    uniforms: {
      uSunDirection: { value: initialSun.clone() },
      uCameraPosition: { value: camera.position },
      uIsLightMode: { value: 0.0 },
    },
    transparent: true,
  });
  const moon = new THREE.Mesh(moonGeo, moonMat);
  let moonOrbitAngle = 0.58;
  const updateMoonPosition = () => {
    const orbitR = 265;
    moon.position.set(
      Math.cos(moonOrbitAngle) * orbitR - 42,
      Math.sin(moonOrbitAngle) * 76 + 38,
      -Math.sin(moonOrbitAngle) * orbitR - 140
    );
  };
  updateMoonPosition();
  moon.visible = false;

  // 背景层 5：稀疏微流星
  const meteors = [];
  for (let i = 0; i < 3; i++) {
    const mGeo = new THREE.BufferGeometry();
    const mPos = new Float32Array(6);
    const mTail = new Float32Array([0, 1]);
    mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    mGeo.setAttribute('aTail', new THREE.BufferAttribute(mTail, 1));
    const mMat = new THREE.ShaderMaterial({
      vertexShader: meteorVertexShader,
      fragmentShader: meteorFragmentShader,
      uniforms: { uOpacity: { value: 0 } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mLine = new THREE.Line(mGeo, mMat);
    mLine.visible = !isDegradedMode;
    scene.add(mLine);
    meteors.push({
      line: mLine,
      geo: mGeo,
      mat: mMat,
      origin: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      age: -i * 4.5 - 2.0,
      duration: 1.4,
      cooldown: 6 + i * 3.5,
      length: 34,
    });
  }

  const respawnMeteor = (m) => {
    const x = (Math.random() - 0.5) * 620;
    const y = 90 + Math.random() * 220;
    const z = -260 - Math.random() * 280;
    m.origin.set(x, y, z);
    m.dir.set(-0.65 - Math.random() * 0.4, -0.45 - Math.random() * 0.3, (Math.random() - 0.5) * 0.2).normalize();
    m.age = 0;
    m.duration = 1.1 + Math.random() * 0.7;
    m.cooldown = 5.5 + Math.random() * 7.5;
    m.length = 26 + Math.random() * 26;
  };

  // 背景层 6：多光谱深空星空
  const starsGeometry = new THREE.BufferGeometry();
  const starPositions = new Float32Array(starConfig * 3);
  const starSizes = new Float32Array(starConfig);
  const starPhases = new Float32Array(starConfig);
  const starSpeeds = new Float32Array(starConfig);
  const starTemps = new Float32Array(starConfig);

  const posAttr = new THREE.BufferAttribute(starPositions, 3);
  const sizeAttr = new THREE.BufferAttribute(starSizes, 1);
  const phaseAttr = new THREE.BufferAttribute(starPhases, 1);
  const speedAttr = new THREE.BufferAttribute(starSpeeds, 1);
  const tempAttr = new THREE.BufferAttribute(starTemps, 1);

  starsGeometry.setAttribute('position', posAttr);
  starsGeometry.setAttribute('aSize', sizeAttr);
  starsGeometry.setAttribute('aPhase', phaseAttr);
  starsGeometry.setAttribute('aSpeed', speedAttr);
  starsGeometry.setAttribute('aTemp', tempAttr);

  const fillStarRange = (start, end) => {
    for (let i = start; i < end; i++) {
      const theta = Math.random() * 2.0 * Math.PI;
      const phi = Math.acos(2.0 * Math.random() - 1.0);
      const r = 280 + Math.random() * 670;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      starPositions[i * 3 + 2] = r * Math.cos(phi);
      starSizes[i] = Math.random() < 0.11 ? 4.4 + Math.random() * 5.6 : 0.75 + Math.random() * 2.1;
      starPhases[i] = Math.random() * 6.28;
      starSpeeds[i] = 0.5 + Math.random() * 2.3;
      starTemps[i] = Math.random();
    }
  };

  const initialStarBatch = Math.min(starConfig, isMobile ? 1500 : 4000);
  fillStarRange(0, initialStarBatch);
  let populatedStars = initialStarBatch;

  const syncStarDrawRange = () => {
    const cap = isDegradedMode ? Math.min(starConfig, 4000) : starConfig;
    starsGeometry.setDrawRange(0, Math.min(populatedStars, cap));
  };
  syncStarDrawRange();

  const scheduleNextStarChunk = () => {
    if (isDestroyed || populatedStars >= starConfig) return;
    const runChunk = () => {
      if (isDestroyed || populatedStars >= starConfig) return;
      const nextEnd = Math.min(populatedStars + 6000, starConfig);
      fillStarRange(populatedStars, nextEnd);
      populatedStars = nextEnd;
      posAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      phaseAttr.needsUpdate = true;
      speedAttr.needsUpdate = true;
      tempAttr.needsUpdate = true;
      syncStarDrawRange();
      if (populatedStars < starConfig) scheduleNextStarChunk();
    };
    if (typeof window.requestIdleCallback === 'function') {
      starChunkTimer = window.requestIdleCallback(runChunk, { timeout: 250 });
    } else {
      starChunkTimer = window.setTimeout(runChunk, 16);
    }
  };
  if (populatedStars < starConfig) scheduleNextStarChunk();

  const starsMaterial = new THREE.ShaderMaterial({
    vertexShader: bgStarVertexShader,
    fragmentShader: starFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uIsLightMode: { value: 0.0 },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  scene.add(new THREE.Points(starsGeometry, starsMaterial));

  // 行星主群组
  const planetGroup = new THREE.Group();
  scene.add(planetGroup);

  const stormUniforms = Array.from({ length: 6 }, () => new THREE.Vector4(0, 1, 0, 0));
  const thermalUniforms = Array.from({ length: 10 }, () => new THREE.Vector4(0, 1, 0, 0));

  const globeGeo = new THREE.SphereGeometry(51, isMini ? 36 : isMobile ? 48 : 72, isMini ? 36 : isMobile ? 48 : 72);
  const globeMaterial = new THREE.ShaderMaterial({
    vertexShader: earthVertexShader,
    fragmentShader: earthFragmentShader,
    uniforms: {
      tDay: { value: dayMap },
      tNight: { value: nightMap },
      tSpecular: { value: specMap },
      uSunDirection: { value: initialSun.clone() },
      uCameraPosition: { value: camera.position },
      uTime: { value: 0 },
      uSaturation: { value: satConfig },
      uIsLightMode: { value: 0.0 },
      uTexReady: { value: dayTexLoaded ? 1.0 : 0.0 },
      uThermalEvents: { value: thermalUniforms },
    },
  });
  const globe = new THREE.Mesh(globeGeo, globeMaterial);
  planetGroup.add(globe);

  // 全球主要洋流流动线组
  const currentMaterial = new THREE.ShaderMaterial({
    vertexShader: currentVertexShader,
    fragmentShader: currentFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uSunDirection: { value: initialSun.clone() },
      uCameraPosition: { value: camera.position },
      uIsLightMode: { value: 0.0 },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const currentGeos = [];
  const currentsGroup = new THREE.Group();
  for (const stream of OCEAN_CURRENTS) {
    const controlPts = stream.pts.map(([la, lo]) => latLonToVec3(THREE, la, lo, 51.24));
    const curve = new THREE.CatmullRomCurve3(controlPts, false, 'centripetal');
    const samples = 48;
    const positions = new Float32Array((samples + 1) * 3);
    const progress = new Float32Array(samples + 1);
    const warmAttr = new Float32Array(samples + 1);

    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const pt = curve.getPoint(t).normalize().multiplyScalar(51.24);
      positions[i * 3] = pt.x;
      positions[i * 3 + 1] = pt.y;
      positions[i * 3 + 2] = pt.z;
      progress[i] = t;
      warmAttr[i] = stream.warm;
    }

    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    lineGeo.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));
    lineGeo.setAttribute('aWarm', new THREE.BufferAttribute(warmAttr, 1));
    currentGeos.push(lineGeo);
    currentsGroup.add(new THREE.Line(lineGeo, currentMaterial));
  }
  currentsGroup.visible = false;

  // 气旋动态浮云层
  const cloudGeo = new THREE.SphereGeometry(51.52, isMobile ? 40 : 64, isMobile ? 40 : 64);
  const cloudMaterial = new THREE.ShaderMaterial({
    vertexShader: cloudVertexShader,
    fragmentShader: cloudFragmentShader,
    uniforms: {
      uSunDirection: { value: initialSun.clone() },
      uCameraPosition: { value: camera.position },
      uTime: { value: 0 },
      uIsLightMode: { value: 0.0 },
      uStorms: { value: stormUniforms },
      uThermalEvents: { value: thermalUniforms },
    },
    transparent: true,
    depthWrite: false,
  });
  const clouds = new THREE.Mesh(cloudGeo, cloudMaterial);
  clouds.visible = false;

  // 原版外层大气壳（保持 100% 原貌）
  const atmosGeo = new THREE.SphereGeometry(54.8, isMini ? 32 : isMobile ? 40 : 64, isMini ? 32 : isMobile ? 40 : 64);
  const atmosphereMaterial = new THREE.ShaderMaterial({
    vertexShader: atmosphereVertexShader,
    fragmentShader: atmosphereFragmentShader,
    uniforms: {
      uSunDirection: { value: initialSun.clone() },
      uCameraPosition: { value: camera.position },
      uSaturation: { value: satConfig },
      uIsLightMode: { value: 0.0 },
    },
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    transparent: true,
  });
  const atmosphere = new THREE.Mesh(atmosGeo, atmosphereMaterial);
  scene.add(atmosphere);

  const lat = latConfig * (Math.PI / 180);
  const lon = lonConfig * (Math.PI / 180);
  planetGroup.rotation.set(lat * 0.48, -lon - Math.PI / 2 + 0.28, 0);

  const scaleTargets = [planetGroup.scale, atmosphere.scale, orbitsGroup.scale];
  const posTargets = [planetGroup.position, atmosphere.position, orbitsGroup.position];
  const setEntranceStartPose = () => {
    scaleTargets.forEach((s) => s.set(0.86, 0.86, 0.86));
    posTargets.forEach((p) => p.set(0, -10, 0));
    camera.position.set(0, -5, getStartCamZ());
  };

  let cachedGsap = null;
  if (!isMini) {
    loadGsap(false).then(({ gsap }) => { cachedGsap = gsap || null; }).catch(() => {});
  }

  let entrancePlayed = false;
  const playEarthEntrance = (duration = 1.45) => {
    if (isMini || isDestroyed || entrancePlayed) return;
    entrancePlayed = true;
    const targetZ = getRestCamZ();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scaleTargets.forEach((s) => s.set(1.0, 1.0, 1.0));
      posTargets.forEach((p) => p.set(0, 0, 0));
      camera.position.set(0, 0, targetZ);
      return;
    }

    const effDuration = isDegradedMode ? 0.95 : duration;
    if (isDegradedMode) {
      scaleTargets.forEach((s) => s.set(0.92, 0.92, 0.92));
      posTargets.forEach((p) => p.set(0, -5, 0));
      camera.position.set(0, 0, targetZ + 12);
    } else {
      setEntranceStartPose();
    }

    const targetRotY = planetGroup.rotation.y;
    planetGroup.rotation.y = targetRotY - (isDegradedMode ? 0.12 : 0.22);

    const runWithGsap = (gsap) => {
      if (isDestroyed) return;
      if (gsap) {
        gsap.killTweensOf([...scaleTargets, ...posTargets, camera.position, planetGroup.rotation]);
        gsap.to(scaleTargets, { x: 1.0, y: 1.0, z: 1.0, duration: effDuration, ease: isDegradedMode ? 'power3.out' : 'expo.out' });
        gsap.to(posTargets, { y: 0, duration: effDuration, ease: isDegradedMode ? 'power3.out' : 'expo.out' });
        gsap.to(camera.position, { x: 0, y: 0, z: targetZ, duration: effDuration * 0.94, ease: isDegradedMode ? 'power3.out' : 'expo.out' });
        gsap.to(planetGroup.rotation, { y: targetRotY, duration: effDuration * 1.08, ease: 'power3.out' });
      } else {
        scaleTargets.forEach((s) => s.set(1.0, 1.0, 1.0));
        posTargets.forEach((p) => p.set(0, 0, 0));
        camera.position.set(0, 0, targetZ);
        planetGroup.rotation.y = targetRotY;
      }
    };

    if (cachedGsap) runWithGsap(cachedGsap);
    else loadGsap(false).then(({ gsap }) => runWithGsap(gsap));
  };

  const onIntroComplete = () => playEarthEntrance(1.45);

  if (isMini) {
    scaleTargets.forEach((s) => s.set(1.0, 1.0, 1.0));
  } else {
    const introOverlay = document.getElementById('intro-container');
    const isIntroActive = Boolean(introOverlay && introOverlay.style.display !== 'none' && !window._introHasPlayed && !window.__quasarIntroRevealed);
    if (isIntroActive) {
      setEntranceStartPose();
      window.addEventListener('intro-reveal', onIntroComplete, { once: true });
      window.addEventListener('intro-complete', onIntroComplete, { once: true });
    } else {
      playEarthEntrance(1.35);
    }
  }

  const applyTelemetryEvents = (events) => {
    if (isDestroyed || !Array.isArray(events) || !events.length) return;
    let stormIdx = 0;
    let thermalIdx = 0;

    for (const ev of events) {
      const u = latLonToVec3(THREE, ev.lat, ev.lon, 1.0);
      if (ev.category === 'storm' && stormIdx < 6) {
        stormUniforms[stormIdx].set(u.x, u.y, u.z, ev.intensity || 0.85);
        stormIdx++;
      } else if ((ev.category === 'volcano' || ev.category === 'wildfire') && thermalIdx < 10) {
        const signed = ev.category === 'volcano' ? (ev.intensity || 0.85) : -(ev.intensity || 0.78);
        thermalUniforms[thermalIdx].set(u.x, u.y, u.z, signed);
        thermalIdx++;
      }
    }
  };

  // 错峰分帧挂载重型着色器层（首帧仅编译地球与大气，错开 WebGL 编译尖峰以降低 TBT）
  const stageTimers = [];
  const scheduleStage = (delayMs, fn) => {
    const id = window.setTimeout(() => {
      if (isDestroyed) return;
      requestAnimationFrame(() => {
        if (!isDestroyed) fn();
      });
    }, delayMs);
    stageTimers.push(id);
  };

  if (!isMini) {
    // 每次仅触发一个重型着色器编译，避免多着色器连续卡死主线程
    scheduleStage(320, () => {
      if (!planetGroup.children.includes(clouds)) planetGroup.add(clouds);
      clouds.visible = !isDegradedMode;
    });

    scheduleStage(720, () => {
      if (!planetGroup.children.includes(currentsGroup)) planetGroup.add(currentsGroup);
      if (!scene.children.includes(orbitsGroup)) scene.add(orbitsGroup);
      if (!scene.children.includes(constellationGroup)) scene.add(constellationGroup);
      currentsGroup.visible = !isDegradedMode;
      orbitsGroup.visible = !isDegradedMode;
      constellationGroup.visible = !isDegradedMode;
    });

    scheduleStage(1120, () => {
      if (!scene.children.includes(nebulaSky)) scene.add(nebulaSky);
      nebulaSky.visible = !isDegradedMode;
    });

    scheduleStage(1520, () => {
      if (!scene.children.includes(moon)) scene.add(moon);
      moon.visible = true;
      loadEarthTelemetry(telemetryAbort.signal).then(applyTelemetryEvents).catch(() => {});
    });
  }

  if (isDegradedMode) {
    window._quasarAnimationSpeedMultiplier = 0.78;
    renderer.setPixelRatio(1.0);
    syncStarDrawRange();
  }

  const syncConstellationTheme = (light) => {
    constellationLineMat.color.setHex(light ? 0x3b66a8 : 0x7cb0ff);
    constellationLineMat.opacity = light ? 0.18 : 0.24;
    constellationNodeMat.color.setHex(light ? 0x1d4ed8 : 0xdbeafe);
    constellationNodeMat.opacity = light ? 0.42 : 0.76;
  };

  // 浅色模式居中饱满哑光参数（色彩饱和自然、绝无塑料反光）
  let isLightNow = document.documentElement.classList.contains('light-mode');
  syncConstellationTheme(isLightNow);
  if (isLightNow) {
    globeMaterial.uniforms.uSaturation.value = 1.32;
    atmosphereMaterial.uniforms.uSaturation.value = 1.0618;
    atmosphereMaterial.uniforms.uIsLightMode.value = 1.0;
    atmosphereMaterial.blending = THREE.NormalBlending;
    atmosphereMaterial.needsUpdate = true;
    globeMaterial.uniforms.uIsLightMode.value = 1.0;
    cloudMaterial.uniforms.uIsLightMode.value = 1.0;
    currentMaterial.uniforms.uIsLightMode.value = 1.0;
    nebulaMat.uniforms.uIsLightMode.value = 1.0;
    moonMat.uniforms.uIsLightMode.value = 1.0;
    starsMaterial.uniforms.uIsLightMode.value = 1.0;
    orbitRingMats.forEach((m) => { m.uniforms.uIsLightMode.value = 1.0; });
    renderer.toneMappingExposure = 1.34;
  }

  const clock = new THREE.Clock();
  let lastElapsed = 0;

  function animate() {
    if (isDestroyed) return;
    animationFrameId = requestAnimationFrame(animate);
    if (!isElementVisible || document.hidden) return;

    const speedMult = window._quasarAnimationSpeedMultiplier || 1.0;

    const elapsed = clock.getElapsedTime();
    const dt = Math.min(elapsed - lastElapsed, 0.05);
    lastElapsed = elapsed;

    planetGroup.rotation.y += 0.0002 * speedMult;
    moonOrbitAngle += 0.000035 * speedMult;
    moon.rotation.y += 0.00012 * speedMult;
    updateMoonPosition();

    if (clouds.visible) {
      clouds.rotation.y += 0.00032 * speedMult;
      cloudMaterial.uniforms.uTime.value = elapsed;
    }
    if (currentsGroup.visible) {
      currentMaterial.uniforms.uTime.value = elapsed;
    }
    if (orbitsGroup.visible) {
      orbitsGroup.rotation.y += 0.00008 * speedMult;
      orbitRingMats.forEach((m) => { m.uniforms.uTime.value = elapsed; });
    }
    if (constellationGroup.visible) {
      constellationGroup.rotation.y += 0.000015 * speedMult;
    }
    if (nebulaSky.visible) {
      nebulaMat.uniforms.uTime.value = elapsed;
      nebulaSky.rotation.y += 0.000018 * speedMult;
    }

    if (!isDegradedMode && !isLightNow) {
      for (const m of meteors) {
        m.age += dt;
        if (m.age < 0) {
          m.mat.uniforms.uOpacity.value = 0;
          continue;
        }
        if (m.age > m.duration) {
          m.mat.uniforms.uOpacity.value = 0;
          if (m.age > m.duration + m.cooldown) respawnMeteor(m);
          continue;
        }
        const t = m.age / m.duration;
        const travel = t * 185;
        const headX = m.origin.x + m.dir.x * travel;
        const headY = m.origin.y + m.dir.y * travel;
        const headZ = m.origin.z + m.dir.z * travel;
        const tailLen = m.length * Math.sin(t * Math.PI);
        const posArr = m.geo.attributes.position.array;
        posArr[0] = headX - m.dir.x * tailLen;
        posArr[1] = headY - m.dir.y * tailLen;
        posArr[2] = headZ - m.dir.z * tailLen;
        posArr[3] = headX;
        posArr[4] = headY;
        posArr[5] = headZ;
        m.geo.attributes.position.needsUpdate = true;
        m.mat.uniforms.uOpacity.value = Math.sin(t * Math.PI) * 0.42;
      }
    } else {
      for (const m of meteors) m.mat.uniforms.uOpacity.value = 0;
    }

    starsMaterial.uniforms.uTime.value = elapsed;
    globeMaterial.uniforms.uTime.value = elapsed;
    if (dayTexLoaded && globeMaterial.uniforms.uTexReady.value < 1.0) {
      globeMaterial.uniforms.uTexReady.value = Math.min(1.0, globeMaterial.uniforms.uTexReady.value + 0.045);
    }

    const currentSunDir = getLiveSunDirection();
    globeMaterial.uniforms.uSunDirection.value.copy(currentSunDir);
    cloudMaterial.uniforms.uSunDirection.value.copy(currentSunDir);
    currentMaterial.uniforms.uSunDirection.value.copy(currentSunDir);
    moonMat.uniforms.uSunDirection.value.copy(currentSunDir);
    atmosphereMaterial.uniforms.uSunDirection.value.copy(currentSunDir);

    globeMaterial.uniforms.uCameraPosition.value.copy(camera.position);
    cloudMaterial.uniforms.uCameraPosition.value.copy(camera.position);
    currentMaterial.uniforms.uCameraPosition.value.copy(camera.position);
    moonMat.uniforms.uCameraPosition.value.copy(camera.position);
    atmosphereMaterial.uniforms.uCameraPosition.value.copy(camera.position);

    if (controls) controls.update();
    renderer.render(scene, camera);
  }
  animate();

  const onQualityChange = (e) => {
    const low = e.detail?.mode === 'low';
    isDegradedMode = low;
    window._quasarAnimationSpeedMultiplier = low ? 0.78 : 1.0;
    renderer.setPixelRatio(low ? 1.0 : Math.min(window.devicePixelRatio || 1, isMobile ? 1.0 : 1.5));
    clouds.visible = !low;
    currentsGroup.visible = !low;
    orbitsGroup.visible = !low;
    constellationGroup.visible = !low;
    nebulaSky.visible = !low;
    meteors.forEach((m) => { m.line.visible = !low; });
    syncStarDrawRange();
  };
  window.addEventListener('earth-quality-engine', onQualityChange);

  let lastMobileState = isMobile;
  const handleResize = () => {
    if (!container || isDestroyed) return;
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    if (!w || !h) return;
    const nowMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
    if (nowMobile !== lastMobileState) {
      lastMobileState = nowMobile;
      camera.position.setLength(getRestCamZ());
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', handleResize, { passive: true });

  const themeObserver = new MutationObserver(() => {
    isLightNow = document.documentElement.classList.contains('light-mode');
    syncConstellationTheme(isLightNow);
    const targetGlobeSat = isLightNow ? 1.32 : satConfig;
    const targetAtmosSat = isLightNow ? 1.0618 : satConfig;
    const targetExp = isLightNow ? 1.34 : 1.618;
    const targetLightMode = isLightNow ? 1.0 : 0.0;
    atmosphereMaterial.blending = isLightNow ? THREE.NormalBlending : THREE.AdditiveBlending;
    atmosphereMaterial.needsUpdate = true;

    if (window.gsap) {
      window.gsap.to(globeMaterial.uniforms.uSaturation, { value: targetGlobeSat, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(atmosphereMaterial.uniforms.uSaturation, { value: targetAtmosSat, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(renderer, { toneMappingExposure: targetExp, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(globeMaterial.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(atmosphereMaterial.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(cloudMaterial.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(currentMaterial.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(nebulaMat.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(moonMat.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      window.gsap.to(starsMaterial.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      orbitRingMats.forEach((m) => {
        window.gsap.to(m.uniforms.uIsLightMode, { value: targetLightMode, duration: 1.2, ease: 'power2.inOut' });
      });
    } else {
      globeMaterial.uniforms.uSaturation.value = targetGlobeSat;
      atmosphereMaterial.uniforms.uSaturation.value = targetAtmosSat;
      globeMaterial.uniforms.uIsLightMode.value = targetLightMode;
      atmosphereMaterial.uniforms.uIsLightMode.value = targetLightMode;
      cloudMaterial.uniforms.uIsLightMode.value = targetLightMode;
      currentMaterial.uniforms.uIsLightMode.value = targetLightMode;
      nebulaMat.uniforms.uIsLightMode.value = targetLightMode;
      moonMat.uniforms.uIsLightMode.value = targetLightMode;
      starsMaterial.uniforms.uIsLightMode.value = targetLightMode;
      orbitRingMats.forEach((m) => { m.uniforms.uIsLightMode.value = targetLightMode; });
      renderer.toneMappingExposure = targetExp;
    }
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  const destroy = () => {
    if (isDestroyed) return;
    isDestroyed = true;
    stageTimers.forEach((id) => clearTimeout(id));
    telemetryAbort.abort();
    if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
    if (starChunkTimer !== null) {
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(starChunkTimer);
      else clearTimeout(starChunkTimer);
    }
    renderer.domElement.removeEventListener('pointerenter', ensureControls);
    renderer.domElement.removeEventListener('pointerdown', ensureControls);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('earth-quality-engine', onQualityChange);
    window.removeEventListener('intro-reveal', onIntroComplete);
    window.removeEventListener('intro-complete', onIntroComplete);
    viewportObserver.disconnect();
    themeObserver.disconnect();
    if (controls) controls.dispose();
    nebulaGeo.dispose();
    nebulaMat.dispose();
    orbitRingGeos.forEach((g) => g.dispose());
    orbitRingMats.forEach((m) => m.dispose());
    constellationGeos.forEach((g) => g.dispose());
    constellationLineMat.dispose();
    constellationNodeMat.dispose();
    moonGeo.dispose();
    moonMat.dispose();
    meteors.forEach((m) => { m.geo.dispose(); m.mat.dispose(); });
    starsGeometry.dispose();
    starsMaterial.dispose();
    globeGeo.dispose();
    globeMaterial.dispose();
    cloudGeo.dispose();
    cloudMaterial.dispose();
    currentGeos.forEach((g) => g.dispose());
    currentMaterial.dispose();
    atmosGeo.dispose();
    atmosphereMaterial.dispose();
    renderer.dispose();
    if (renderer.domElement && container.contains(renderer.domElement)) {
      container.removeChild(renderer.domElement);
    }
    activeInstances.delete(container);
  };

  activeInstances.set(container, destroy);
  if (container.id === 'earth-container') {
    window._destroyEarthInstance = destroy;
  }
  return destroy;
}
