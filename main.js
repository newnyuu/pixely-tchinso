(async () => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') e.className = v; else e.setAttribute(k, v);
    }
    e.append(...kids);
    return e;
  };

  /* ---------- 설정, 문구, 폰트, 이미지 불러오기 ---------- */
  let L;
  try { L = await (await fetch('layout.json')).json(); }
  catch { $('#msg').textContent = 'layout.json을 불러오지 못했어요. Live Server로 열었는지 확인해 주세요.'; return; }
  let C = { copyButtons: [], help: { title: '이용안내', items: [] } };
  try { C = { ...C, ...(await (await fetch('content.json')).json()) }; }
  catch (e) {
    console.error('content.json 오류:', e);
    $('#msg').textContent = 'content.json을 읽지 못했어요. 쉼표나 따옴표 같은 문법 오류가 없는지 확인해 주세요.';
  }

  await Promise.allSettled(Object.values(L.fonts).map(async (f) => {
    const ff = new FontFace(f.family, `url("${f.file}")`);
    await ff.load();
    document.fonts.add(ff);
  }));

  const loadImg = (src, cors = false) => new Promise((res) => {
    const i = new Image();
    if (cors) i.crossOrigin = 'anonymous';
    i.onload = () => res(i); i.onerror = () => res(null); i.src = src;
  });
  // 하트 같은 SVG 아이콘은 경로(path)만 꺼내서 직접 그려요. (색을 자유롭게 바꾸기 위해서)
  const loadIcon = async (url) => {
    try {
      const t = await (await fetch(url)).text();
      const svg = new DOMParser().parseFromString(t, 'image/svg+xml').querySelector('svg');
      const vb = (svg.getAttribute('viewBox') || '0 0 512 512').trim().split(/[\s,]+/).map(Number);
      const paths = [...svg.querySelectorAll('path')].map((p) => new Path2D(p.getAttribute('d')));
      return paths.length ? { vb, paths } : null;
    } catch { return null; }
  };

  const bg = await loadImg(L.canvas.background);
  const memberImgs = await Promise.all(L.right.members.items.map(async (it) => ({ off: await loadImg(it.off), on: await loadImg(it.on) })));
  const heart = await loadIcon(L.right.drama.icon);

  const W = L.canvas.width, H = L.canvas.height;
  const cv = $('#cv'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  /* ---------- 상태 ---------- */
  const S = { nickname: '', account: '', age: '', breakup: '', tweet: new Set(), etc: '',
              genre: '', genreText: '', ng: '', ngText: '', memo: '',
              photo: null, zoom: 1, offX: 0, offY: 0,
              members: new Set(), videoThumb: null, videoTitle: '',
              chemi: '', chemiText: '', drama: new Set() };

  /* ---------- 안내 문구 ---------- */
  let tt;
  const toast = (msg, ms) => {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), ms || L.notice.durationMs || 2000);
  };
  let lastMsg = -1;
  const tooLong = () => {
    const n = L.notice.texts.length;
    let i;
    do { i = Math.floor(Math.random() * n); } while (n > 1 && i === lastMsg);
    lastMsg = i;
    return L.notice.texts[i];
  };
  const EMOJI = /[\u{1F300}-\u{1FAFF}]/gu; // 이모지 블록(U+1F300~U+1FAFF)만 막아요

  /* ---------- 글자 맞춤(자동 축소) ---------- */
  const fontStr = (key, size) => `${size}px "${L.fonts[key].family}", sans-serif`;
  const wrap = (text, maxW) => {
    const lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const ch of para) {
        if (line && ctx.measureText(line + ch).width > maxW) { lines.push(line); line = ch; }
        else line += ch;
      }
      lines.push(line);
    }
    return lines;
  };
  const fitText = (text, key, w, h, lh = 1.3) => {
    const sizes = [L.textFit.baseSize];
    for (let s = L.textFit.shrinkRange[0]; s >= L.textFit.shrinkRange[1]; s--) sizes.push(s);
    for (const size of sizes) {
      ctx.font = fontStr(key, size);
      const lines = wrap(text, w);
      if (lines.length * size * lh <= h + 0.5) return { size, lines, lh };
    }
    return null;
  };
  // 정해진 줄 수를 넘으면 마지막 줄 끝을 …으로 줄여요. (ctx.font를 먼저 지정해야 해요)
  const ellipsis = (text, w, maxLines) => {
    const all = wrap(text, w);
    if (all.length <= maxLines) return all;
    let last = all[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > w) last = last.slice(0, -1);
    return [...all.slice(0, maxLines - 1), last + '…'];
  };

  /* ---------- 그리기 ---------- */
  const INK = '#222222';
  const chipW = (text) => { ctx.font = fontStr('base', L.textFit.baseSize); return ctx.measureText(text).width + 24; };
  const chip = (text, x, y, selected, h = 36) => {
    const w = chipW(text);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2);
    if (selected) { ctx.fillStyle = L.theme.chipSelected; ctx.fill(); ctx.fillStyle = INK; }
    else { ctx.strokeStyle = L.theme.chipUnselected; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = L.theme.chipUnselected; }
    ctx.textBaseline = 'middle'; ctx.fillText(text, x + 12, y + h / 2 + 1);
    return w;
  };
  // 두 색을 그라데이션으로 칠한 칩 (색은 #RRGGBB 6자리로 적어 주세요)
  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  };
  const gradChip = (text, k, c1, c2) => {
    const { x, y, width: w, height: h, angle = -45 } = k;
    // 각도는 포토샵 기준이에요. -45는 왼쪽 위(앞 색)에서 오른쪽 아래(뒤 색)로 향해요.
    const rad = (angle * Math.PI) / 180;
    const dx = Math.cos(rad), dy = -Math.sin(rad);
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    const cx = x + w / 2, cy = y + h / 2;
    const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
    const sr = k.solidRatio ?? 0; // 양쪽 단색 구간의 비율 (0.35면 35% / 섞임 30% / 35%)
    g.addColorStop(0, c1); g.addColorStop(sr, c1); g.addColorStop(1 - sr, c2); g.addColorStop(1, c2);
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fillStyle = g; ctx.fill();

    // 글자가 칩보다 넓으면 12px까지 줄여요
    let s = k.fontSize || L.textFit.baseSize; ctx.font = fontStr('base', s);
    while (s > 12 && ctx.measureText(text).width > w - 8) { s--; ctx.font = fontStr('base', s); }

    // 칩이 밝으면 검은 글자, 어두우면 흰 글자. 외곽선 색은 글자 색에 맞춰 고정돼요.
    const blackText = (lum(c1) + lum(c2)) / 2 >= 0.55;
    // 글자의 실제 높이를 재서 칩의 세로 가운데에 맞춰요
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const m = ctx.measureText('가나다라마바사아자차카타파하');
    const tx = x + w / 2;
    const ty = y + h / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 + (k.textOffsetY || 0);
    const o = k.textOutline;
    if (o) {
      // 바깥쪽으로 정확히 o.width만큼 보이도록 2배 굵기로 먼저 그리고, 그 위에 글자를 올려요
      ctx.lineJoin = 'round'; ctx.lineWidth = o.width * 2;
      ctx.strokeStyle = blackText ? o.whenBlackText : o.whenWhiteText;
      ctx.strokeText(text, tx, ty);
      ctx.lineJoin = 'miter';
    }
    ctx.fillStyle = blackText ? INK : '#ffffff';
    ctx.fillText(text, tx, ty);
    ctx.textAlign = 'left';
    return w;
  };
  const oneLine = (text, r, key, size, dy = 0) => {
    let s = size; ctx.font = fontStr(key, s);
    while (s > 12 && ctx.measureText(text).width > r.w) { s--; ctx.font = fontStr(key, s); }
    ctx.fillStyle = INK; ctx.textBaseline = 'middle'; ctx.fillText(text, r.x, r.y + r.h / 2 + dy);
  };
  const block = (text, r, key, lh = 1.3, vcenter = false, dy = 0) => {
    if (!text) return;
    const f = fitText(text, key, r.w, r.h, lh); if (!f) return;
    const lineH = f.size * f.lh;
    const oy = vcenter ? (r.h - f.lines.length * lineH) / 2 : 0;
    ctx.font = fontStr(key, f.size); ctx.fillStyle = INK;
    ctx.textBaseline = vcenter ? 'middle' : 'top';
    f.lines.forEach((ln, i) =>
      ctx.fillText(ln, r.x, r.y + oy + dy + (vcenter ? (i + 0.5) * lineH : i * lineH)));
  };
  const frames = () => {
  const st = L.frames.style;
  for (const f of L.frames.list) {
    ctx.beginPath(); ctx.roundRect(f.x, f.y, f.w, f.h, st.radius);
    ctx.strokeStyle = st.stroke; ctx.lineWidth = st.lineWidth; ctx.stroke();
    if (!f.title) continue; // 제목이 비어 있으면(기본 소개) 제목을 그리지 않아요
    ctx.font = fontStr(st.titleFont, st.titleSize); ctx.fillStyle = st.titleColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(f.title, f.x + 16, f.y + (f.titleOffsetY ?? st.titleOffsetY ?? 28));
  }
};
  // 하트 아이콘 (아이콘 파일이 없으면 동그라미로 대신 그려요)
  const heartAt = (x, y, size, color) => {
    ctx.fillStyle = color;
    if (heart) {
      const [vx, vy, vw, vh] = heart.vb, s = size / Math.max(vw, vh);
      ctx.save();
      ctx.translate(x + (size - vw * s) / 2, y + (size - vh * s) / 2);
      ctx.scale(s, s); ctx.translate(-vx, -vy);
      heart.paths.forEach((p) => ctx.fill(p));
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.fill();
    }
  };

  let drawPv = () => {}; // 프로필 미리보기 그리기 (아래 폼 구성에서 채워져요)

  function draw() {
    const A = L.left, R = L.right;
    ctx.fillStyle = L.canvas.export.fill || '#fff'; ctx.fillRect(0, 0, W, H);
    if (bg) ctx.drawImage(bg, 0, 0, W, H); else { ctx.fillStyle = '#f2efe6'; ctx.fillRect(0, 0, W, H); }
    if (L.frames.draw) frames();

    /* ===== 왼쪽 ===== */
    const p = A.profile;
    ctx.save(); ctx.beginPath(); ctx.arc(p.x + p.size / 2, p.y + p.size / 2, p.size / 2, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = p.background; ctx.fillRect(p.x, p.y, p.size, p.size);
    if (S.photo) {
      const im = S.photo, s = Math.max(p.size / im.width, p.size / im.height) * S.zoom;
      const dw = im.width * s, dh = im.height * s;
      ctx.drawImage(im, p.x + (p.size - dw) / 2 + (S.offX / 100) * (dw - p.size) / 2,
                        p.y + (p.size - dh) / 2 + (S.offY / 100) * (dh - p.size) / 2, dw, dh);
    }
    ctx.restore();

    if (S.nickname) oneLine(S.nickname, A.nickname, A.nickname.font, A.nickname.size);
    if (S.account) oneLine('@' + S.account, A.account, A.account.font, A.account.size);

    const row = A.introRow;
    let rx = row.x;
    for (const key of ['age', 'breakup']) {
      ctx.font = fontStr('base', L.textFit.baseSize); ctx.fillStyle = INK; ctx.textBaseline = 'middle';
      ctx.fillText(A[key].label, rx, row.y + row.chipHeight / 2 + 1);
      rx += ctx.measureText(A[key].label).width + 10;
      if (S[key]) rx += chip(S[key], rx, row.y, true, row.chipHeight);
      rx += row.gap;
    }

    const T = A.tweetStyle, c = T.chips;
    let cx = c.x, cy = c.y;
    for (const o of T.options.filter((o) => o !== T.textOnlyFor)) {
      const w = chipW(o);
      if (cx + w > c.x + c.w) { cx = c.x; cy += c.chipHeight + c.gap; }
      chip(o, cx, cy, S.tweet.has(o), c.chipHeight); cx += w + c.gap;
    }
    const ey = cy + c.chipHeight + c.gap;
    const ew = chipW(T.textOnlyFor);
    const etcOn = S.tweet.has(T.textOnlyFor);
    chip(T.textOnlyFor, c.x, ey, etcOn, c.chipHeight);
    if (etcOn) {
      const tx = c.x + ew + 12;
      block(S.etc, { x: tx, y: ey, w: c.x + c.w - tx, h: c.chipHeight }, T.etc.font, 1.3, true, T.etc.offsetY || 0);
    }

    // 타장르 언급, NG요소: 칩 선택과 상관없이 입력한 내용은 항상 표시
    if (S.genre) chip(S.genre, A.otherGenre.choice.rightX - chipW(S.genre), A.otherGenre.choice.y, true, 32);
    block(S.genreText, A.otherGenre.text, 'input');
    if (S.ng) chip(S.ng, A.ng.choice.rightX - chipW(S.ng), A.ng.choice.y, true, 32);
    block(S.ngText, A.ng.text, 'input');
    block(S.memo, A.memo, A.memo.font, A.memo.lineHeight);

    /* ===== 오른쪽 ===== */
    const mb = R.members;
    mb.items.forEach((it, i) => {
      const x = mb.x + i * (mb.iconSize + mb.gap), y = mb.y, on = S.members.has(i);
      const im = on ? memberImgs[i].on : memberImgs[i].off;
      if (im) {
        const s = Math.min(mb.iconSize / im.width, mb.iconSize / im.height), w = im.width * s, h = im.height * s;
        ctx.drawImage(im, x + (mb.iconSize - w) / 2, y + (mb.iconSize - h) / 2, w, h);
      } else { // 이미지가 없을 때 임시로 그리는 모습
        ctx.beginPath(); ctx.roundRect(x, y, mb.iconSize, mb.iconSize, 16);
        ctx.fillStyle = on ? L.theme.chipSelected : '#DDDDDD'; ctx.fill();
        ctx.fillStyle = on ? INK : '#999999'; ctx.font = fontStr('base', 20);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(it.label, x + mb.iconSize / 2, y + mb.iconSize / 2 + 1);
        ctx.textAlign = 'left';
      }
    });

    const V = R.video, tw = V.thumb.w, th = Math.round(tw * 9 / 16);
    ctx.save(); ctx.beginPath(); ctx.roundRect(V.thumb.x, V.thumb.y, tw, th, 10); ctx.clip();
    ctx.fillStyle = '#EEEEEE'; ctx.fillRect(V.thumb.x, V.thumb.y, tw, th);
    if (S.videoThumb) {
      const im = S.videoThumb, s = Math.max(tw / im.width, th / im.height), dw = im.width * s, dh = im.height * s;
      ctx.drawImage(im, V.thumb.x + (tw - dw) / 2, V.thumb.y + (th - dh) / 2, dw, dh);
    }
    ctx.restore();
    if (S.videoTitle) {
      const vt = V.title;
      ctx.font = fontStr(vt.font, vt.size); ctx.fillStyle = INK; ctx.textBaseline = 'top'; ctx.textAlign = 'center';
      ellipsis(S.videoTitle, vt.w, vt.maxLines).forEach((ln, i) => ctx.fillText(ln, vt.x + vt.w / 2, vt.y + i * vt.size * 1.3));
      ctx.textAlign = 'left';
    }

    const D = R.drama, rw = D.rows;
    [...S.drama].sort((a, b) => a - b).forEach((idx, i) => {
      const ry = rw.y + i * rw.rowHeight;
      heartAt(rw.x, ry + (rw.rowHeight - rw.iconSize) / 2, rw.iconSize, D.iconColor);
      const tx = rw.x + rw.iconSize + rw.gap;
      oneLine(D.items[idx], { x: tx, y: ry, w: rw.x + rw.w - tx, h: rw.rowHeight }, 'input', L.textFit.baseSize);
    });

    const K = R.chemi;
    let ctx0 = K.chip.x;
    if (S.chemi) {
      const it = K.items.find((i) => i.name === S.chemi);
      const w = gradChip(it.name, K.chip, it.colors[0], it.colors[1]);
      ctx0 = K.chip.x + w + K.chip.gap;
    }
    if (S.chemiText) oneLine(S.chemiText, { x: ctx0, y: K.chip.y, w: K.text.right - ctx0, h: K.chip.height }, K.text.font, L.textFit.baseSize, K.text.offsetY || 0);

    const N = R.notice;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = N.color;
    N.lines.forEach((t, i) => {
      let s = N.size; ctx.font = fontStr(N.font, s);
      while (s > 10 && ctx.measureText(t).width > N.w) { s--; ctx.font = fontStr(N.font, s); }
      ctx.fillText(t, N.x, N.y + i * N.lineHeight);
    });
    ctx.textAlign = 'left';

    drawPv();
  }

  /* ---------- 입력칸 만들기 ---------- */
  // 글자 수 제한은 HTML의 maxlength 속성으로 걸고, 넘기려고 하면 토스트만 띄워요.
  function bindLimited(input, o) {
    input.setAttribute('maxlength', String(o.max));
    const clean = () => {
      let v = input.value;
      if (o.noEmoji) v = v.replace(EMOJI, '');
      if (o.strip) v = v.replace(o.strip, '');
      if (v !== input.value) input.value = v;
      o.onChange(v);
    };
    // 영문 입력, 붙여넣기: 입력되기 전에 넘는지 계산해요
    input.addEventListener('beforeinput', (e) => {
      if (e.isComposing || !e.inputType || !e.inputType.startsWith('insert')) return;
      let add = e.data;
      if (add == null && e.dataTransfer) add = e.dataTransfer.getData('text');
      add = add || '';
      const sel = input.selectionEnd - input.selectionStart;
      if (input.value.length - sel + add.length > o.max) toast(tooLong());
    });
    // 한글 입력: 글자가 확정됐는데 칸에 안 들어갔으면 넘은 거예요
    input.addEventListener('compositionend', (e) => {
      const d = e.data;
      if (d) {
        const end = input.selectionStart;
        if (input.value.slice(Math.max(0, end - d.length), end) !== d) toast(tooLong());
      }
      clean();
    });
    input.addEventListener('input', (e) => { if (e.isComposing) o.onChange(input.value); else clean(); });
  }
  const limitedInput = (max, onChange, extra = {}) => {
    const i = el('input', { type: 'text' });
    if (extra.placeholder) i.setAttribute('placeholder', extra.placeholder);
    bindLimited(i, { max, onChange: (v) => { onChange(v); draw(); }, ...extra });
    return i;
  };
  const field = (legend, ...kids) => el('fieldset', {}, el('legend', {}, legend), ...kids);
  const radioGroup = (name, options, onPick) => {
    const w = el('div', { class: 'row' });
    options.forEach((o) => {
      const i = el('input', { type: 'radio', name, value: o });
      i.addEventListener('change', () => onPick(o));
      w.append(el('label', { class: 'opt' }, i, o));
    });
    return w;
  };
  // 최대 개수만큼 고르면 나머지 체크박스는 자동으로 잠겨요
  const checkGroup = (labels, max, onChange) => {
    const boxes = [];
    const sync = () => {
      const n = boxes.filter((b) => b.checked).length;
      boxes.forEach((b) => { b.disabled = !b.checked && n >= max; });
    };
    const w = el('div', { class: 'row' });
    labels.forEach((t, idx) => {
      const b = el('input', { type: 'checkbox' });
      b.addEventListener('change', () => { sync(); onChange(idx, b.checked); });
      boxes.push(b); w.append(el('label', { class: 'opt' }, b, t));
    });
    return w;
  };
  const range = (label, min, max, step, val, key) => {
    const r = el('input', { type: 'range', min, max, step, value: val });
    r.addEventListener('input', () => { S[key] = +r.value; draw(); });
    return el('label', { class: 'row' }, label, r);
  };
  const OK_EXT = ['gif', 'jpg', 'jpeg', 'png', 'webp'];
  const IMG_ACCEPT = '.gif,.jpg,.jpeg,.png,.webp,image/gif,image/jpeg,image/png,image/webp';
  const pickImage = (input, onImg) => {
    const f = input.files[0]; if (!f) return;
    if (!OK_EXT.includes(f.name.split('.').pop().toLowerCase())) {
      input.value = '';
      toast('지원하지 않는 파일이에요. gif, jpg, jpeg, png, webp만 올릴 수 있어요.', 3000);
      return;
    }
    const img = new Image();
    img.onload = () => onImg(img);
    img.onerror = () => { input.value = ''; toast('이미지를 열 수 없는 파일이에요.', 3000); };
    img.src = URL.createObjectURL(f);
  };

  /* ---------- 유튜브 링크 처리 ---------- */
  const ytId = (url) => {
    const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/);
    return m ? m[1] : null;
  };
  const loadThumb = async (id) => {
    for (const q of ['maxresdefault', 'mqdefault']) {
      const im = await loadImg(`https://i.ytimg.com/vi/${id}/${q}.jpg`, true);
      if (im && im.naturalWidth > 200) return im; // 영상에 없는 크기는 작은 대체 이미지가 와서 걸러요
    }
    return null;
  };
  const fetchTitle = async (url) => {
    const eps = [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
                 `https://noembed.com/embed?url=${encodeURIComponent(url)}`];
    for (const u of eps) {
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
        const r = await fetch(u, { signal: ctl.signal }); clearTimeout(t);
        if (!r.ok) continue;
        const j = await r.json();
        if (j.title) return j.title;
      } catch { /* 다음 주소로 시도해요 */ }
    }
    return '';
  };

  /* ---------- 화면(폼) 구성 ---------- */
  const A = L.left, RT = L.right, panel = $('#panel');
  panel.append(el('h2', {}, '저는요…'));

  const file = el('input', { type: 'file', accept: IMG_ACCEPT });
  file.addEventListener('change', () => pickImage(file, (img) => { S.photo = img; draw(); }));
  const pv = el('canvas', { class: 'pv', width: '300', height: '300', 'aria-label': '프로필 사진 미리보기' });
  const pvCtx = pv.getContext('2d');
  drawPv = () => {
    const n = pv.width;
    pvCtx.fillStyle = L.left.profile.background; pvCtx.fillRect(0, 0, n, n);
    if (S.photo) {
      const im = S.photo, s = Math.max(n / im.width, n / im.height) * S.zoom;
      const dw = im.width * s, dh = im.height * s;
      pvCtx.drawImage(im, (n - dw) / 2 + (S.offX / 100) * (dw - n) / 2,
                          (n - dh) / 2 + (S.offY / 100) * (dh - n) / 2, dw, dh);
    }
  };
  panel.append(field('프로필 사진 (1:1 원형)', el('div', { class: 'split' },
    el('div', {}, file,
      el('p', { class: 'hint' }, 'gif, jpg, jpeg, png, webp 선택 가능'),
      range('확대', 1, 3, 0.05, 1, 'zoom'), range('좌우', -100, 100, 1, 0, 'offX'), range('상하', -100, 100, 1, 0, 'offY')),
    el('div', {}, pv))));

  panel.append(field('계정 정보',
    el('div', { class: 'row' },
      limitedInput(A.nickname.maxLength, (v) => (S.nickname = v), { noEmoji: true, placeholder: '닉네임' })),
    el('p', { class: 'hint' }, '이모지는 입력이 불가능합니다.'),
    el('div', { class: 'row' }, '@',
      limitedInput(A.account.maxLength, (v) => (S.account = v), { strip: /@/g, noEmoji: true, placeholder: '계정명' }))));

  panel.append(field(A.age.label, radioGroup('age', A.age.options, (v) => { S.age = v; draw(); })));
  panel.append(field(A.breakup.label, radioGroup('breakup', A.breakup.options, (v) => { S.breakup = v; draw(); })));

  const etcInput = limitedInput(A.tweetStyle.etc.maxLength, (v) => (S.etc = v));
  etcInput.disabled = true;
  const tweetRow = el('div', { class: 'row' });
  A.tweetStyle.options.forEach((o) => {
    const i = el('input', { type: 'checkbox' });
    i.addEventListener('change', () => {
      i.checked ? S.tweet.add(o) : S.tweet.delete(o);
      if (o === A.tweetStyle.textOnlyFor) etcInput.disabled = !i.checked;
      draw();
    });
    tweetRow.append(el('label', { class: 'opt' }, i, o));
  });
  panel.append(field('트윗 성향 (여러 개 선택 가능)', tweetRow, etcInput));

  // 타장르 언급, NG요소: NO를 골라도(또는 아직 안 골라도) 텍스트를 입력할 수 있어요
  const genreText = limitedInput(A.otherGenre.text.maxLength, (v) => (S.genreText = v));
  panel.append(field(A.otherGenre.label,
    radioGroup('genre', A.otherGenre.options, (v) => { S.genre = v; draw(); }), genreText));
  const ngText = limitedInput(A.ng.text.maxLength, (v) => (S.ngText = v));
  panel.append(field(A.ng.label,
    radioGroup('ng', A.ng.options, (v) => { S.ng = v; draw(); }), ngText));

  const M = A.memo, memo = el('textarea', { rows: '6', placeholder: `최대 ${M.maxChars}자` });
  const memoCount = el('span', { class: 'hint' });
  let lastMemo = '';
  const applyMemo = () => {
    let v = memo.value.replace(/\r\n/g, '\n'), over = false;
    const cs = [...v];
    if (cs.length > M.maxChars) { v = cs.slice(0, M.maxChars).join(''); over = true; }
    if ((v.match(/\n/g) || []).length > M.maxNewlines || !fitText(v, M.font, M.w, M.h, M.lineHeight)) { v = lastMemo; over = true; }
    if (over) toast(tooLong());
    memo.value = v; lastMemo = v; S.memo = v;
    memoCount.textContent = `${[...v].length}/${M.maxChars}자 · 줄바꿈 ${(v.match(/\n/g) || []).length}/${M.maxNewlines}`;
    draw();
  };
  memo.addEventListener('input', (e) => { if (!e.isComposing) applyMemo(); });
  memo.addEventListener('compositionend', applyMemo);
  panel.append(field('Memo', memo, memoCount));
  memoCount.textContent = `0/${M.maxChars}자 · 줄바꿈 0/${M.maxNewlines}`;

  /* ----- 오른쪽 영역 폼 ----- */
  panel.append(el('h2', {}, '좋아하는 멤버와 콘텐츠는요…'));

  panel.append(field(`최애 멤버 (최대 ${RT.members.max}개)`,
    checkGroup(RT.members.items.map((m) => m.label), RT.members.max, (i, on) => {
      on ? S.members.add(i) : S.members.delete(i); draw();
    })));

  const linkInput = el('input', { type: 'text', placeholder: 'https://youtube.com/...' });
  const vStatus = el('p', { class: 'hint' });
  const vTitle = el('input', { type: 'text', placeholder: '영상 제목 (자동 입력)', maxlength: '100' });
  vTitle.addEventListener('input', () => { S.videoTitle = vTitle.value; draw(); });
  const thumbFile = el('input', { type: 'file', accept: IMG_ACCEPT });
  thumbFile.addEventListener('change', () => pickImage(thumbFile, (img) => {
    S.videoThumb = img; vStatus.textContent = '직접 올린 썸네일을 사용해요.'; draw();
  }));
  let linkToken = 0;
  const onLink = async (url) => {
    const token = ++linkToken;
    S.videoThumb = null; thumbFile.value = ''; draw();
    if (!url) { vStatus.textContent = ''; return; }
    const id = ytId(url);
    if (!id) { vStatus.textContent = '유튜브 영상 주소가 맞는지 확인해 주세요.'; return; }
    vStatus.textContent = '썸네일과 제목을 불러오는 중이에요…';
    const [im, title] = await Promise.all([loadThumb(id), fetchTitle(url)]);
    if (token !== linkToken) return;
    S.videoThumb = im;
    if (title) { vTitle.value = title.slice(0, 100); S.videoTitle = vTitle.value; }
    vStatus.textContent = !im ? '썸네일을 불러오지 못했어요. 아래에서 직접 올려 주세요.'
      : (title ? '불러왔어요!' : '썸네일은 불러왔지만 제목은 직접 입력해 주세요.');
    draw();
  };
  let linkTimer;
  linkInput.addEventListener('input', () => {
    clearTimeout(linkTimer);
    linkTimer = setTimeout(() => onLink(linkInput.value.trim()), 500);
  });
  panel.append(field('잠뜰 TV 최애 영상', linkInput, vStatus, vTitle,
    el('p', { class: 'hint' }, '썸네일이 자동으로 안 불러와질 때만 직접 올려 주세요.'), thumbFile));

  const sel = el('select', {});
  sel.append(el('option', { value: '' }, '선택해 주세요'));
  RT.chemi.items.forEach((it) => sel.append(el('option', { value: it.name }, `${it.name} (${it.pair})`)));
  sel.addEventListener('change', () => { S.chemi = sel.value; draw(); });
  const chemiText = limitedInput(RT.chemi.text.maxLength, (v) => (S.chemiText = v),
    { placeholder: '더 좋아하는 케미가 있나요?' });
  panel.append(field('가장 관심있는 케미는', sel,
    el('p', { class: 'hint' }, '※ 정렬 순서는 케미 명칭 기준으로 가나다순입니다.'), chemiText));

  panel.append(field(`좋아하는 상황극 (최대 ${RT.drama.max}개)`,
    checkGroup(RT.drama.items, RT.drama.max, (i, on) => {
      on ? S.drama.add(i) : S.drama.delete(i); draw();
    })));

  /* ---------- 복사 버튼, 이용안내 ---------- */
  const msgDlg = $('#msgDlg');
  const popup = (msg) => {
    if (!msgDlg) { toast(msg, 2800); return; }
    $('#msgDlgText').textContent = msg; msgDlg.showModal();
  };
  if (msgDlg) {
    $('#msgDlgClose').addEventListener('click', () => msgDlg.close());
    msgDlg.addEventListener('click', (e) => { if (e.target === msgDlg) msgDlg.close(); });
  }
  const copyText = async (t, msg) => {
    try { await navigator.clipboard.writeText(t); }
    catch {
      const ta = el('textarea', {}); ta.value = t; document.body.append(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    popup(msg || '복사했어요!');
  };
  (C.copyButtons || []).forEach((b) => {
    const btn = el('button', { type: 'button', class: 'ghost' }, b.label);
    btn.addEventListener('click', () => copyText(b.text, b.toast));
    $('#copies').append(btn);
  });

  const dlg = $('#helpDlg');
  const help = C.help || {};
  if (!dlg) {
    console.error('index.html에 helpDlg(이용안내 창)가 없어요.');
  } else {
    $('#helpTitle').textContent = help.title || '이용안내';
    const list = $('#helpList');
    (help.items && help.items.length ? help.items : ['안내 문구를 불러오지 못했어요. content.json을 확인해 주세요.'])
      .forEach((t) => list.append(el('li', {}, t)));
    $('#help').addEventListener('click', () => dlg.showModal());
    $('#helpClose').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  }

  /* ---------- 저장 ---------- */
  const doSave = () => {
    draw();
    cv.toBlob((b) => {
      const d = new Date();
      const yymmdd = String(d.getFullYear()).slice(-2)
        + String(d.getMonth() + 1).padStart(2, '0')
        + String(d.getDate()).padStart(2, '0');
      const a = el('a', { href: URL.createObjectURL(b), download: `pixely_tchinso_${yymmdd}.jpg` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/jpeg', L.canvas.export.quality);
  };

  // 저장 확인 창
  document.head.append(el('style', {}, `
    #confirmDlg { padding: 24px; width: min(420px, calc(100vw - 48px)); box-sizing: border-box; }
    #confirmDlg h2 { margin: 0 0 16px; }
    #confirmDlg p { margin: 0 0 8px; line-height: 1.5; }
    #confirmDlg p:last-of-type { margin-bottom: 0; }
    #confirmDlg .btns { display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px; }
  `));
  const cfTitle = el('h2', {}, '정말 저장하시겠어요?');
  const cfList = el('strong', {});
  const cfBack = el('button', { type: 'button', class: 'ghost' }, '다시 입력');
  const cfGo = el('button', { type: 'button' }, '그래도 저장');
  const cfDlg = el('dialog', { id: 'confirmDlg' }, cfTitle,
    el('p', {}, cfList, '이(가) 선택되지 않았습니다.'),
    el('p', {}, '그래도 정말 저장하시겠습니까?'),
    el('div', { class: 'btns' }, cfBack, cfGo));
  document.body.append(cfDlg);
  cfBack.addEventListener('click', () => cfDlg.close());
  cfGo.addEventListener('click', () => { cfDlg.close(); doSave(); });
  cfDlg.addEventListener('click', (e) => { if (e.target === cfDlg) cfDlg.close(); });

  $('#save').addEventListener('click', () => {
    const miss = [];
    if (!S.age) miss.push(A.age.label);
    if (!S.breakup) miss.push(A.breakup.label);
    if (!S.tweet.size) miss.push('트윗 성향');
    if (!S.genre) miss.push(A.otherGenre.label);
    if (!S.ng) miss.push(A.ng.label);
    if (RT.members.required && !S.members.size) miss.push('최애 멤버');
    if (RT.video.required && !S.videoThumb) miss.push('최애 영상');
    if (RT.chemi.required && !S.chemi) miss.push('관심 케미');
    if (RT.drama.required && !S.drama.size) miss.push('좋아하는 상황극');
    $('#msg').textContent = '';
    if (!miss.length) { doSave(); return; }
    cfList.textContent = miss.join(', ');
    cfDlg.showModal();
  });

  // 헤더 제목이 두 줄로 넘어가지 않도록 글자 크기를 12px까지 줄여요
  const fitHeader = () => {
    const h = $('header h1'); if (!h) return;
    h.style.fontSize = '';
    let s = parseFloat(getComputedStyle(h).fontSize);
    while (s > 12 && h.scrollWidth > h.clientWidth) { s -= 0.5; h.style.fontSize = `${s}px`; }
  };
  fitHeader();
  window.addEventListener('resize', fitHeader);

  draw();
})();