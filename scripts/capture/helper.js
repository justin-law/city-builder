// Capture helpers for visual checks (development only): served by receiver.cjs and evaluated in the game's page.
//   look(x, y, zoom, yaw?)          point the camera (also sets the level of detail the frame loop would)
//   shot(name, x, y, zoom, yaw?)    save the game canvas
//   uiShot(name, {boot?, crop?})    save the canvas with the HTML interface drawn over it, at 2x
// They work in a hidden tab, where the browser pauses the game's frame loop and CSS transitions.
(() => {
  const post = async (name, canvas) => (await fetch('http://localhost:5199/?name=' + name, { method: 'POST', body: canvas.toDataURL('image/png') })).status + ' ' + canvas.width + 'x' + canvas.height;
  if (!document.getElementById('notrans')) { const s = document.createElement('style'); s.id = 'notrans'; s.textContent = '* { transition: none !important; }'; document.head.appendChild(s); }

  window.look = (x, y, z, yaw) => {
    const v = game.view; v.resize(); v.target = { x, y }; v.zoom = z; if (yaw !== undefined) v.yaw = yaw; v.updateCamera();
    game.trees.frame(v, true);
    if (game.water) game.water.scale.y = Math.max(1, z / 500);
    if (game.drawPlots) { game.tools.draftInfo(); game.drawPlots(); }
    const d = z > 1200 ? 2 : z > 450 ? 1 : 0; game.cars.setDetail(d); game.buses.setDetail(d);
    if (game.drawZones) game.drawZones(game.tools.tool === 'zone' || game.hud.zoneView);
    v.frame(true);
  };
  window.shot = async (name, x, y, z, yaw) => { look(x, y, z, yaw); return post(name, game.view.renderer.domElement); };

  window.uiShot = async (name, opts = {}) => {
    const W = innerWidth, H = innerHeight, K = 2;
    if (window._font === undefined) {
      // Inline the interface's web fonts (the Latin faces), or the snapshot falls back to system fonts.
      let css = '';
      for (const sh of document.styleSheets) { let rules = []; try { rules = [...sh.cssRules]; } catch {}
        for (const r of rules) {
          const t = r.cssText, m = /url\(["']?([^"')]*(barlow(?:-condensed)?)-latin-(\d+)-normal\.woff2)["']?\)/.exec(t); if (r.constructor.name !== 'CSSFontFaceRule' || !m) continue;
          const fam = m[2] === 'barlow' ? 'Barlow' : 'Barlow Condensed', wt = m[3];
          const u8 = new Uint8Array(await (await fetch(new URL(m[1], sh.href || location.href).href)).arrayBuffer()); let bin = ''; for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode(...u8.subarray(i, i + 8192));
          css += `@font-face { font-family: '${fam}'; font-weight: ${wt}; src: url(data:font/woff2;base64,${btoa(bin)}) format('woff2'); }
`;
        } }
      window._font = css;
    }
    const styleOf = (cs) => { let s = ''; for (const p of cs) s += `${p}:${cs.getPropertyValue(p)};`; return s; };
    const clone = (el) => {
      if (el.nodeType === 3) return document.createTextNode(el.nodeValue);
      if (el.nodeType !== 1) return null;
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return null;
      const c = el.cloneNode(false);
      c.setAttribute('style', styleOf(cs));
      const kids = [];
      for (const [pseudo, at] of [['::before', 0], ['::after', 1]]) { const ps = getComputedStyle(el, pseudo); if (ps.content && ps.content !== 'none' && ps.content !== 'normal') { const s = document.createElement('span'); s.setAttribute('style', styleOf(ps)); const t = ps.content.replace(/^["']|["']$/g, ''); if (t) s.textContent = t; kids.push([at, s]); } }
      let into = c;
      if (el.scrollTop > 0) { into = document.createElement('div'); into.setAttribute('style', `margin-top:${-el.scrollTop}px;display:${cs.display};flex-direction:${cs.flexDirection};gap:${cs.gap};`); c.appendChild(into); }
      for (const k of kids) if (k[0] === 0) into.appendChild(k[1]);
      for (const ch of el.childNodes) { const cc = clone(ch); if (cc) into.appendChild(cc); }
      for (const k of kids) if (k[0] === 1) into.appendChild(k[1]);
      return c;
    };
    const root = document.createElement('div'); root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml'); root.setAttribute('style', `position:relative;width:${W}px;height:${H}px;overflow:hidden;font:500 13.5px/1.4 Barlow,sans-serif;color:#edf3f8;`);
    const st = document.createElement('style'); st.textContent = window._font; root.appendChild(st);
    for (const el of document.body.children) { if (el.id === 'game' || el.tagName === 'SCRIPT' || (el.id === 'boot' && !opts.boot)) continue; const c = clone(el); if (c) root.appendChild(c); }
    const xml = new XMLSerializer().serializeToString(root);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W * K}" height="${H * K}" viewBox="0 0 ${W} ${H}"><foreignObject x="0" y="0" width="${W}" height="${H}">${xml}</foreignObject></svg>`;
    const img = new Image(); await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg load failed')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    await new Promise((r) => setTimeout(r, 200));
    let c = document.createElement('canvas'); c.width = W * K; c.height = H * K; const g = c.getContext('2d');
    if (!opts.boot) { game.view.frame(true); g.drawImage(game.view.renderer.domElement, 0, 0, c.width, c.height); }
    g.drawImage(img, 0, 0);
    if (opts.crop) { const [x, y, w, h] = opts.crop.map((v) => v * K); const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; c2.getContext('2d').drawImage(c, x, y, w, h, 0, 0, w, h); c = c2; }
    return post(name, c);
  };
  return 'helpers ready';
})()
