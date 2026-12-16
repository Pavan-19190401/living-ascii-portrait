(() => {
  "use strict";

  const canvas = document.getElementById("ascii-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });

  // Offscreen 1/4-resolution bloom canvas for silver-white highlight glow
  const bloomCanvas = document.createElement("canvas");
  const bloomCtx = bloomCanvas.getContext("2d");

  const dock = document.getElementById("controls-dock");
  const btnReplay = document.getElementById("replay-intro");
  const btnZoom = document.getElementById("toggle-zoom");
  const btnShimmer = document.getElementById("toggle-shimmer");
  const btnPhysics = document.getElementById("toggle-physics");
  const contrastInput = document.getElementById("contrast-range");
  const uploadInput = document.getElementById("image-upload");
  const btnDownload = document.getElementById("download-png");

  const CHAR_ASPECT = 0.62;
  const RAMP = " .:-;=+*?xX%8@#";

  // 3-phase cinematic entry timeline (matching the Instagram reel)
  const PHASE_MATERIALIZE_SEC = 3.6;
  const PHASE_HOLD_SEC = 2.0;
  const PHASE_ZOOM_SEC = 3.8;
  const FACE_ANCHOR_NX = 0.47; // Normalized horizontal face center in grid
  const FACE_ANCHOR_NY = 0.50; // Normalized vertical face center in grid
  const TARGET_FACE_ZOOM = 1.48;

  const state = {
    cols: 164,
    rows: 102,
    particles: [],
    shimmer: true,
    physics: true,
    contrast: 1.05,
    dpr: 1,
    width: 0,
    height: 0,
    fontSize: 10,
    cellW: 6,
    cellH: 10,
    originX: 0,
    originY: 0,
    introStartMs: null,
    cameraZoom: 1,
    zoomLockedFull: false,
    pointer: { x: -9999, y: -9999, active: false },
    ripples: [],
  };

  function hash2D(c, r) {
    const n = Math.sin(c * 127.1 + r * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function buildParticles(gridData) {
    state.cols = gridData.cols;
    state.rows = gridData.rows;
    let minRow = state.rows;
    let maxRow = 0;

    for (const [, r] of gridData.particles) {
      if (r < minRow) minRow = r;
      if (r > maxRow) maxRow = r;
    }
    const rowSpan = Math.max(1, maxRow - minRow);

    state.particles = gridData.particles.map(([col, row, ch, lum], idx) => {
      const h1 = hash2D(col, row);
      const h2 = hash2D(col + 17, row + 53);
      const ny = (row - minRow) / rowSpan;
      // Organic noisy leading edge: top-to-bottom wave with per-particle scatter & slight highlight lead
      const lumLead = (lum / 255) * 0.05;
      const revealStart = Math.max(
        0,
        Math.min(0.84, ny * 0.72 + (h1 - 0.5) * 0.19 - lumLead)
      );
      const revealDur = 0.12 + h2 * 0.11;

      return {
        col,
        row,
        ch,
        lum,
        homeX: 0,
        homeY: 0,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        phase: (col * 0.23 + row * 0.17 + (idx % 13) * 0.41) % (Math.PI * 2),
        flickerSeed: (col * 73 + row * 139) % 97,
        revealStart,
        revealDur,
        spawnOffsetX: (h1 - 0.5) * 18,
        spawnOffsetY: -10 - h2 * 22,
        sparkChar: RAMP[Math.min(RAMP.length - 1, Math.max(1, Math.floor(h2 * 6) + 2))],
      };
    });

    layoutParticles(true);
    restartIntro();
  }

  function restartIntro() {
    state.introStartMs = null;
    state.cameraZoom = 1;
    state.zoomLockedFull = false;
    btnZoom.textContent = "Zoom: Face";
    btnZoom.classList.add("active");
    for (const p of state.particles) {
      p.x = p.homeX;
      p.y = p.homeY;
      p.vx = 0;
      p.vy = 0;
    }
  }

  function layoutParticles(snapToHome = false) {
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = window.innerWidth;
    state.height = window.innerHeight;

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    // 1/4-resolution offscreen bloom buffer
    bloomCanvas.width = Math.max(64, Math.floor(state.width * 0.25));
    bloomCanvas.height = Math.max(64, Math.floor(state.height * 0.25));

    const maxW = state.width * 0.88;
    const maxH = state.height * 0.90;
    const fontByW = maxW / (state.cols * CHAR_ASPECT);
    const fontByH = maxH / state.rows;

    state.fontSize = Math.max(4, Math.min(fontByW, fontByH));
    state.cellW = state.fontSize * CHAR_ASPECT;
    state.cellH = state.fontSize;

    const totalW = state.cols * state.cellW;
    const totalH = state.rows * state.cellH;
    state.originX = (state.width - totalW) * 0.5;
    state.originY = (state.height - totalH) * 0.5;

    for (const p of state.particles) {
      p.homeX = state.originX + p.col * state.cellW + state.cellW * 0.5;
      p.homeY = state.originY + p.row * state.cellH + state.cellH * 0.5;
      if (snapToHome) {
        p.x = p.homeX;
        p.y = p.homeY;
        p.vx = 0;
        p.vy = 0;
      }
    }
  }

  function sampleImageToGrid(img) {
    const cols = 164;
    const rows = Math.max(40, Math.round(cols * CHAR_ASPECT * (img.height / img.width)));
    const off = document.createElement("canvas");
    off.width = cols;
    off.height = rows;
    const octx = off.getContext("2d");
    octx.fillStyle = "#000000";
    octx.fillRect(0, 0, cols, rows);
    octx.drawImage(img, 0, 0, cols, rows);

    const { data } = octx.getImageData(0, 0, cols, rows);
    const particles = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 4;
        const luma = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        if (luma < 0.045) continue;
        const t = Math.min(1, Math.max(0, (luma - 0.045) / 0.955));
        const tg = Math.pow(t, 0.95);
        const charIdx = Math.min(RAMP.length - 1, Math.max(1, Math.round(tg * (RAMP.length - 1))));
        const lum = Math.round(32 + Math.pow(tg, 0.88) * 223);
        particles.push([c, r, RAMP[charIdx], lum]);
      }
    }
    buildParticles({ cols, rows, particles });
  }

  function screenToWorld(sx, sy) {
    const anchorX = state.originX + state.cols * state.cellW * FACE_ANCHOR_NX;
    const anchorY = state.originY + state.rows * state.cellH * FACE_ANCHOR_NY;
    const targetX = state.width * 0.5;
    const targetY = state.height * 0.5;
    const z = state.cameraZoom;
    const blend = z > 1.001 ? Math.min(1, (z - 1) / (TARGET_FACE_ZOOM - 1)) : 0;
    const cx = anchorX * blend + targetX * (1 - blend);
    const cy = anchorY * blend + targetY * (1 - blend);
    return {
      x: (sx - targetX) / z + cx,
      y: (sy - targetY) / z + cy,
    };
  }

  function updateCamera(elapsedSec) {
    if (state.zoomLockedFull) {
      state.cameraZoom += (1.0 - state.cameraZoom) * 0.08;
      return;
    }
    const zoomStart = PHASE_MATERIALIZE_SEC + PHASE_HOLD_SEC;
    if (elapsedSec <= zoomStart) {
      state.cameraZoom = 1.0;
    } else {
      const zt = Math.min(1, (elapsedSec - zoomStart) / PHASE_ZOOM_SEC);
      state.cameraZoom = 1.0 + (TARGET_FACE_ZOOM - 1.0) * easeInOutCubic(zt);
    }
  }

  function updatePhysics(nowSec) {
    const pointerRadius = Math.max(50, state.fontSize * 9.0) / state.cameraZoom;
    const pointerRadiusSq = pointerRadius * pointerRadius;
    const spring = 0.11;
    const damping = 0.78;

    const worldPtr = state.pointer.active
      ? screenToWorld(state.pointer.x, state.pointer.y)
      : null;

    for (let i = state.ripples.length - 1; i >= 0; i--) {
      state.ripples[i].radius += 9 / state.cameraZoom;
      state.ripples[i].strength *= 0.94;
      if (state.ripples[i].strength < 0.04) {
        state.ripples.splice(i, 1);
      }
    }

    for (const p of state.particles) {
      if (state.physics) {
        if (worldPtr) {
          const dx = p.x - worldPtr.x;
          const dy = p.y - worldPtr.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < pointerRadiusSq && distSq > 0.001) {
            const dist = Math.sqrt(distSq);
            const force = (1 - dist / pointerRadius) * 2.4;
            p.vx += (dx / dist) * force;
            p.vy += (dy / dist) * force;
          }
        }

        for (const rip of state.ripples) {
          const dx = p.x - rip.x;
          const dy = p.y - rip.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const band = Math.abs(dist - rip.radius);
          if (band < 32 && dist > 0.001) {
            const push = (1 - band / 32) * rip.strength * 2.2;
            p.vx += (dx / dist) * push;
            p.vy += (dy / dist) * push;
          }
        }

        p.vx += (p.homeX - p.x) * spring;
        p.vy += (p.homeY - p.y) * spring;
        p.vx *= damping;
        p.vy *= damping;
        p.x += p.vx;
        p.y += p.vy;
      } else {
        p.x = p.homeX;
        p.y = p.homeY;
      }

      if (state.shimmer) {
        p.x += Math.sin(nowSec * 1.15 + p.phase) * 0.18;
        p.y += Math.cos(nowSec * 0.95 + p.phase) * 0.14;
      }
    }
  }

  function renderFrame(timeMs) {
    if (state.introStartMs === null) {
      state.introStartMs = timeMs;
    }
    const elapsedSec = (timeMs - state.introStartMs) * 0.001;
    const nowSec = timeMs * 0.001;
    const introProgress = Math.min(1, elapsedSec / PHASE_MATERIALIZE_SEC);

    updateCamera(elapsedSec);
    updatePhysics(nowSec);

    // Clear main canvas
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, state.width, state.height);

    // Clear 1/4-res bloom canvas
    bloomCtx.setTransform(1, 0, 0, 1, 0, 0);
    bloomCtx.clearRect(0, 0, bloomCanvas.width, bloomCanvas.height);

    // Compute camera transform centered toward face during zoom
    const anchorX = state.originX + state.cols * state.cellW * FACE_ANCHOR_NX;
    const anchorY = state.originY + state.rows * state.cellH * FACE_ANCHOR_NY;
    const targetX = state.width * 0.5;
    const targetY = state.height * 0.5;
    const z = state.cameraZoom;
    const blend = z > 1.001 ? Math.min(1, (z - 1) / (TARGET_FACE_ZOOM - 1)) : 0;
    const camCenterX = anchorX * blend + targetX * (1 - blend);
    const camCenterY = anchorY * blend + targetY * (1 - blend);

    ctx.save();
    ctx.translate(targetX, targetY);
    ctx.scale(z, z);
    ctx.translate(-camCenterX, -camCenterY);

    bloomCtx.save();
    bloomCtx.scale(0.25, 0.25);
    bloomCtx.translate(targetX, targetY);
    bloomCtx.scale(z, z);
    bloomCtx.translate(-camCenterX, -camCenterY);

    const fontDecl = `600 ${state.fontSize.toFixed(2)}px Consolas, "Courier New", monospace`;
    ctx.font = fontDecl;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    bloomCtx.font = fontDecl;
    bloomCtx.textAlign = "center";
    bloomCtx.textBaseline = "middle";

    const contrast = state.contrast;
    const shimmerOn = state.shimmer;

    for (const p of state.particles) {
      // Phase 1 materialization visibility check
      let revealAlpha = 1;
      let drawX = p.x;
      let drawY = p.y;
      let ch = p.ch;
      let sparkBoost = 0;

      if (introProgress < 1) {
        const localT = (introProgress - p.revealStart) / p.revealDur;
        if (localT <= 0) continue;
        if (localT < 1) {
          const eased = easeOutCubic(localT);
          revealAlpha = eased;
          drawX = p.x + p.spawnOffsetX * (1 - eased);
          drawY = p.y + p.spawnOffsetY * (1 - eased);
          if (localT < 0.45) {
            ch = p.sparkChar;
            sparkBoost = (1 - localT / 0.45) * 65;
          }
        }
      }

      let lum = p.lum;
      if (shimmerOn) {
        lum += Math.sin(nowSec * 1.8 + p.phase) * 11;
      }
      lum = Math.max(18, Math.min(255, Math.round((lum - 115) * contrast + 115 + sparkBoost)));

      if (shimmerOn && revealAlpha >= 1 && lum > 55 && lum < 175) {
        const tick = Math.floor(nowSec * 4 + p.flickerSeed) % 41;
        if (tick === 0) {
          const idx = RAMP.indexOf(ch);
          if (idx > 1 && idx < RAMP.length - 1) {
            ch = RAMP[idx + (p.flickerSeed % 2 === 0 ? 1 : -1)];
          }
        }
      }

      const alphaLum = Math.round(lum * revealAlpha);
      if (alphaLum < 10) continue;

      ctx.fillStyle = `rgb(${alphaLum},${alphaLum},${alphaLum})`;
      ctx.fillText(ch, drawX, drawY);

      // Feed bright highlights into 1/4-res bloom canvas
      if (alphaLum > 135) {
        const glowVal = Math.min(255, Math.round((alphaLum - 135) * 1.45));
        bloomCtx.fillStyle = `rgb(${glowVal},${glowVal},${glowVal})`;
        bloomCtx.fillText(ch, drawX, drawY);
      }
    }

    bloomCtx.restore();
    ctx.restore();

    // Composite silver-white highlight bloom onto main canvas
    ctx.save();
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.42;
    ctx.filter = "blur(5px)";
    ctx.drawImage(bloomCanvas, 0, 0, state.width, state.height);
    ctx.restore();

    requestAnimationFrame(renderFrame);
  }

  function exportHighResPNG() {
    const out = document.createElement("canvas");
    const size = 1600;
    out.width = size;
    out.height = size;
    const octx = out.getContext("2d");

    octx.fillStyle = "#000000";
    octx.fillRect(0, 0, size, size);

    const fontSize = (size * 0.88) / Math.max(state.cols * CHAR_ASPECT, state.rows);
    const cellW = fontSize * CHAR_ASPECT;
    const cellH = fontSize;
    const ox = (size - state.cols * cellW) * 0.5;
    const oy = (size - state.rows * cellH) * 0.5;

    octx.font = `600 ${fontSize.toFixed(2)}px Consolas, "Courier New", monospace`;
    octx.textAlign = "center";
    octx.textBaseline = "middle";

    for (const p of state.particles) {
      const lum = Math.max(18, Math.min(255, Math.round((p.lum - 115) * state.contrast + 115)));
      octx.fillStyle = `rgb(${lum},${lum},${lum})`;
      octx.fillText(
        p.ch,
        ox + p.col * cellW + cellW * 0.5,
        oy + p.row * cellH + cellH * 0.5
      );
    }

    const link = document.createElement("a");
    link.download = "living-ascii-portrait.png";
    link.href = out.toDataURL("image/png");
    link.click();
  }

  // Event listeners
  window.addEventListener("resize", () => layoutParticles(true));

  canvas.addEventListener("pointermove", (e) => {
    state.pointer.x = e.clientX;
    state.pointer.y = e.clientY;
    state.pointer.active = true;
  });

  canvas.addEventListener("pointerleave", () => {
    state.pointer.active = false;
  });

  canvas.addEventListener("pointerdown", (e) => {
    const wp = screenToWorld(e.clientX, e.clientY);
    state.ripples.push({
      x: wp.x,
      y: wp.y,
      radius: 4,
      strength: 1.6,
    });
  });

  function toggleZoomMode() {
    state.zoomLockedFull = !state.zoomLockedFull;
    btnZoom.classList.toggle("active", !state.zoomLockedFull);
    btnZoom.textContent = state.zoomLockedFull ? "Zoom: Full" : "Zoom: Face";
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "h" || e.key === "H") {
      dock.classList.toggle("visible");
    } else if (e.key === "r" || e.key === "R") {
      restartIntro();
    } else if (e.key === "z" || e.key === "Z") {
      toggleZoomMode();
    }
  });

  btnReplay.addEventListener("click", restartIntro);
  btnZoom.addEventListener("click", toggleZoomMode);

  btnShimmer.addEventListener("click", () => {
    state.shimmer = !state.shimmer;
    btnShimmer.classList.toggle("active", state.shimmer);
    btnShimmer.textContent = `Shimmer: ${state.shimmer ? "On" : "Off"}`;
  });

  btnPhysics.addEventListener("click", () => {
    state.physics = !state.physics;
    btnPhysics.classList.toggle("active", state.physics);
    btnPhysics.textContent = `Physics: ${state.physics ? "On" : "Off"}`;
  });

  contrastInput.addEventListener("input", () => {
    state.contrast = parseFloat(contrastInput.value);
  });

  uploadInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => sampleImageToGrid(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  btnDownload.addEventListener("click", exportHighResPNG);

  if (window.ASCII_PORTRAIT_DATA) {
    buildParticles(window.ASCII_PORTRAIT_DATA);
    requestAnimationFrame(renderFrame);
  }
})();
