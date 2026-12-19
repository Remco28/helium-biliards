import * as THREE from 'three';

/**
 * Single source of truth converting between right-handed SI Physics coordinates
 * and right-handed Three.js world coordinates.
 *
 * Physics:  +x = head→foot (length), +y = left (width), +z = up (vertical)
 * Three.js: +x = head→foot (length), +y = up (vertical), +z = -y_phys (right)
 *
 * Cross-product check: (1,0,0) × (0,0,-1) = (0,1,0) — exact right-handed match.
 */
export function physToThree(x: number, y: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(x, z, -y);
}

export function physArrToThree(v: [number, number, number], target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(v[0], v[2], -v[1]);
}
