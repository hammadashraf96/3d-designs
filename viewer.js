// The 3D viewer (three.js) behind the home, create and gallery pages
{
const MODELS = [
  {id:'golden-gate', name:'Golden Gate Bridge', desc:'Built section by section at real proportions: ribbed art-deco towers, banded main cables, paired suspenders, a Warren-truss deck with lanes, lamps and rails, and the anchorage pylons.', parts:27, unit:'10 m'},
  {id:'lighthouse', name:'Lighthouse', desc:'A striped lighthouse on a granite islet, with a railed gallery and a glowing lantern.', parts:11, unit:'m'},
  {id:'gears', name:'Gear train', desc:'A 12-tooth steel pinion meshing with a 24-tooth brass wheel on a mounting plate.', parts:4, unit:'mm'},
  {id:'mug', name:'Coffee mug', desc:'A glazed ceramic mug filled with coffee, resting on a porcelain saucer.', parts:3, unit:'m'}
];
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const grid = document.getElementById('grid');
// Gallery page only: one panel per model, each behind a picture button that also loads it in the viewer
if (grid) {
  grid.innerHTML = MODELS.map(m => `
    <article class="panel model" id="${m.id}" data-name="${esc(m.name)}">
      <h2>${esc(m.name)}</h2>
      <p>${esc(m.desc)}</p>
      <dl><div><dt>Parts</dt><dd>${m.parts}</dd></div><div><dt>Units</dt><dd>${m.unit}</dd></div><div><dt>Mesh</dt><dd>Watertight</dd></div></dl>
      <a class="btn primary" href="models/${m.id}.glb" download>Download .glb</a>
      <details data-src="models/${m.id}.sculta"><summary>Show source</summary><pre>Loading</pre></details>
    </article>`).join('');
  grid.addEventListener('toggle', async e => {
    const d = e.target; if (!d.open || d.dataset.loaded) return;
    d.dataset.loaded = 1;
    try { d.querySelector('pre').textContent = await (await fetch(d.dataset.src)).text(); }
    catch { d.querySelector('pre').textContent = 'Could not load source.'; }
  }, true);
  pick(grid);
  MODELS.forEach(m => {
    const tab = document.getElementById(`${m.id}-tab`), img = new Image(800, 800);
    img.src = `models/${m.id}.png`; img.alt = '';
    tab.prepend(img);
    tab.addEventListener('click', () => load(m.id));
  });
}

const stage = document.getElementById('stage'), status = document.getElementById('status'), label = document.getElementById('label');
const renderer = new THREE.WebGLRenderer({antialias:true, alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.8;
renderer.physicallyCorrectLights = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
const studioEnv = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
scene.environment = studioEnv;
const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 1000);
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = 0.8;
controls.maxPolarAngle = Math.PI * 0.49;
const hemi = new THREE.HemisphereLight(0xdceeff, 0x2a3440, 0.45);
const sun = new THREE.DirectionalLight(0xfff3e0, 1.6); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004;
const glow = new THREE.PointLight(0xffc870, 0, 0);
scene.add(hemi, sun, sun.target, glow);
function resize(){ const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
const ro = new ResizeObserver(resize); ro.observe(stage); resize();

let current = null, emissive = [], night = false;
const loader = new THREE.GLTFLoader();
let fitR = 0;
function disposeTree(o){ o.traverse(m => { if (m.geometry) m.geometry.dispose(); [].concat(m.material || []).forEach(x => x.dispose()); }); }
// keepView: live-preview updates keep the camera where the user left it, unless the model outgrew the view.
function display(root, attribution = "", keepView = false){
    document.getElementById("attrib").textContent = attribution;
    if (current) { scene.remove(current); disposeTree(current); }
    current = root; emissive = [];
    current.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      for (const m of [].concat(o.material)) {
        if ('envMapIntensity' in m) m.envMapIntensity = 0.45;   // soft studio reflections, not washed out
        if (m.emissive && m.emissive.r > 0.3) emissive.push(m);
      }
    });
    scene.add(current);
    const bb = new THREE.Box3().setFromObject(current), c = bb.getCenter(new THREE.Vector3()), r = bb.getSize(new THREE.Vector3()).length() / 2;
    const s = sun.shadow.camera; s.left = s.bottom = -r * 1.2; s.right = s.top = r * 1.2; s.near = 0.01; s.far = r * 8; s.updateProjectionMatrix();
    sun.position.set(c.x + r * 1.5, c.y + r * 2.4, c.z + r * 1.2); sun.target.position.copy(c);
    glow.position.set(c.x, bb.max.y - r * 0.28, c.z); glow.distance = r * 4;
    if (keepView && fitR && r <= fitR * 1.5) { applyNight(); status.hidden = true; return; }
    fitR = r;
    controls.target.set(c.x, c.y - r * 0.05, c.z);
    camera.position.set(c.x + r * 1.9, c.y + r * 1.25, c.z + r * 1.9);
    camera.near = r / 100; camera.far = r * 50; camera.updateProjectionMatrix();
    controls.minDistance = r * 0.6; controls.maxDistance = r * 6; controls.update();
    applyNight(); status.hidden = true;
}
function load(id){
  const m = MODELS.find(x => x.id === id); if (!m) return;
  status.textContent = 'Loading model'; status.hidden = false; label.textContent = m.name;
  loader.load(`models/${id}.glb`, g => display(g.scene), undefined, () => { status.textContent = 'Could not load the model.'; });
}
window.showObject = (obj, name, attribution = '') => {
  label.textContent = name; status.hidden = true;
  display(obj, attribution);
  stage.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'nearest'});
};
// Live preview while Claude writes: fresh = first frame of a new generation.
let previewBusy = false;
window.previewModel = (buffer, name, fresh) => new Promise((resolve) => {
  label.textContent = name;
  loader.parse(buffer, '', g => {
    display(g.scene, '', !fresh);
    if (fresh) stage.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'nearest'});
    resolve();
  }, () => resolve());
});
window.showModel = (buffer, name) => new Promise((resolve, reject) => {
  label.textContent = name;
  loader.parse(buffer, '', g => { display(g.scene); stage.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'nearest'}); resolve(); }, reject);
});
function applyNight(){
  hemi.intensity = night ? 0.12 : 0.45; sun.intensity = night ? 0.15 : 1.6; sun.color.set(night ? 0x8fa8ff : 0xfff3e0);
  scene.environment = night ? null : studioEnv;
  sun.shadow.normalBias = fitR ? fitR * 0.002 : 0.02;
  glow.intensity = night && emissive.length ? 2.2 : 0;
  emissive.forEach(m => m.emissiveIntensity = night ? 4 : 1);
  stage.style.background = night ? 'radial-gradient(ellipse at 50% 28%,#16263b,#03080f 78%)' : '';
}
const spinBtn = document.getElementById('spin'), nightBtn = document.getElementById('night');
spinBtn.addEventListener('click', () => { controls.autoRotate = !controls.autoRotate; spinBtn.setAttribute('aria-pressed', controls.autoRotate); });
nightBtn.addEventListener('click', () => { night = !night; nightBtn.setAttribute('aria-pressed', night); applyNight(); });
if (matchMedia('(prefers-reduced-motion: reduce)').matches) { controls.autoRotate = false; spinBtn.setAttribute('aria-pressed', 'false'); }
const open = grid && MODELS.find(m => !document.getElementById(m.id).hidden);
load(open ? open.id : 'lighthouse');
(function loop(){ requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();
}
