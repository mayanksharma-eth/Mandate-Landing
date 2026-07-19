"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import * as THREE from "three";

const ss = (x: number, a: number, b: number) => THREE.MathUtils.smoothstep(x, a, b);
const clamp = THREE.MathUtils.clamp;

/* Environment: light studio strip + emerald glows, so the titanium reflects the page. */
function makeEnv(renderer: THREE.WebGLRenderer) {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 256;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#eef1ea"); g.addColorStop(0.45, "#9aa198");
  g.addColorStop(0.75, "#272c28"); g.addColorStop(1, "#0b0e0c");
  x.fillStyle = g; x.fillRect(0, 0, 512, 256);
  x.filter = "blur(12px)";
  x.fillStyle = "rgba(255,255,255,.9)";
  x.fillRect(70, 30, 170, 24); x.fillRect(330, 58, 110, 16);
  x.filter = "none";
  // hard studio strips → crisp specular streaks on the metal
  x.fillStyle = "rgba(255,255,255,.95)";
  x.fillRect(0, 78, 512, 9); x.fillRect(0, 128, 512, 4);
  x.fillStyle = "rgba(5,8,6,.55)";
  x.fillRect(0, 100, 512, 16);
  const blob = (cx: number, cy: number, r: number, col: string) => {
    const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    rg.addColorStop(0, col); rg.addColorStop(1, "rgba(47,162,104,0)");
    x.fillStyle = rg; x.fillRect(cx - r, cy - r, r * 2, r * 2);
  };
  blob(400, 118, 120, "rgba(47,162,104,.9)");
  blob(85, 150, 90, "rgba(127,216,166,.7)");
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(tex).texture;
  pm.dispose(); tex.dispose();
  return env;
}

/* Fine horizontal line noise → machined-brushed roughness. */
function brushedMap() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const x = c.getContext("2d")!;
  x.fillStyle = "#8c8c8c"; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1100; i++) {
    const y = Math.random() * 256;
    x.strokeStyle = `rgba(${Math.random() > 0.5 ? "255,255,255" : "0,0,0"},${(0.03 + Math.random() * 0.07).toFixed(3)})`;
    x.beginPath(); x.moveTo(0, y); x.lineTo(256, y); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  return t;
}

