import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.165/build/three.module.js';
import { VRButton } from 'https://cdn.jsdelivr.net/npm/three@0.165/examples/jsm/webxr/VRButton.js';

// === DOM ===
const cvs = document.getElementById('three');
const btnEnterVR   = document.getElementById('btnEnterVR');
const btnToggleMode= document.getElementById('btnToggleMode');
const btnCenter = document.getElementById('btnCenter');
const fileLeft  = document.getElementById('fileLeft');
const fileRight = document.getElementById('fileRight');
const zoom   = document.getElementById('zoom');
const parx   = document.getElementById('parallax');
const vAlign = document.getElementById('vAlign');
const swapLR = document.getElementById('swapLR');
const gridCk = document.getElementById('grid');

const zoomVal = document.getElementById('zoomVal');
const parallaxVal = document.getElementById('parallaxVal');
const vAlignVal = document.getElementById('vAlignVal');
const sbsOverlay = document.getElementById('sbsOverlay');

// === THREE.js setup ===
const renderer = new THREE.WebGLRenderer({ canvas: cvs, antialias:true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(cvs.clientWidth, cvs.clientHeight, false);
renderer.xr.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 100);
camera.position.set(0, 1.6, 0);

const hemi = new THREE.HemisphereLight(0xffffff, 0x222233, 0.6);
scene.add(hemi);

const planeW = 1.6, planeH = 0.9;
const vtx = `
  varying vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  }
`;
const frg = `
  varying vec2 vUv;
  uniform sampler2D map;
  uniform vec2  uShiftUV;
  void main(){
    vec2 uv = vUv + uShiftUV;
    gl_FragColor = texture2D(map, uv);
  }
`;
const matL = new THREE.ShaderMaterial({
  uniforms: { map: { value: null }, uShiftUV: { value: new THREE.Vector2(0,0) } },
  vertexShader: vtx, fragmentShader: frg
});
const matR = matL.clone(true);

const geom = new THREE.PlaneGeometry(planeW, planeH);
const meshL = new THREE.Mesh(geom, matL);
const meshR = new THREE.Mesh(geom, matR);
meshL.layers.set(1);
meshR.layers.set(2);

const stereoGroup = new THREE.Group();
stereoGroup.position.set(0, 1.5, -1.2);
scene.add(stereoGroup);
stereoGroup.add(meshL, meshR);
const planeSep = 0.001;
meshL.position.x = -planeSep/2;
meshR.position.x =  planeSep/2;

const grid = new THREE.GridHelper(10, 20, 0x6aa6ff, 0x1a1f2e);
grid.position.y = 0;
grid.visible = false;
scene.add(grid);

let texL = null, texR = null;

// === Carga con corrección EXIF ===
async function fileToTexture(file){
  const img = await new Promise((res, rej)=>{
    const r = new FileReader();
    r.onload = () => {
      const im = new Image();
      im.onload = ()=>res(im);
      im.onerror = rej;
      im.src = r.result;
    };
    r.readAsDataURL(file);
  });

  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  let orientation = 1;
  try {
    const arr = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(arr.buffer);
    if (view.getUint16(0, false) !== 0xFFD8) throw 'no jpeg';
    let offset = 2;
    while (offset < view.byteLength) {
      if (view.getUint16(offset+2, false) <= 8) break;
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xFFE1) {
        if (view.getUint32(offset += 2, false) !== 0x45786966) break;
        const little = view.getUint16(offset += 6, false) === 0x4949;
        offset += view.getUint32(offset + 4, little);
        const tags = view.getUint16(offset, little);
        for (let i=0; i<tags; i++) {
          const tag = offset + 2 + (i * 12);
          if (view.getUint16(tag, little) === 0x0112) {
            orientation = view.getUint16(tag + 8, little);
            break;
          }
        }
        break;
      } else if ((marker & 0xFF00) !== 0xFF00) break;
      else offset += view.getUint16(offset, false);
    }
  } catch { orientation = 1; }

  if ([5,6,7,8].includes(orientation)) { c.width = h; c.height = w; }
  else { c.width = w; c.height = h; }

  switch (orientation) {
    case 2: ctx.transform(-1,0,0,1,w,0); break;
    case 3: ctx.transform(-1,0,0,-1,w,h); break;
    case 4: ctx.transform(1,0,0,-1,0,h); break;
    case 5: ctx.transform(0,1,1,0,0,0); break;
    case 6: ctx.transform(0,1,-1,0,h,0); break;
    case 7: ctx.transform(0,-1,-1,0,h,w); break;
    case 8: ctx.transform(0,-1,1,0,0,w); break;
  }

  ctx.drawImage(img,0,0);
  const tex = new THREE.Texture(c);
  tex.needsUpdate = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, w: c.width, h: c.height };
}

