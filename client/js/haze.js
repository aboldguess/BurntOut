// Ground-hugging dust haze. This replaces the stock three.js fog with one that
// is thick near the desert floor and thins out with height, glows toward the
// sun, and drifts in slow wisps. It is patched into the shader chunks, so every
// normal material in the game picks it up. Import this before building materials.
import * as THREE from 'three';

// Plain objects (not Vector4) on purpose: three.js clones vectors per material
// but shares plain objects, so changing these updates every material at once.
//   haze: x = floor height, y = thickness, z = time, w = 1 for drifting wisps
export const haze = { x: 0, y: 0, z: 0, w: 0 };
export const SUN_DIR = new THREE.Vector3(-0.6, 0.22, -0.75).normalize();

const NOISE = `
float hzHash(vec2 p){ p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float hzNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hzHash(i), hzHash(i+vec2(1.0,0.0)), f.x), mix(hzHash(i+vec2(0.0,1.0)), hzHash(i+vec2(1.0,1.0)), f.x), f.y); }
`;

const C = THREE.ShaderChunk;
C.fog_pars_vertex = C.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vHazePos;');
C.fog_vertex = C.fog_vertex.replace('vFogDepth = - mvPosition.z;',
  'vFogDepth = - mvPosition.z;\n\tvHazePos = transpose(mat3(viewMatrix)) * mvPosition.xyz + cameraPosition;');
C.fog_pars_fragment = C.fog_pars_fragment.replace('varying float vFogDepth;', `varying float vFogDepth;
	varying vec3 vHazePos;
	uniform vec4 haze;${NOISE}`);
C.fog_fragment = `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	vec3 hzCol = fogColor;
	if (haze.y > 0.0) {
		vec3 hzRay = vHazePos - cameraPosition;
		float hzDist = length(hzRay);
		const float HZ_H = 3.2;
		float ya = max(cameraPosition.y - haze.x, -2.0) / HZ_H, yb = max(vHazePos.y - haze.x, -4.0) / HZ_H;
		float dy = yb - ya;
		float integ = abs(dy) > 0.01 ? (exp(-ya) - exp(-yb)) / dy : exp(-ya);
		float n = 1.0;
		if (haze.w > 0.5) {
			vec2 q = vHazePos.xz * 0.028 + vec2(haze.z * 0.22, haze.z * 0.09);
			n = 0.35 + 1.3 * (hzNoise(q) * 0.65 + hzNoise(q * 2.7 + haze.z * 0.15) * 0.35);
		}
		float thick = 1.0 - exp(-haze.y * hzDist * integ * n);
		fogFactor = 1.0 - (1.0 - fogFactor) * (1.0 - min(thick, 0.86));
		float toSun = max(dot(hzRay / max(hzDist, 0.001), vec3(${SUN_DIR.x.toFixed(4)}, ${SUN_DIR.y.toFixed(4)}, ${SUN_DIR.z.toFixed(4)})), 0.0);
		hzCol = mix(fogColor, vec3(1.05, 0.60, 0.30), pow(toSun, 5.0) * 0.5);
	}
	gl_FragColor.rgb = mix( gl_FragColor.rgb, hzCol, fogFactor );
#endif
`;
for (const k of ['standard', 'physical', 'basic', 'lambert', 'phong', 'toon', 'points', 'sprite', 'matcap']) {
  if (THREE.ShaderLib[k]) THREE.ShaderLib[k].uniforms.haze = { value: haze };
}

// Sand snaking across the tarmac on the wind. Apply to the road material.
export function sandSnakes(material) {
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	#ifdef USE_FOG
	if (haze.w > 0.5) {
		vec2 w = vec2(vHazePos.x * 0.8 + vHazePos.z * 0.6, vHazePos.z * 0.8 - vHazePos.x * 0.6);
		float warp = hzNoise(w * 0.12 + haze.z * 0.3) * 3.0;
		float sn = hzNoise(vec2(w.x * 0.11 - haze.z * 1.6, w.y * 1.5 + warp));
		sn *= 0.45 + hzNoise(vec2(w.x * 0.5 - haze.z * 5.0, w.y * 2.6 + warp * 2.0));
		float amt = smoothstep(0.42, 0.95, sn) * smoothstep(140.0, 20.0, vFogDepth);
		diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.33, 0.19), amt * 0.24);
	}
	#endif`);
  };
  return material;
}

// Desert floor: broad colour drifts, wind ripples and grit, all from noise at
// world scale, so it never shows a repeating tile.
export function sandDetail(material) {
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	#ifdef USE_FOG
	{
		vec2 p = vHazePos.xz; float fade = smoothstep(130.0, 15.0, vFogDepth);
		float big = hzNoise(p * 0.021) * 0.6 + hzNoise(p * 0.085) * 0.4;
		float d = 0.80 + big * 0.36;
		if (haze.w > 0.5) {
			float warp = hzNoise(p * 0.16) * 5.0;
			float rip = sin(p.x * 2.1 + p.y * 1.2 + warp * 1.7) * 0.5 + 0.5;
			d *= mix(1.0, 0.90 + rip * rip * 0.16, fade * smoothstep(0.35, 0.7, big));
			d *= mix(1.0, 0.88 + hzNoise(p * 5.5) * 0.24, fade);
			d *= mix(1.0, 0.72 + 0.28 * smoothstep(0.12, 0.2, hzNoise(p * 1.7 + 7.0)), fade);
		} else d *= 0.92 + hzNoise(p * 1.9) * 0.16;
		diffuseColor.rgb *= d;
	}
	#endif`);
  };
  return material;
}

// Rock faces: sediment bands that wobble along the cliff, with darker cracks.
export function rockDetail(material) {
  material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
	#ifdef USE_FOG
	{
		vec3 p = vHazePos;
		float wob = hzNoise(p.xz * 0.05) * 3.0 + hzNoise(p.xz * 0.4) * 0.5;
		float band = hzNoise(vec2(p.y * 0.55 + wob, 3.0)) * 0.6 + hzNoise(vec2(p.y * 2.3 + wob * 2.0, 9.0)) * 0.4;
		vec3 tint = mix(vec3(0.62, 0.50, 0.46), vec3(1.28, 1.10, 0.92), smoothstep(0.2, 0.8, band));
		float grit = hzNoise(vec2(p.x + p.z, p.y * 1.4) * 1.3);
		diffuseColor.rgb *= tint * (0.82 + grit * 0.36);
	}
	#endif`);
  };
  return material;
}