function glowMap() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(127,216,166,.9)");
  g.addColorStop(0.35, "rgba(47,162,104,.35)");
  g.addColorStop(1, "rgba(47,162,104,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function receiptMap() {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 640;
  const x = c.getContext("2d")!;
  // solid dark plate so it reads against the light page
  x.beginPath(); x.roundRect(6, 6, 1012, 628, 22); x.closePath();
  x.fillStyle = "rgba(9,13,10,.96)"; x.fill();
  x.strokeStyle = "#2fa268"; x.lineWidth = 5; x.stroke();
  x.beginPath(); x.roundRect(20, 20, 984, 600, 14); x.closePath();
  x.strokeStyle = "rgba(127,216,166,.35)"; x.lineWidth = 2; x.stroke();
  x.fillStyle = "#d9f7e6";
  x.font = "600 58px Menlo,monospace";
  x.fillText("MANDATE · RECEIPT", 62, 118);
  x.strokeStyle = "rgba(127,216,166,.3)";
  x.beginPath(); x.moveTo(62, 152); x.lineTo(962, 152); x.stroke();
  x.fillStyle = "#9fe8c0";
  x.font = "44px Menlo,monospace";
  x.fillText("TX       0x7f3a…9e0b", 62, 232);
  x.fillText("BLOCK    21,384,921", 62, 300);
  x.fillText("SLIPPAGE 0.081% ≤ 0.30%", 62, 368);
  x.fillStyle = "#7fd8a6";
  x.font = "600 46px Menlo,monospace";
  x.fillText("SETTLED ✓ WITHIN TOLERANCE", 62, 448);
  x.fillStyle = "#baf0d2";
  for (let bx = 62; bx < 940;) {
    const w = 4 + Math.random() * 18;
    if (Math.random() > 0.4) x.fillRect(bx, 496, w, 88);
    bx += w + 6;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* The hero object: machined titanium slab, emerald channel, sliding panels,
   receipt stamp. Scroll drives a lerped progress so it is always mid-morph. */
function Hero3D() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const stageEl = document.querySelector<HTMLElement>(".stage-3d");
    const hero = document.getElementById("hero");
    const sticky = document.querySelector<HTMLElement>(".hero-sticky");
    const obj = document.getElementById("obj");
    if (!stageEl || !hero) return;

    const canvas = document.createElement("canvas");
    const contextAttributes: WebGLContextAttributes = {
      alpha: true,
      antialias: true,
      depth: true,
      powerPreference: "high-performance",
    };
    const context = canvas.getContext("webgl2", contextAttributes)
      ?? canvas.getContext("webgl", contextAttributes);
    // Keep the fully functional CSS card when WebGL is unavailable instead of
    // asking Three.js to create a renderer and flooding the console with errors.
    if (!context) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        context,
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return; // no WebGL → keep the CSS card
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.className = "gl";
    stageEl.appendChild(renderer.domElement);
    if (obj) obj.style.display = "none";

    const shadow = document.createElement("div");
    shadow.className = "obj-shadow";
    stageEl.appendChild(shadow);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 30);
    camera.position.set(0, 0, 4.7);
    scene.environment = makeEnv(renderer);

    const group = new THREE.Group();
    group.position.x = -0.15;
    scene.add(group);

    const ti = new THREE.MeshPhysicalMaterial({
      color: 0x6b736d, metalness: 1, roughness: 0.24,
      roughnessMap: brushedMap(), envMapIntensity: 1.8,
      clearcoat: 1, clearcoatRoughness: 0.15,
      iridescence: 0.4, iridescenceIOR: 1.3,
    });

    // emerald core: faceted crystal + counter-rotating wireframe shell + layered glow
    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.3, 1),
      new THREE.MeshStandardMaterial({ color: 0x0f2318, emissive: 0x2fa268, emissiveIntensity: 1.6, flatShading: true }),
    );
    group.add(core);
    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.44, 1),
      new THREE.MeshBasicMaterial({ color: 0x2fa268, wireframe: true, transparent: true, opacity: 0.45 }),
    );
    group.add(shell);
    const haloSoft = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap(), transparent: true, depthWrite: false, opacity: 0.3,
    }));
    haloSoft.scale.setScalar(2.4);
    group.add(haloSoft);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6,
    }));
    halo.scale.setScalar(1.7);
    group.add(halo);
    const glow = new THREE.PointLight(0x2fa268, 1, 7);
    glow.position.z = 0.4;
    group.add(glow);

    // orbiting emerald motes for depth
    const pN = 160, pPos = new Float32Array(pN * 3);
    for (let i = 0; i < pN; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const rr = 1.75 + Math.random() * 0.7;
      pPos[i * 3] = rr * Math.sin(ph) * Math.cos(th);
      pPos[i * 3 + 1] = rr * Math.sin(ph) * Math.sin(th) * 0.75;
      pPos[i * 3 + 2] = rr * Math.cos(ph) * 0.6;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x2fa268, size: 0.028, map: glowMap(), transparent: true, depthWrite: false, opacity: 0.4,
    });
    const motes = new THREE.Points(pGeo, pMat);
    group.add(motes);

    // three machined gimbal rings — graduation notches, pivot bearings, and an
    // emerald ignition when each one locks into alignment
    const bearingGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.1, 20);
    const notchGeo = new THREE.BoxGeometry(0.085, 0.03, 0.105);
    const notchMat = new THREE.MeshStandardMaterial({ color: 0x2c302d, metalness: 0.95, roughness: 0.35 });
    const rings = [
      { R: 0.74, tube: 0.05, axis: new THREE.Vector3(1, 0.3, 0).normalize(), speed: 0.9, s: 0.05, e: 0.3 },
      { R: 1.04, tube: 0.055, axis: new THREE.Vector3(0, 1, 0.4).normalize(), speed: -1.15, s: 0.35, e: 0.6 },
      { R: 1.34, tube: 0.06, axis: new THREE.Vector3(0.5, 0, 1).normalize(), speed: 1.4, s: 0.62, e: 0.85 },
    ].map((cfg, i) => {
      const mat = ti.clone();
      mat.emissive.set(0x2fa268);
      mat.emissiveIntensity = 0;
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(cfg.R, cfg.tube, 24, 128), mat);
      for (let k = 0; k < 20; k++) {
        const th = (k / 20) * Math.PI * 2;
        const n = new THREE.Mesh(notchGeo, notchMat);
        n.position.set(Math.cos(th) * (cfg.R + cfg.tube * 0.55), Math.sin(th) * (cfg.R + cfg.tube * 0.55), 0);
        n.rotation.z = th + Math.PI / 2;
        mesh.add(n);
      }
      for (const sx of [-1, 1]) {
        const b = new THREE.Mesh(bearingGeo, ti);
        b.rotation.z = Math.PI / 2;
        b.position.x = sx * cfg.R;
        mesh.add(b);
      }
      group.add(mesh);
      return { ...cfg, mesh, mat, phase: i * 2.1, clicked: false, flash: 0 };
    });
    const qSpin = new THREE.Quaternion(), qRest = new THREE.Quaternion();

    const receiptTex = receiptMap();
    receiptTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const receipt = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.78),
      new THREE.MeshBasicMaterial({ map: receiptTex, transparent: true, opacity: 0 }),
    );
    receipt.position.set(0.85, -0.62, 0.95);
    receipt.rotation.z = -0.05;
    receipt.visible = false;
    group.add(receipt);

    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(2, 3, 4);
    const fill = new THREE.DirectionalLight(0x7fd8a6, 0.5);
    fill.position.set(-3, -2, 2);
    scene.add(key, fill, new THREE.AmbientLight(0xffffff, 0.3));

    let targetP = 0, prog = 0, ptX = 0, ptY = 0, rx = 0, ry = 0, punch = 0, last = -1, raf = 0, stamped = false, baseZ = 4.7;
    const clock = new THREE.Clock();
    const pointerHost = sticky ?? stageEl;

    const onScroll = () => {
      const total = hero.offsetHeight - innerHeight;
      targetP = clamp(-hero.getBoundingClientRect().top / (total || 1), 0, 1);
    };
    const onPointer = (e: PointerEvent) => {
      const r = pointerHost.getBoundingClientRect();
      ptX = (e.clientX - r.left) / r.width - 0.5;
      ptY = (e.clientY - r.top) / r.height - 0.5;
    };
    const onLeave = () => { ptX = 0; ptY = 0; };

    const size = () => {
      const w = stageEl.clientWidth, h = stageEl.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // pull the camera back until the 2.8-unit gyro floats at ~66% height / ~80% width
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      baseZ = Math.max((2.8 / 0.66) / (2 * tan), (2.8 / 0.8) / (2 * tan * camera.aspect));
      camera.position.z = baseZ;
      camera.updateProjectionMatrix();
    };

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = clock.getElapsedTime();
      renderer.toneMappingExposure = document.documentElement.dataset.theme === "dark" ? 1.0 : 1.15;
      prog += (targetP - prog) * 0.07; // mass: always easing toward the scroll target

      const st = Math.min(Math.floor(targetP * 6), 5);
      if (st !== last) { punch = 1; last = st; } // magnetic-snap tick
      punch *= 0.87;

      rx += ((ptY * -0.2 + (prog - 0.5) * -0.1 + Math.sin(t * 0.6) * 0.015) - rx) * 0.08;
      ry += ((ptX * 0.42 - 0.22 + prog * 0.44 + Math.sin(t * 0.4) * 0.02) - ry) * 0.08;
      group.rotation.set(rx, ry, ry * -0.05);
      camera.position.z = baseZ - punch * 0.12;
      key.position.set(2 + ptX * 3, 3 - ptY * 2, 4);

      const sp = ss(prog, 0.86, 0.95);

      // rings: free spin → slerp into locked alignment; ignite emerald on lock
      for (const r of rings) {
        const a = ss(prog, r.s, r.e);
        qSpin.setFromAxisAngle(r.axis, t * r.speed + r.phase);
        r.mesh.quaternion.copy(qSpin).slerp(qRest, a);
        if (a > 0.97 && !r.clicked) { r.clicked = true; r.flash = 1; punch = Math.max(punch, 0.7); }
        if (a < 0.5) r.clicked = false;
        r.flash *= 0.94;
        r.mat.emissiveIntensity = a * 0.35 + r.flash * 1.4 + sp * 0.5;
      }

      const pulse = 0.85 + Math.sin(t * 3.2) * 0.15;
      glow.intensity = (1 + prog * 1.6 + sp * 4) * pulse;
      (core.material as THREE.MeshStandardMaterial).emissiveIntensity = (1.4 + prog * 1.2 + sp * 2.5) * pulse;
      core.scale.setScalar(1 + sp * 0.35);
      core.rotation.set(t * 0.23, t * 0.4, 0);
      shell.rotation.set(-t * 0.3, -t * 0.5, 0);
      shell.scale.setScalar(1 + sp * 0.35);
      motes.rotation.y = t * 0.05;
      motes.rotation.z = t * 0.02;
      pMat.opacity = 0.3 + prog * 0.3;
      halo.material.opacity = 0.45 + prog * 0.25 + sp * 0.35;
      halo.scale.setScalar(1.7 + sp * 0.9 + Math.sin(t * 3.2) * 0.05);
      haloSoft.material.opacity = 0.25 + prog * 0.2 + sp * 0.3;
      haloSoft.scale.setScalar(2.4 + sp * 1);
      receipt.visible = sp > 0.001;
      receipt.position.z = 0.95 - sp * 0.65;
      (receipt.material as THREE.MeshBasicMaterial).opacity = sp;
      receipt.scale.setScalar(1.35 - sp * 0.35);
      if (sp > 0.99 && !stamped) { stamped = true; punch = Math.max(punch, 0.9); }
      if (sp < 0.5) stamped = false;

      if ("environmentRotation" in scene) {
        (scene as unknown as { environmentRotation: THREE.Euler }).environmentRotation.y = ptX * 0.6;
      }

      shadow.style.transform =
        `translateX(${(-50 + ry * 40).toFixed(1)}%) scale(${(1 + Math.abs(ry) * 0.7).toFixed(3)},${(1 + Math.abs(rx) * 0.5).toFixed(3)})`;
      shadow.style.opacity = clamp(0.55 - Math.abs(rx) * 0.8 - Math.abs(ry) * 0.3, 0.15, 0.55).toFixed(2);

      renderer.render(scene, camera);
    };

    // only render while the hero is near the viewport
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting) { if (!raf) tick(); }
        else if (raf) { cancelAnimationFrame(raf); raf = 0; }
      });
    }, { rootMargin: "120px" });

    const ro = new ResizeObserver(size);
    size(); onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    pointerHost.addEventListener("pointermove", onPointer);
    pointerHost.addEventListener("pointerleave", onLeave);
    io.observe(hero);
    ro.observe(stageEl);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      io.disconnect(); ro.disconnect();
      removeEventListener("scroll", onScroll);
      pointerHost.removeEventListener("pointermove", onPointer);
      pointerHost.removeEventListener("pointerleave", onLeave);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | undefined;
        if (mat) {
          Object.values(mat).forEach((v) => { if (v instanceof THREE.Texture) v.dispose(); });
          mat.dispose();
        }
      });
      scene.environment?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      shadow.remove();
      if (obj) obj.style.display = "";
    };
  }, []);
  return null;
}

