/* ==========================================================================
   TEOCALLI PX7 — galería WebGL de proyectos
   Tira curva de tarjetas + borde de cristal con luces RGB.
   Se mueve solo con scroll / arrastre / flechas (con inercia suave).
   ========================================================================== */
(function () {
  'use strict';
  var D = window.PX7_DATA || [], N = D.length;
  var root = document.documentElement;
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var smooth = function (a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  var REDUCE = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sin WebGL: se muestra la rejilla simple ---------- */
  function noGL(why) {
    console.warn('[px7] galería WebGL no disponible:', why);
    root.classList.add('no-gl');
    if (window.__px7Reveal) window.__px7Reveal();
  }
  var canvas = $('#gl'), renderer;
  try {
    if (!window.THREE) throw new Error('three no cargó');
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2 && N > 0) { /* WebGL1 también funciona */ }
  } catch (e) { return noGL(e && e.message); }

  renderer.setClearColor(0x0f0e14, 1);

  /* ---------- estado ---------- */
  var W = 0, H = 0, DPR = 1, MOB = false, PITCH = .1786, CARDW = .174, GAP = .0046;
  var pos = 0, target = 0, lastTarget = 0;
  var uBase = new THREE.Vector3(.059, .055, .078), baseTarget = new THREE.Vector3(.059, .055, .078);
  var gridP = 0, gridTarget = 0, overlay = null, sfxOn = false, centre = 0, introT0 = -1, now = 0, T0 = performance.now();
  var cards = [], loaded = 0, hoverIdx = -1, shown = false, frame = 0;
  var curve = { topBase: .217, botBase: .659, step: .135, lift: .03, m: 1 };

  var rndInt = function (a, b) { return a + Math.floor(Math.random() * (b - a + 1)); };

  /* ---------- escena: fondo + tarjetas en un render target ---------- */
  var scene = new THREE.Scene(), cam = new THREE.Camera();
  var rt = null;
  var quadGeo = new THREE.PlaneGeometry(2, 2);

  var VERT_Q = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
  var bgMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { uBase: { value: uBase }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 } },
    vertexShader: VERT_Q,
    fragmentShader: [
      'precision highp float;uniform vec3 uBase;uniform vec2 uRes;uniform float uTime;varying vec2 vUv;',
      'float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}',
      'void main(){',
      ' float r=length((vUv-.5)*vec2(uRes.x/uRes.y,1.))/.9;',
      ' vec3 c=uBase*(1.+.25*(1.-clamp(r,0.,1.)));',
      ' c+=(h(gl_FragCoord.xy+fract(uTime)*91.)-.5)*.012;',
      ' gl_FragColor=vec4(c,1.);}'
    ].join('\n')
  });
  var bgMesh = new THREE.Mesh(quadGeo, bgMat); bgMesh.frustumCulled = false; bgMesh.renderOrder = -10; scene.add(bgMesh);

  var cardGeo = new THREE.PlaneGeometry(1, 1, 48, 1);
  var CARD_VERT = [
    'precision highp float;',
    'uniform float uX,uS,uGrid,uCardW,uPitch,uTopBase,uBotBase,uStep,uLift,uM;uniform vec2 uRes;uniform vec4 uGR;',
    'varying vec2 vUv;varying vec2 vSize;',
    'void main(){',
    ' vUv=uv;float W=uRes.x,Hh=uRes.y;',
    ' float cx=W*.5+uX*W;float vx=cx+position.x*uCardW;',
    ' float dxn=abs(vx-W*.5)/W;',
    ' float topY=Hh*(uTopBase-uLift*smoothstep(.30,.45,dxn*uM));',
    ' float botY=Hh*(uBotBase-uStep*smoothstep(.672,2.18,abs(uX)/uPitch));',
    ' float hh=botY-topY;float yc=(topY+botY)*.5;',
    ' vec2 p=vec2(cx+position.x*uCardW*uS,yc-position.y*hh*uS);',
    ' vec2 pg=vec2(uGR.x+position.x*uGR.z,uGR.y-position.y*uGR.w);',
    ' p=mix(p,pg,uGrid);',
    ' vSize=mix(vec2(uCardW*uS,hh*uS),uGR.zw,uGrid);',
    ' gl_Position=vec4(p.x/W*2.-1.,1.-p.y/Hh*2.,0.,1.);}'
  ].join('\n');
  var CARD_FRAG = [
    'precision highp float;',
    'uniform sampler2D uTex;uniform float uRev,uSeed,uLoaded,uHover,uTexAsp;',
    'varying vec2 vUv;varying vec2 vSize;',
    'float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}',
    'float sdR(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}',
    'vec2 cover(vec2 uv){float k=(vSize.x/vSize.y)/uTexAsp;vec2 t=uv;',
    ' if(k>1.){t.y=1.-(1.-uv.y)/k;}else{t.x=.5+(uv.x-.5)*k;}return t;}',
    'void main(){',
    ' vec2 px=(vUv-.5)*vSize;float d=sdR(px,vSize*.5,vSize.x*.048);',
    ' float a=1.-smoothstep(-.8,.8,d);if(a<.003)discard;',
    ' vec3 col=texture2D(uTex,cover(vUv)).rgb;',
    ' col=mix(vec3(.05),col,uLoaded);col*=1.+.08*uHover;',
    ' vec2 g=vec2(5.,7.);vec2 cell=floor(vec2(vUv.x,1.-vUv.y)*g);',
    ' float r=hash(cell+uSeed)*.92+.04;',
    ' if(r>uRev){col=vec3(.043,.043,.058);}',
    ' else if(r>uRev-.12){vec2 cc=(cell+.5)/g;cc.y=1.-cc.y;',
    '  vec3 pc=mix(vec3(.05),texture2D(uTex,cover(cc)).rgb,uLoaded)*.8;col=mix(col,pc,.85);}',
    ' gl_FragColor=vec4(col,a);}'
  ].join('\n');

  var texAsp = 700 / 1030;
  var loader = new THREE.TextureLoader(); loader.setCrossOrigin('anonymous');
  var maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
  var blank = new THREE.DataTexture(new Uint8Array([13, 13, 18, 255]), 1, 1, THREE.RGBAFormat); blank.needsUpdate = true;

  D.forEach(function (d, i) {
    var mat = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false,
      uniforms: {
        uTex: { value: blank }, uX: { value: 0 }, uS: { value: 1 }, uGrid: { value: 0 }, uCardW: { value: 100 }, uPitch: { value: PITCH },
        uTopBase: { value: .217 }, uBotBase: { value: .659 }, uStep: { value: .135 }, uLift: { value: .03 }, uM: { value: 1 },
        uRes: { value: new THREE.Vector2(1, 1) }, uGR: { value: new THREE.Vector4(0, 0, 100, 150) },
        uRev: { value: 0 }, uSeed: { value: Math.random() * 50 }, uLoaded: { value: 0 }, uHover: { value: 0 }, uTexAsp: { value: texAsp }
      },
      vertexShader: CARD_VERT, fragmentShader: CARD_FRAG
    });
    var mesh = new THREE.Mesh(cardGeo, mat); mesh.frustumCulled = false; mesh.renderOrder = i; scene.add(mesh);
    var lab = document.createElement('div'); lab.className = 'lab'; lab.textContent = d.n + ' ' + d.code; $('#labs').appendChild(lab);
    var c = { i: i, mat: mat, mesh: mesh, lab: lab, x: 0, s: 1, hover: 0, inView: false, revStart: 9e9, revDur: .75, gr: [0, 0, 100, 150] };
    cards.push(c);
    loader.load('assets/k' + d.n + '.webp', function (t) {
      t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = maxAniso; t.needsUpdate = true;
      mat.uniforms.uTex.value = t; mat.uniforms.uLoaded.value = 1; loaded++;
    }, undefined, function () { loaded++; });
  });

  /* ---------- pasada de cristal ---------- */
  var postScene = new THREE.Scene();
  var glassMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { uScene: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uK: { value: .34 }, uG: { value: 0 }, uRimK: { value: 1 } },
    vertexShader: VERT_Q,
    fragmentShader: [
      'precision highp float;',
      'uniform sampler2D uScene;uniform vec2 uRes;uniform float uTime,uK,uG,uRimK;varying vec2 vUv;',
      'float uR;',
      'float sd(vec2 p){vec2 q=abs(p)-uRes*.5+uR;return length(max(q,0.))+min(max(q.x,q.y),0.)-uR;}',
      'vec3 samp(vec2 p){return texture2D(uScene,clamp(p/uRes,vec2(.001),vec2(.999))).rgb;}',
      'void main(){',
      ' vec2 px=vUv*uRes;float mn=min(uRes.x,uRes.y);uR=.22*mn;',
      ' vec2 c=px-uRes*.5;float din=-sd(c);',
      ' float rim=.17*mn*(1.+.3*smoothstep(.25,0.,vUv.y))*(1.-.7*uG)*uRimK;',
      ' float t=clamp(1.-din/rim,0.,1.);',
      ' vec2 e=vec2(1.,0.);',
      ' vec2 n=vec2(sd(c+e.xy)-sd(c-e.xy),sd(c+e.yx)-sd(c-e.yx));',
      ' n=length(n)>1e-4?normalize(n):vec2(0.,1.);',
      ' vec2 off=n*t*t*rim*.46;vec2 tg=vec2(-n.y,n.x);float spread=t*t*t*.003*mn;',
      ' vec3 col=vec3(0.);',
      ' for(int k=-2;k<=2;k++){float f=float(k)/2.;vec2 sh=tg*f*spread;',
      '  col.r+=samp(px-off*1.06+sh).r;col.g+=samp(px-off+sh).g;col.b+=samp(px-off*.94+sh).b;}',
      ' col/=5.;',
      ' float ang=atan((px.y-uRes.y*.5)/uRes.y,(px.x-uRes.x*.5)/uRes.x);float T=uTime;',
      ' float lr=.5+.5*(.62*sin(2.*ang+.55*T)+.38*sin(3.*ang-.41*T+1.7));',
      ' float lg=.5+.5*(.62*sin(2.*ang-.47*T+2.3)+.38*sin(ang-.33*T+4.1));',
      ' float lb=.5+.5*(.62*sin(ang+.38*T+4.6)+.38*sin(3.*ang+.52*T+.9));',
      ' vec3 L=vec3(smoothstep(.32,.9,lr),smoothstep(.32,.9,lg),smoothstep(.32,.9,lb));L.g*=1.-.65*L.r;',
      ' float xe=min(px.x,uRes.x-px.x);',
      ' float k=clamp(min(xe/(.12*uRes.x),min(px.y/(.19*uRes.y),(uRes.y-px.y)/(.09*uRes.y))),0.,1.);',
      ' float mask=pow(1.-k,1.7);',
      ' vec3 light=L+vec3(.16,.15,.34);float lum=dot(light,vec3(.299,.587,.114));light=mix(light,vec3(lum),.12);',
      ' col+=light*mask*uK;',
      ' gl_FragColor=vec4(col,1.);}'
    ].join('\n')
  });
  var glassMesh = new THREE.Mesh(quadGeo, glassMat); glassMesh.frustumCulled = false; postScene.add(glassMesh);

  /* ---------- geometría CPU (espejo del vertex shader) ---------- */
  function cardX(i) {                      // centro de la tarjeta, en anchos de pantalla
    var span = N * PITCH, x = i * PITCH - pos;
    x = ((x + span / 2) % span + span) % span - span / 2;
    return x;
  }
  function topAt(xpx) { var dxn = Math.abs(xpx - W / 2) / W; return H * (curve.topBase - curve.lift * smooth(.30, .45, dxn * curve.m)); }
  function botAt(uX) { return H * (curve.botBase - curve.step * smooth(.672, 2.18, Math.abs(uX) / PITCH)); }
  function cardPt(c, u, v) {               // u: 0 izq → 1 der ; v: 0 arriba → 1 abajo
    if (gridP > .5) {
      return { x: c.gr[0] + (u - .5) * c.gr[2], y: c.gr[1] + (v - .5) * c.gr[3] };
    }
    var cx = W / 2 + c.x * W, cw = CARDW * W, vx = cx + (u - .5) * cw;
    var top = topAt(vx), bot = botAt(c.x), hh = bot - top, yc = (top + bot) / 2;
    return { x: cx + (u - .5) * cw * c.s, y: yc + (v - .5) * hh * c.s };
  }

  /* ---------- tamaño ---------- */
  var gridScroll = 0, gridScrollT = 0, gridMax = 0;
  function layoutGrid() {
    var cols = MOB ? 3 : 7, rows = Math.ceil(N / cols);
    var gap = Math.max(6, W * (MOB ? .022 : .008)), ax0 = W * (MOB ? .06 : .04), ax1 = W * (MOB ? .94 : .96);
    var ay0 = H * (MOB ? .13 : .13), ay1 = H * (MOB ? .93 : .92);
    var asp = .68;
    var vgap = gap + 18;
    var w = Math.min(((ax1 - ax0) - (cols - 1) * gap) / cols, MOB ? 1e9 : (((ay1 - ay0) - (rows - 1) * vgap - 18) / rows) * asp);
    var h = w / asp, totH = rows * h + (rows - 1) * vgap + 18;
    var y0 = totH > (ay1 - ay0) ? ay0 : ay0 + ((ay1 - ay0) - totH) / 2;
    gridMax = Math.max(0, totH - (ay1 - ay0));
    gridScroll = clamp(gridScroll, 0, gridMax); gridScrollT = clamp(gridScrollT, 0, gridMax);
    cards.forEach(function (c, i) {
      var col = i % cols, row = Math.floor(i / cols);
      var inRow = Math.min(cols, N - row * cols), rowW = inRow * w + (inRow - 1) * gap;
      var rx0 = (W - rowW) / 2;
      c.g0 = [rx0 + col * (w + gap) + w / 2, y0 + row * (h + vgap) + h / 2, w, h];
      c.gr = [c.g0[0], c.g0[1] - gridScroll, w, h];
    });
  }
  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    MOB = W < 760;
    DPR = Math.min(window.devicePixelRatio || 1, MOB ? 2.5 : 2);
    renderer.setPixelRatio(DPR); renderer.setSize(W, H, false);
    if (rt) rt.dispose();
    rt = new THREE.WebGLRenderTarget(Math.round(W * DPR), Math.round(H * DPR), { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    CARDW = MOB ? .46 : .19; PITCH = MOB ? .49 : .1946;
    curve = MOB ? { topBase: .26, botBase: .60, step: .09, lift: .03, m: 1.6 } : { topBase: .20, botBase: .69, step: .14, lift: .03, m: 1 };
    glassMat.uniforms.uK.value = MOB ? .10 : .34;
    glassMat.uniforms.uRimK.value = MOB ? .55 : 1;
    cards.forEach(function (c) {
      var u = c.mat.uniforms;
      u.uRes.value.set(W, H); u.uCardW.value = CARDW * W; u.uPitch.value = PITCH;
      u.uTopBase.value = curve.topBase; u.uBotBase.value = curve.botBase; u.uStep.value = curve.step; u.uLift.value = curve.lift; u.uM.value = curve.m;
    });
    bgMat.uniforms.uRes.value.set(W, H);
    glassMat.uniforms.uRes.value.set(Math.round(W * DPR), Math.round(H * DPR));
    layoutGrid();
    target = Math.round(target / PITCH) * PITCH; pos = target;
    root.classList.toggle('mob', MOB);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 250); });

  /* ---------- sonido (opcional) ---------- */
  var actx = null;
  function blip(f, dur) {
    if (!sfxOn) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = 'square'; o.frequency.value = f; g.gain.value = .02;
      g.gain.exponentialRampToValueAtTime(.0001, actx.currentTime + (dur || .06));
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (dur || .06) + .02);
    } catch (e) {}
  }

  /* ---------- título que se revuelve ---------- */
  var ttl = $('#ttl'), tick = $('#tick'), CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  var rc = function (n) { var s = ''; for (var i = 0; i < n; i++) s += CH.charAt(Math.floor(Math.random() * CH.length)); return s; };
  function setCentre(i) {
    if (i === centre) return;
    centre = i; tick.style.left = (i / (N - 1) * 100) + '%'; blip(1400, .05);
  }

  /* ---------- entrada: arrastre, rueda, teclado ---------- */
  var drag = null, lastMoveT = 0, vel = 0, gvel = 0;
  function overlayOpen() { return !!overlay; }
  window.addEventListener('wheel', function (e) {
    if (overlayOpen()) return;
    if (e.target.closest && e.target.closest('.panel-scroll')) return;
    e.preventDefault();
    var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (e.deltaMode === 1) d *= 32;
    if (gridTarget) { gridScrollT = clamp(gridScrollT + d, 0, gridMax); return; }
    target += d * .00042 * (MOB ? 2 : 1);
  }, { passive: false });

  canvas.addEventListener('pointerdown', function (e) {
    if (overlayOpen()) return;
    drag = { x: e.clientX, y: e.clientY, t0: target, moved: 0, id: e.pointerId, time: performance.now(), type: e.pointerType };
    vel = 0; gvel = 0; lastMoveT = performance.now();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', function (e) {
    var hx = e.clientX, hy = e.clientY;
    if (drag && !gridTarget) {
      var dx = e.clientX - drag.x; drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(e.clientY - drag.y));
      var nt = drag.t0 - dx / W * 1.1, tn = performance.now();
      vel = (nt - target) / Math.max(1, tn - lastMoveT) * 1000; lastMoveT = tn; target = nt;
    } else if (drag) {
      drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y));
      var tn2 = performance.now(), dy = e.clientY - (drag.ly == null ? drag.y : drag.ly);
      if (drag.moved > 7) { gridScrollT = clamp(gridScrollT - dy, 0, gridMax); gvel = .8 * gvel + .2 * (dy / Math.max(1, tn2 - (drag.lt || drag.time))); }
      drag.ly = e.clientY; drag.lt = tn2;
    }
    if (!drag || e.pointerType === 'mouse') hoverIdx = pick(hx, hy);
    if (!drag) canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'grab';
  });
  function endDrag(e) {
    if (!drag) return;
    var d = drag; drag = null; canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'grab';
    var tap = d.moved < 7 && performance.now() - d.time < 450;
    if (!tap && gridTarget) { gridScrollT = clamp(gridScrollT - gvel * 260, 0, gridMax); gvel = 0; return; }
    if (tap) {
      var idx = pick(e.clientX, e.clientY);
      if (idx >= 0) { openDetail(idx); return; }
    } else if (d.type !== 'mouse' && !gridTarget) {
      target = Math.round((target + clamp(vel, -3, 3) * .22) / PITCH) * PITCH;   // en teléfono la tira se acomoda en una tarjeta
    }
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', function () { drag = null; });
  canvas.addEventListener('pointerleave', function () { if (!drag) hoverIdx = -1; });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeOverlay(); return; }
    if (overlayOpen()) return;
    if (e.key === 'ArrowRight') { target = Math.round(target / PITCH + 1) * PITCH; }
    else if (e.key === 'ArrowLeft') { target = Math.round(target / PITCH - 1) * PITCH; }
    else if (e.key === 'Enter' && !(document.activeElement && /^(A|BUTTON)$/.test(document.activeElement.tagName))) { openDetail(centre); }
  });

  function pick(px, py) {
    for (var k = 0; k < cards.length; k++) {
      var c = cards[k];
      if (gridP > .5) {
        if (Math.abs(px - c.gr[0]) < c.gr[2] / 2 && Math.abs(py - c.gr[1]) < c.gr[3] / 2) return c.i;
      } else {
        var cx = W / 2 + c.x * W, cw = CARDW * W;
        if (Math.abs(px - cx) > cw / 2) continue;
        if (py > topAt(px) && py < botAt(c.x)) return c.i;
      }
    }
    return -1;
  }

  /* ---------- reveal de bloques ---------- */
  function retrigger(c, delayMax) { c.revStart = now + Math.random() * (delayMax || .12); c.revDur = .75; c.mat.uniforms.uRev.value = 0; c.inView = true; }

  /* ---------- paneles: detalle y información ---------- */
  var ovDetail = $('#detail'), ovAbout = $('#about'), blocksDone = null;
  function buildBlocks(host) {
    host.innerHTML = '';
    for (var i = 0; i < 35; i++) { var b = document.createElement('i'); b.style.transitionDelay = (300 + Math.random() * 700) + 'ms'; host.appendChild(b); }
  }
  function openDetail(i) {
    var d = D[i]; if (!d) return;
    $('#dImg').src = 'assets/k' + d.n + '.webp'; $('#dImg').alt = d.name + ' · ' + d.k;
    $('#dNum').textContent = 'PROYECTO ' + d.n + ' / ' + (N < 10 ? '0' + N : N);
    $('#dName').textContent = d.name; $('#dKind').textContent = d.k;
    $('#dDesc').textContent = d.desc; $('#dTags').textContent = d.tags.join(' · ');
    var a = $('#dVisit'); a.href = d.url; $('#dUrl').textContent = d.url.replace(/^https?:\/\/(www\.)?/, '');
    $('#dWa').href = 'https://wa.me/525568888544?text=' + encodeURIComponent('Hola Faiiryz, vi el proyecto ' + d.name + ' en tu portafolio de Teocalli PX7');
    buildBlocks($('#dBlocks')); showOverlay(ovDetail); blip(440, .08);
    setTimeout(function () { $('#dBlocks').classList.add('go'); }, 60);
    var cl = $('#dClose'); if (cl) cl.focus({ preventScroll: true });
  }
  function showOverlay(el) { overlay = el; el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); }
  function closeOverlay() {
    if (!overlay) return;
    overlay.classList.remove('open'); overlay.setAttribute('aria-hidden', 'true');
    var b = $('#dBlocks'); if (b) b.classList.remove('go');
    overlay = null;
  }
  $$('[data-close]').forEach(function (b) { b.addEventListener('click', closeOverlay); });
  [ovDetail, ovAbout].forEach(function (o) { o.addEventListener('click', function (e) { if (e.target === o) closeOverlay(); }); });

  /* ---------- navegación ---------- */
  var toast = $('#toast'), toastT = 0;
  function say(msg) { toast.textContent = msg; toast.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function () { toast.classList.remove('on'); }, 1800); }
  $('#nProj').addEventListener('click', function (e) { e.preventDefault(); say(N + ' PROYECTOS EN LÍNEA'); });
  $('#nInfo').addEventListener('click', function (e) { e.preventDefault(); showOverlay(ovAbout); blip(440, .08); });
  $('#nLogo').addEventListener('click', function (e) { e.preventDefault(); if (!gridTarget) target = 0; });
  var tg = $('#nGrid');
  tg.addEventListener('click', function (e) {
    e.preventDefault(); gridTarget = gridTarget ? 0 : 1; if (!gridTarget) gridScrollT = 0;
    tg.setAttribute('aria-pressed', gridTarget ? 'true' : 'false'); root.classList.toggle('is-grid', !!gridTarget);
    cards.forEach(function (c) { retrigger(c, .35); }); blip(660, .06);
  });
  var sfx = $('#sfx');
  sfx.addEventListener('click', function () { sfxOn = !sfxOn; sfx.setAttribute('aria-pressed', sfxOn ? 'true' : 'false'); sfx.classList.toggle('on', sfxOn); blip(660, .08); });
  var PAL = { negro: [.055, .055, .065], rojo: [.085, .05, .06], verde: [.059, .055, .078], amarillo: [.08, .075, .05], azul: [.05, .06, .09] };
  $$('#pal button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-c'); baseTarget.set(PAL[k][0], PAL[k][1], PAL[k][2]);
      $$('#pal button').forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      blip(660, .05);
    });
  });
  $('#pyr').addEventListener('click', function () { if (gridTarget) return; target += PITCH * rndInt(3, 6); blip(220, .1); });

  /* ---------- pirámide giratoria (canvas 2D) ---------- */
  var pc = $('#pyr canvas'), px2 = pc.getContext('2d'), pAng = .6, pSpeed = 0;
  function drawPyr(dt) {
    var r = pc.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
    if (pc.width !== w || pc.height !== h) { pc.width = w; pc.height = h; }
    pAng += dt * (.42 + pSpeed * 5); px2.clearRect(0, 0, w, h);
    var tiers = 5, th = .2, s0 = 1.0, tilt = .5, ca = Math.cos(pAng), sa = Math.sin(pAng), ct = Math.cos(tilt), st = Math.sin(tilt);
    var scale = Math.min(w, h) * .31, cx = w / 2, cy = h * .56;
    function prj(x, y, z) {                       // casi ortográfica: sin pistas de profundidad
      var rx = x * ca - z * sa, rz = x * sa + z * ca;
      var ry = y * ct - rz * st, rz2 = y * st + rz * ct;
      var f = 1 / (1 + rz2 * .035);
      return [cx + rx * scale * f, cy - ry * scale * f];
    }
    px2.lineJoin = 'round'; px2.lineCap = 'round'; px2.lineWidth = Math.max(1, 1.25 * dpr);
    px2.strokeStyle = 'rgba(231,228,238,.9)'; px2.shadowColor = 'rgba(170,136,255,.55)'; px2.shadowBlur = 6 * dpr;
    px2.beginPath();
    for (var k = 0; k < tiers; k++) {              // solo líneas: no se sabe qué arista está delante
      var hw = s0 * (1 - k * .17), y0 = (k - tiers / 2) * th, y1 = y0 + th;
      var lo = [[-hw, y0, -hw], [hw, y0, -hw], [hw, y0, hw], [-hw, y0, hw]].map(function (q) { return prj(q[0], q[1], q[2]); });
      var hi = [[-hw, y1, -hw], [hw, y1, -hw], [hw, y1, hw], [-hw, y1, hw]].map(function (q) { return prj(q[0], q[1], q[2]); });
      [lo, hi].forEach(function (sq) { px2.moveTo(sq[0][0], sq[0][1]); for (var q = 1; q < 4; q++) px2.lineTo(sq[q][0], sq[q][1]); px2.closePath(); });
      for (var v = 0; v < 4; v++) { px2.moveTo(lo[v][0], lo[v][1]); px2.lineTo(hi[v][0], hi[v][1]); }
    }
    px2.stroke(); px2.shadowBlur = 0;
  }

  /* ---------- bucle ---------- */
  var lastT = performance.now(), titleF = 0, glassT = 0;
  function loop(tms) {
    requestAnimationFrame(loop);
    var dt = Math.min(.05, (tms - lastT) / 1000); lastT = tms; if (dt <= 0) return;
    now = (tms - T0) / 1000; frame++;

    // inercia: ~10 cuadros de subida y ~30 de caída a 30 fps
    var k = 1 - Math.pow(1 - .12, dt * 30);
    pos += (target - pos) * k;
    var speed = Math.abs(target - pos);
    pSpeed += (clamp(speed * 40, 0, 1.6) - pSpeed) * .12;

    gridP += ((gridTarget ? 1 : 0) - gridP) * (1 - Math.pow(.88, dt * 60));
    gridScroll += (gridScrollT - gridScroll) * (1 - Math.pow(drag ? .25 : .8, dt * 60));
    uBase.x += (baseTarget.x - uBase.x) * .05; uBase.y += (baseTarget.y - uBase.y) * .05; uBase.z += (baseTarget.z - uBase.z) * .05;

    // posiciones, reveal y hover
    var best = 1e9, bi = 0, enter = MOB ? .75 : .62;
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i]; c.x = cardX(i);
      var ax = Math.abs(c.x);
      if (ax < best) { best = ax; bi = i; }
      var vis = ax < enter || gridP > .5;
      if (vis && !c.inView && introT0 >= 0) retrigger(c, .12);
      if (!vis) c.inView = false;
      if (introT0 >= 0 && c.revStart === 9e9) { c.revStart = introT0 + .2 + ax * .8; c.revDur = .9; c.inView = vis; }
      var rev = introT0 < 0 ? 0 : clamp((now - c.revStart) / c.revDur, 0, 1);
      var u = c.mat.uniforms;
      u.uRev.value = rev * 1.14 - (rev > 0 ? 0 : 0);        // el margen deja que todos los bloques abran
      c.hover += ((hoverIdx === i ? 1 : 0) - c.hover) * .18;
      c.s = 1 + .015 * c.hover;
      u.uX.value = c.x; u.uS.value = c.s; u.uHover.value = c.hover; u.uGrid.value = gridP;
      c.gr[1] = c.g0[1] - gridScroll;
      u.uGR.value.set(c.gr[0], c.gr[1], c.gr[2], c.gr[3]);
      c.mesh.visible = gridP > .001 ? (c.gr[1] > -c.gr[3] && c.gr[1] < H + c.gr[3]) || gridP < .98 : ax < .62 + .12 + (MOB ? .2 : 0);
    }
    setCentre(bi);

    // título
    titleF++;
    if (speed > .004 && !gridTarget) { if (titleF % 3 === 0) ttl.textContent = rc(rndInt(2, 3)) + ' ' + rc(rndInt(3, 4)); }
    else if (!gridTarget) { var lbl = D[centre].code; if (ttl.textContent !== lbl) ttl.textContent = lbl; }

    // etiquetas
    var gl = gridP > .85;
    for (var j = 0; j < cards.length; j++) {
      var cj = cards[j], l = cj.lab;
      if (gl) {
        var ly = cj.gr[1] + cj.gr[3] / 2 + 4;
        if (ly < H * .1 || ly > H * .985) { if (l._on) { l.style.opacity = 0; l._on = false; } continue; }
        l.style.transform = 'translate(' + (cj.gr[0] - cj.gr[2] / 2).toFixed(1) + 'px,' + ly.toFixed(1) + 'px)';
        l.style.maxWidth = cj.gr[2] + 'px'; l.style.overflow = 'hidden';
        if (!l._on) { l.style.opacity = 1; l._on = true; }
        continue;
      }
      l.style.maxWidth = ''; l.style.overflow = '';
      if (!cj.mesh.visible || gridP > .02 || Math.abs(cj.x) > .62) { if (l._on) { l.style.opacity = 0; l._on = false; } continue; }
      var a = cardPt(cj, 0, 0), b2 = cardPt(cj, 1, 0), ang = Math.atan2(b2.y - a.y, b2.x - a.x);
      l.style.transform = 'translate(' + (a.x + 2).toFixed(1) + 'px,' + (a.y - H * .006).toFixed(1) + 'px) rotate(' + ang.toFixed(4) + 'rad) translateY(-100%)';
      if (!l._on) { l.style.opacity = 1; l._on = true; }
    }

    drawPyr(dt);

    // render: escena → target → cristal
    bgMat.uniforms.uTime.value = now;
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    glassMat.uniforms.uG.value = gridP; glassMat.uniforms.uScene.value = rt.texture; glassMat.uniforms.uTime.value = now;
    renderer.setRenderTarget(null); renderer.render(postScene, cam);

    if (!shown && frame > 3 && (loaded >= Math.min(8, N) || now > 4)) {
      shown = true; root.classList.add('gl-ready');
      if (window.__px7Reveal) window.__px7Reveal(); else introT0 = now;
    }
  }

  window.addEventListener('px7:shown', function () { if (introT0 < 0) introT0 = (performance.now() - T0) / 1000; root.classList.add('ui-in'); });
  if (window.__px7Shown) { introT0 = (performance.now() - T0) / 1000; root.classList.add('ui-in'); }
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); noGL('contexto perdido'); });

  /* ---------- API de depuración ---------- */
  window.__gal = { cards: cards, get pos() { return pos; }, set target(v) { target = v; }, get target() { return target; }, openDetail: openDetail, grid: function (v) { tg.click(); }, step: function (dt) { /* usado en pruebas */ } };

  window.__galOK = true;
  resize();
  var go = function () { lastT = performance.now(); requestAnimationFrame(loop); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
})();