// === Carga de imágenes ===
fileLeft.addEventListener('change', async e=>{
  const f = e.target.files?.[0]; if(!f) return;
  const { tex, w, h } = await fileToTexture(f);
  texL?.tex?.dispose?.(); texL = { tex, w, h };
  matL.uniforms.map.value = texL.tex;
  updateUVShifts();
});
fileRight.addEventListener('change', async e=>{
  const f = e.target.files?.[0]; if(!f) return;
  const { tex, w, h } = await fileToTexture(f);
  texR?.tex?.dispose?.(); texR = { tex, w, h };
  matR.uniforms.map.value = texR.tex;
  updateUVShifts();
});

// === Controles ===
let isSBS = true;
btnToggleMode.addEventListener('click', ()=>{
  isSBS = !isSBS;
  btnToggleMode.textContent = `Modo: ${isSBS ? 'SBS' : 'XR'}`;
  sbsOverlay.style.display = isSBS ? 'block' : 'none';
  updateCameraForMode();
});
btnEnterVR.addEventListener('click', ()=>{
  const vrBtn = document.querySelector('button.webxr-button, .vr-button');
  vrBtn?.click?.();
});
zoom.addEventListener('input', e=>{
  const z = Number(e.target.value);
  zoomVal.textContent = z.toFixed(2);
  stereoGroup.scale.set(z, z, 1);
});
parx.addEventListener('input', e=>{
  parallaxVal.textContent = e.target.value;
  updateUVShifts();
});
vAlign.addEventListener('input', e=>{
  vAlignVal.textContent = e.target.value;
  updateUVShifts();
});
swapLR.addEventListener('change', updateUVShifts);
gridCk.addEventListener('change', ()=>{ grid.visible = gridCk.checked; });

// === Parallax y alineación ===
function updateUVShifts(){
  const wL = texL?.w ?? texR?.w ?? 2048;
  const hL = texL?.h ?? texR?.h ?? 1024;
  const wR = texR?.w ?? texL?.w ?? 2048;
  const hR = texR?.h ?? texL?.h ?? 1024;
  const px = Number(parx.value);
  const py = Number(vAlign.value);
  const sign = swapLR.checked ? -1 : 1;
  const uShiftL =  ( px * sign) / wL;
  const uShiftR = (-px * sign) / wR;
  const vShiftL = (-py) / hL;
  const vShiftR = (-py) / hR;
  matL.uniforms.uShiftUV.value.set(uShiftL, vShiftL);
  matR.uniforms.uShiftUV.value.set(uShiftR, vShiftR);
}

// === SBS manual ===
function renderSBS(){
  const w = cvs.clientWidth, h = cvs.clientHeight;
  renderer.setSize(w, h, false);
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, w/2, h);
  renderer.setScissor(0, 0, w/2, h);
  camera.layers.enableAll();
  renderer.render(scene, camera);
  renderer.setViewport(w/2, 0, w/2, h);
  renderer.setScissor(w/2, 0, w/2, h);
  renderer.render(scene, camera);
  renderer.setScissorTest(false);
}

// === WebXR ===
document.body.appendChild(VRButton.createButton(renderer, { requiredFeatures:['local-floor'] }));

renderer.setAnimationLoop(()=>{
  if(renderer.xr.isPresenting){
    const xrCam = renderer.xr.getCamera();
    const cams = xrCam.cameras || xrCam.children || [];
    if(cams[0] && cams[1]){
      cams[0].layers.set(1);
      cams[1].layers.set(2);
    }
    sbsOverlay.style.display = 'none';
    renderer.render(scene, xrCam);
  }else{
    updateCameraForMode();
    if(isSBS) renderSBS();
    else renderer.render(scene, camera);
  }
});

// === Recentrar automático al entrar a VR ===
renderer.xr.addEventListener('sessionstart', () => {
  const xrCam = renderer.xr.getCamera();
  const dir = new THREE.Vector3(0, 0, -1);
  dir.applyQuaternion(xrCam.quaternion);
  dir.normalize();

  const camPos = new THREE.Vector3();
  xrCam.getWorldPosition(camPos);
  const newPos = camPos.clone().addScaledVector(dir, 1.2);

  stereoGroup.position.copy(newPos);
  stereoGroup.lookAt(camPos);
});

// === Restaurar al salir ===
renderer.xr.addEventListener('sessionend', () => {
  stereoGroup.position.set(0, 1.5, -1.2);
  stereoGroup.rotation.set(0, 0, 0);
});

// === Botón manual "Centrar VR" ===
btnCenter.addEventListener('click', ()=>{
  if(renderer.xr.isPresenting){
    const xrCam = renderer.xr.getCamera();
    const dir = new THREE.Vector3(0,0,-1).applyQuaternion(xrCam.quaternion).normalize();
    const camPos = new THREE.Vector3();
    xrCam.getWorldPosition(camPos);
    const newPos = camPos.clone().addScaledVector(dir, 1.2);
    stereoGroup.position.copy(newPos);
    stereoGroup.lookAt(camPos);
  }
});

// === Resize ===
function updateCameraForMode(){
  const w = cvs.clientWidth, h = cvs.clientHeight;
  camera.aspect = w/h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', updateCameraForMode);
stereoGroup.scale.set(Number(zoom.value), Number(zoom.value), 1);
updateUVShifts();