/* Printed receipt the simulator ejects — grab it, flick it away. */
type RD = { tx?: string; block?: string; slip?: string; mev?: string; gas?: string; key: number };

function ReceiptCard() {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [data, setData] = useState<RD | null>(null);
  const [flung, setFlung] = useState(false);

  useEffect(() => {
    setHost(document.getElementById("sim-run"));
    let n = 0;
    const on = (e: Event) => {
      setFlung(false);
      setData({ ...(e as CustomEvent<Omit<RD, "key">>).detail, key: ++n });
    };
    window.addEventListener("mandate:receipt", on);
    return () => window.removeEventListener("mandate:receipt", on);
  }, []);

  if (!host || !data) return null;

  const row = (k: string, v?: string) => (
    <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span style={{ opacity: 0.55 }}>{k}</span>
      <span style={{ textAlign: "right", wordBreak: "break-all" }}>{v ?? "—"}</span>
    </div>
  );

  return createPortal(
    <AnimatePresence>
      <motion.div
        key={data.key}
        drag
        dragMomentum
        whileDrag={{ scale: 1.05 }}
        initial={{ y: -130, opacity: 0, rotate: -7 }}
        animate={flung
          ? { opacity: 0, transition: { delay: 0.15, duration: 0.4 } }
          : { y: 0, opacity: 1, rotate: -2, transition: { type: "spring", stiffness: 150, damping: 15 } }}
        exit={{ opacity: 0, scale: 0.9 }}
        onAnimationComplete={() => { if (flung) setData(null); }}
        onDragEnd={(_, info) => {
          if (Math.hypot(info.velocity.x, info.velocity.y) > 750) setFlung(true);
        }}
        style={{
          position: "absolute", top: 14, right: 22, width: 232, zIndex: 6,
          padding: "14px 16px 16px", background: "#fbfcf7", color: "#20261f",
          borderRadius: "3px 3px 0 0",
          fontFamily: '"Geist Mono",ui-monospace,monospace', fontSize: 11, lineHeight: 1.7,
          boxShadow: "0 26px 50px -18px rgba(0,0,0,.55)", cursor: "grab",
          backgroundImage: "repeating-linear-gradient(0deg,transparent 0 26px,rgba(28,122,77,.08) 26px 27px)",
          borderBottom: "2px dashed rgba(32,38,31,.3)", touchAction: "none",
        }}
      >
        <div style={{ fontSize: 10, letterSpacing: ".12em", color: "#1c7a4d", marginBottom: 8 }}>
          MANDATE · RECEIPT
        </div>
        {row("TX", data.tx)}
        {row("BLOCK", data.block)}
        {row("SLIP", data.slip)}
        {row("MEV", data.mev)}
        {row("GAS", data.gas)}
        <div style={{ marginTop: 10, color: "#1c7a4d", fontSize: 13 }}>✓ SETTLED</div>
        <div style={{ marginTop: 6, fontSize: 9, opacity: 0.4 }}>drag to inspect · flick to discard</div>
      </motion.div>
    </AnimatePresence>,
    host,
  );
}

export default function Fx() {
  return (
    <MotionConfig reducedMotion="user">
      <Hero3D />
      <ReceiptCard />
    </MotionConfig>
  );
}
