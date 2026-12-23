// Original procedural models: the blaster and the drones.
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.188.0/+esm';

const mat = (color, roughness = .5, metalness = .15) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const shell = mat(0xeef0ea, .35), ink = mat(0x1d2225, .55, .3), flare = mat(0xff5a1f, .4);
const lit = () => new THREE.MeshBasicMaterial({ color: 0xff5a1f });

// Side profile points are [forward, up]; the result points down -z like the camera.
function plate(points, width, material) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(p => new THREE.Vector2(...p))),
    { depth: width, bevelThickness: .012, bevelSize: .012, bevelSegments: 2 });
  g.translate(0, 0, -width / 2).rotateY(Math.PI / 2);
  return new THREE.Mesh(g, material);
}
function box(w, h, d, x, y, z, material) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

export function makeBlaster() {
  const g = new THREE.Group();
  g.add(
    plate([[-.32, -.03], [-.3, .1], [.34, .1], [.46, .05], [.46, -.02], [.1, -.06]], .1, shell),
    plate([[-.2, -.06], [.42, -.05], [.36, -.11], [.02, -.13], [-.18, -.12]], .08, ink),
    plate([[-.2, -.1], [-.08, -.1], [-.13, -.32], [-.25, -.32]], .06, ink),
    plate([[.08, -.1], [.2, -.1], [.17, -.25], [.07, -.23]], .06, flare),
    plate([[-.5, .07], [-.3, .08], [-.3, -.02], [-.42, -.12], [-.5, -.12]], .05, ink),
    box(.07, .05, .3, 0, .02, -.58, ink), box(.09, .09, .05, 0, .02, -.72, shell),
    box(.012, .1, .03, -.045, .17, .02, ink), box(.012, .1, .03, .045, .17, .02, ink), box(.1, .012, .03, 0, .22, .02, ink),
    box(.004, .035, .004, 0, .145, -.3, flare),
  );
  // Twelve cells on each flank show how much charge is left.
  g.userData.cells = Array.from({ length: 12 }, (_, i) => {
    const m = box(.128, .035, .024, 0, .045, .2 - i * .04, lit());
    g.add(m);
    return m;
  });
  g.userData.flash = new THREE.Mesh(new THREE.OctahedronGeometry(.07), new THREE.MeshBasicMaterial({ color: 0xffd9a8 }));
  g.userData.flash.position.set(0, .02, -.8);
  g.userData.flash.visible = false;
  g.add(g.userData.flash);
  return g;
}

export function makeDrone(boss) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(.2, 1), ink);
  const armor = new THREE.Mesh(new THREE.TorusGeometry(.24, .055, 6, 8), boss ? flare : shell);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(.085, 16, 12), lit());
  eye.position.z = .18;
  g.add(body, armor, eye);
  g.userData.rotors = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([x, y]) => {
    const arm = box(.26, .035, .035, x * .3, y * .16, 0, shell);
    arm.rotation.z = x * y * .5;
    const rotor = box(.3, .012, .035, x * .42, y * .22 + .04, 0, ink);
    g.add(arm, rotor);
    return rotor;
  });
  g.userData.eye = eye;
  if (boss) g.scale.setScalar(2.1);
  return g;
}
export { THREE };
