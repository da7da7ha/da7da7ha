import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const cardsDir = path.join(__dirname, 'cards');
const config = JSON.parse(await fs.readFile(path.join(__dirname, 'config.json'), 'utf8'));

const args = process.argv.slice(2);
const PREVIEW_ONLY = args.includes('--preview');

async function loadData() {
  try {
    const raw = await fs.readFile(path.join(__dirname, 'data', 'github.json'), 'utf8');
    const data = JSON.parse(raw);
    return { data, sample: false };
  } catch {
    return { data: sampleData(), sample: true };
  }
}

function sampleData() {
  // deterministic sample data - never invented as "real"
  const weeks = [];
  const start = new Date('2025-12-16T00:00:00Z');
  let dayIndex = 0;
  for (let w = 0; w < 53; w++) {
    const contributionDays = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + dayIndex * 86400000);
      const iso = date.toISOString().slice(0, 10);
      // deterministic pattern
      const base = (w * 7 + d);
      const v = [0,0,1,2,0,3,1,0,2,4,1,0,0,2,3,0,1,2,0,0,1,3,2,0,1,0,4,2][base % 28];
      contributionDays.push({ date: iso, contributionCount: v, weekday: d });
      dayIndex++;
    }
    weeks.push({ contributionDays });
  }
  // make a visible longest streak
  for (let w = 20; w < 28; w++) {
    for (let d = 0; d < 7; d++) {
      const day = weeks[w].contributionDays[d];
      if (day) day.contributionCount = 2 + ((d+w)%3);
    }
  }
  // current streak at end
  for (let w = 50; w < 53; w++) {
    for (let d = 0; d < 7; d++) {
      const day = weeks[w]?.contributionDays[d];
      if (day) day.contributionCount = 1 + ((d+w)%2);
    }
  }
  const flat = weeks.flatMap(w => w.contributionDays);
  const total = flat.reduce((s,d)=>s+d.contributionCount,0);
  // compute streaks
  let longest=0, longestStart=null,longestEnd=null,curStart=null,cur=0;
  for (const day of flat) {
    if (day.contributionCount>0){ if(cur===0) curStart=day.date; cur++; if(cur>longest){longest=cur; longestStart=curStart; longestEnd=day.date;} }
    else {cur=0; curStart=null;}
  }
  // current from end
  let current=0, currentEnd=null, currentStartS=null;
  for(let i=flat.length-1;i>=0;i--){ if(flat[i].contributionCount>0){current++; currentEnd=currentEnd||flat[i].date; currentStartS=flat[i].date;} else break; }
  return {
    fetchedAt: null,
    source: 'sample',
    user: { login: config.username, name: config.name, followers: 42, publicRepos: 12, stars: 18 },
    stats: { commits: 420, prs: 24, issues: 12, stars: 18, repos: 12, contributions: total },
    streak: { current, currentStart: currentStartS, currentEnd, longest, longestStart, longestEnd },
    languages: [
      { name:'TypeScript', color:'#3178c6', size: 35000, percent:35, squares:35 },
      { name:'Python', color:'#3572A5', size: 20000, percent:20, squares:20 },
      { name:'C', color:'#555555', size: 15000, percent:15, squares:15 },
      { name:'Go', color:'#00ADD8', size: 10000, percent:10, squares:10 },
      { name:'Rust', color:'#dea584', size: 8000, percent:8, squares:8 },
      { name:'Shell', color:'#89e051', size: 7000, percent:7, squares:7 },
      { name:'Nix', color:'#7e7eff', size: 5000, percent:5, squares:5 },
    ],
    calendar: { totalContributions: total, weeks },
    topRepos: []
  };
}

const { data, sample } = await loadData();
const isSample = sample || data.source === 'sample';

// ---------- theme ----------
const themes = {
  light: config.accent.light,
  dark: config.accent.dark
};

function palette(themeName) {
  const t = themes[themeName];
  return {
    ...t,
    name: themeName,
    squareLevels: [t.empty, t.l1, t.l2, t.l3, t.l4]
  };
}

// ---------- font ----------
const FONT_REGULAR_CANDIDATES = [
  process.env.JBM_FONT_REGULAR,
  '/tmp/fonts/ttf/JetBrainsMono-Regular.ttf',
  path.join(__dirname, '.fonts/JetBrainsMono-Regular.ttf'),
  '/usr/share/fonts/TTF/JetBrainsMono-Regular.ttf'
].filter(Boolean);
const FONT_BOLD_CANDIDATES = [
  process.env.JBM_FONT_BOLD,
  '/tmp/fonts/ttf/JetBrainsMono-Bold.ttf',
  path.join(__dirname, '.fonts/JetBrainsMono-Bold.ttf'),
  '/usr/share/fonts/TTF/JetBrainsMono-Bold.ttf'
].filter(Boolean);

async function ensureFont(candidates, name) {
  for (const p of candidates) {
    try { await fs.access(p); return p; } catch {}
  }
  // download JetBrains Mono release and extract needed ttf
  const cacheDir = path.join(__dirname, '.fonts');
  await fs.mkdir(cacheDir, { recursive: true });
  const target = path.join(cacheDir, name);
  try { await fs.access(target); return target; } catch {}
  const zipUrl = 'https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip';
  console.log('Downloading JetBrains Mono font...');
  const res = await fetch(zipUrl);
  if (!res.ok) throw new Error(`Font download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const zipPath = path.join(cacheDir, 'JetBrainsMono.zip');
  await fs.writeFile(zipPath, buf);
  // extract using unzip command available in CI/linux
  const { execSync } = await import('node:child_process');
  execSync(`unzip -o ${JSON.stringify(zipPath)} -d ${JSON.stringify(cacheDir)} >/dev/null`);
  // copy ttf
  const ttfSrc = path.join(cacheDir, 'fonts', 'ttf', name);
  await fs.copyFile(ttfSrc, target);
  return target;
}

let FONT_PATH;
let FONT_BOLD_PATH;

async function loadFontBase64(text, bold=false) {
  if (bold) {
    if (!FONT_BOLD_PATH) FONT_BOLD_PATH = await ensureFont(FONT_BOLD_CANDIDATES, 'JetBrainsMono-Bold.ttf');
  } else {
    if (!FONT_PATH) FONT_PATH = await ensureFont(FONT_REGULAR_CANDIDATES, 'JetBrainsMono-Regular.ttf');
  }
  const fontPath = bold ? FONT_BOLD_PATH : FONT_PATH;
  const buf = await fs.readFile(fontPath);
  // subset to needed chars
  const unique = [...new Set(text.split(''))].join('');
  try {
    const subset = await subsetFont(buf, unique, { targetFormat: 'woff2' });
    return { b64: Buffer.from(subset).toString('base64'), mime: 'font/woff2', fmt: 'woff2' };
  } catch (e) {
    // fallback to full font
    console.warn('Font subset failed, using full font:', e.message);
    return { b64: buf.toString('base64'), mime: 'font/ttf', fmt: 'truetype' };
  }
}

function fontFaceCSS(regular, bold) {
  return `
@font-face{font-family:'JBM';src:url(data:${regular.mime};base64,${regular.b64}) format('${regular.fmt}');font-weight:400;font-style:normal;font-display:block;}
@font-face{font-family:'JBM';src:url(data:${bold.mime};base64,${bold.b64}) format('${bold.fmt}');font-weight:700;font-style:normal;font-display:block;}`;
}

// ---------- utilities ----------
const esc = (s='') => String(s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

function hashText(str) {
  let h = 0;
  for (let i=0;i<str.length;i++) h = ((h<<5)-h) + str.charCodeAt(i) | 0;
  return Math.abs(h).toString(16).slice(0,7).padStart(7,'0');
}

function fmtNum(n) {
  if (n === null || n === undefined) return '0';
  if (n >= 1000000) return (n/1000000).toFixed(1).replace(/\.0$/,'') + 'M';
  if (n >= 1000) return (n/1000).toFixed(1).replace(/\.0$/,'') + 'k';
  return String(n);
}

function clamp(n,a,b){return Math.max(a,Math.min(b,n));}

function iconFor(name) {
  // map common names to simple-icons export keys
  const map = {
    'Linux': 'siLinux',
    'NixOS': 'siNixos',
    'Git': 'siGit',
    'GitHub': 'siGithub',
    'TypeScript': 'siTypescript',
    'Node.js': 'siNodedotjs',
    'Python': 'siPython',
    'C': 'siC',
    'React': 'siReact',
    'Next.js': 'siNextdotjs',
    'PostgreSQL': 'siPostgresql',
    'Docker': 'siDocker',
    'Tailwind CSS': 'siTailwindcss',
    'Bash': 'siGnubash',
    'Go': 'siGo',
    'Rust': 'siRust',
    'LinkedIn': 'siLinkedin',
    'Instagram': 'siInstagram'
  };
  const key = map[name];
  const icon = key ? simpleIcons[key] : null;
  if (icon) return { path: icon.path, hex: icon.hex, title: icon.title, kind: 'simple' };
  // fallback simple line icons
  return { kind: 'fallback', name };
}

function fallbackIconSvg(name, color, size=28) {
  // generic line icons by name
  const common = `fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  const icons = {
    mail: `<rect x="3" y="6" width="18" height="12" rx="2" ${common}/><path d="M3 8l9 6 9-6" ${common}/>`,
    link: `<path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07l-1.41 1.41" ${common}/><path d="M14 11a5 5 0 0 0-7.07 0l-2.83 2.83a5 5 0 1 0 7.07 7.07l1.41-1.41" ${common}/>`,
  };
  const inner = icons[name.toLowerCase()] || icons.link;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}

function simpleIconSvg(name, color, size=28) {
  const ic = iconFor(name);
  if (ic.kind === 'simple') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(name)}"><path fill="${color}" d="${ic.path}"/></svg>`;
  }
  return fallbackIconSvg(name, color, size);
}

function iconDataUri(name, color, size=28) {
  const svg = simpleIconSvg(name, color, size);
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

// ---------- animation helpers ----------
// 10-14s loop. Build quickly, hold readable, clear, rebuild.
function animCSS({dur=12, total=1, stagger=0.03, type='pop', holdPct=0.72, fadeStart=0.88}) {
  // type: pop | drop | fill
  // Build happens in first holdPct of duration. Each item gets a delay.
  // We'll use keyframe percentages relative to the whole loop.
  // For each item we compute local delays via inline style animation-delay.
  // Keyframes are global.
  const fadeEnd = 0.96;
  return { dur, total, stagger, type, holdPct, fadeStart, fadeEnd };
}

// Build a style block for square-pop animations
function popKeyframes(name, y=6, scaleFrom=0.2) {
  return `
@keyframes ${name}{
  0%{opacity:0;transform:translateY(${y}px) scale(${scaleFrom});}
  6%{opacity:1;transform:translateY(0) scale(1);}
  72%{opacity:1;transform:translateY(0) scale(1);}
  88%{opacity:0;transform:translateY(0) scale(0.96);}
  100%{opacity:0;transform:translateY(${y}px) scale(${scaleFrom});}
}`;
}

function dropKeyframes(name, drop=40) {
  return `
@keyframes ${name}{
  0%{opacity:0;transform:translateY(-${drop}px);}
  8%{opacity:1;transform:translateY(0);}
  10%{transform:translateY(-4px);}
  12%{transform:translateY(0);}
  72%{opacity:1;transform:translateY(0);}
  88%{opacity:0;transform:translateY(0);}
  100%{opacity:0;transform:translateY(-${drop}px);}
}`;
}

function fadeKeyframes(name) {
  return `
@keyframes ${name}{
  0%{opacity:0;}
  8%{opacity:1;}
  72%{opacity:1;}
  88%{opacity:0;}
  100%{opacity:0;}
}`;
}

function drawLineKeyframes(name) {
  return `
@keyframes ${name}{
  0%{stroke-dashoffset:1;}
  25%{stroke-dashoffset:0;}
  72%{opacity:1;stroke-dashoffset:0;}
  88%{opacity:0;stroke-dashoffset:0;}
  100%{opacity:0;stroke-dashoffset:1;}
}`;
}

function typeSweepKeyframes() {
  return `
@keyframes sweep{
  0%{transform:translateX(-120%);opacity:0;}
  10%{opacity:0;}
  20%{opacity:.55;}
  45%{transform:translateX(140%);opacity:0;}
  100%{transform:translateX(140%);opacity:0;}
}
@keyframes blink{
  0%,45%{opacity:1;}
  50%,72%{opacity:0;}
  88%,100%{opacity:0;}
}`;
}

function reducedMotionCSS() {
  return `
@media (prefers-reduced-motion: reduce){
  *{animation:none !important;transition:none !important;}
  .rm-hidden{opacity:1 !important;}
}`;
}

// ---------- shared card shell ----------
function cardShell({w,h,p,defs='',style='',body='',bgExtra='',title=''}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<defs>
${defs}
</defs>
<style>
${style}
${reducedMotionCSS()}
</style>
<rect x="0.5" y="0.5" width="${w-1}" height="${h-1}" rx="22" fill="${p.bg}" stroke="${p.border}"/>
${bgExtra}
${body}
</svg>`;
}

function sampleBadge(p, x, y) {
  if (!isSample) return '';
  return `<g opacity="0.9"><rect x="${x}" y="${y}" width="110" height="24" rx="6" fill="${p.empty}" stroke="${p.border}"/>
<text x="${x+55}" y="${y+16}" text-anchor="middle" font-family="JBM,monospace" font-size="11" fill="${p.muted}">Sample data</text></g>`;
}

function bgGrid(p,w,h,step=20,opacity=0.35) {
  let s = `<g opacity="${opacity}">`;
  for (let x=step; x<w; x+=step) s += `<line x1="${x}" y1="1" x2="${x}" y2="${h-1}" stroke="${p.border}" stroke-width="0.5" opacity="0.25"/>`;
  for (let y=step; y<h; y+=step) s += `<line x1="1" y1="${y}" x2="${w-1}" y2="${y}" stroke="${p.border}" stroke-width="0.5" opacity="0.25"/>`;
  s += `</g>`;
  return s;
}

function sq(x,y,s,fill,rx=2,cls='',styleAttr='') {
  const c = cls ? ` class="${cls}"` : '';
  const st = styleAttr ? ` style="${styleAttr}"` : '';
  return `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${rx}" fill="${fill}"${c}${st}/>`;
}

// ---------- 1. HEADER ----------
async function renderHeader(themeName) {
  const p = palette(themeName);
  const w=1280, h=420;
  const title = `${config.name} - profile header`;
  const name = config.name;
  const role = config.role;
  const loc = config.location;

  // Prepare pixel font 5x7 for name (uppercase for rendering)
  const font5x7 = {
    'A':["01110","10001","10001","11111","10001","10001","10001"],
    'B':["11110","10001","11110","10001","10001","10001","11110"],
    'C':["01111","10000","10000","10000","10000","10000","01111"],
    'D':["11110","10001","10001","10001","10001","10001","11110"],
    'E':["11111","10000","11110","10000","10000","10000","11111"],
    'F':["11111","10000","11110","10000","10000","10000","10000"],
    'G':["01111","10000","10000","10011","10001","10001","01111"],
    'H':["10001","10001","11111","10001","10001","10001","10001"],
    'I':["11111","00100","00100","00100","00100","00100","11111"],
    'J':["00111","00010","00010","00010","00010","10010","01100"],
    'K':["10001","10010","11100","10010","10001","10001","10001"],
    'L':["10000","10000","10000","10000","10000","10000","11111"],
    'M':["10001","11011","10101","10101","10001","10001","10001"],
    'N':["10001","11001","10101","10011","10001","10001","10001"],
    'O':["01110","10001","10001","10001","10001","10001","01110"],
    'P':["11110","10001","10001","11110","10000","10000","10000"],
    'Q':["01110","10001","10001","10001","10101","10010","01101"],
    'R':["11110","10001","10001","11110","10100","10010","10001"],
    'S':["01111","10000","10000","01110","00001","00001","11110"],
    'T':["11111","00100","00100","00100","00100","00100","00100"],
    'U':["10001","10001","10001","10001","10001","10001","01110"],
    'V':["10001","10001","10001","10001","10001","01010","00100"],
    'W':["10001","10001","10001","10101","10101","10101","01010"],
    'X':["10001","10001","01010","00100","01010","10001","10001"],
    'Y':["10001","10001","01010","00100","00100","00100","00100"],
    'Z':["11111","00001","00010","00100","01000","10000","11111"],
    ' ':["00000","00000","00000","00000","00000","00000","00000"],
    '-':["00000","00000","00000","11111","00000","00000","00000"],
    '_':["00000","00000","00000","00000","00000","00000","11111"],
    '.':["00000","00000","00000","00000","00000","00110","00110"],
  };

  // avatar -> 40x40 square grid
  const avatarPath = path.join(__dirname, 'avatar.jpg');
  const avatarSize = 40;
  const raw = await sharp(avatarPath).resize(avatarSize, avatarSize, { fit: 'cover', position: 'attention' })
    .greyscale().raw().toBuffer();
  // map to 7 accent shades: 0 bg/empty ... 6 darkest/full
  const shadesLight = ['#00000000', p.empty, p.l1, p.l1, p.l2, p.l3, p.l4];
  // For dark mode we want the face to still read as a face: invert mapping
  const shadesDark  = ['#00000000', p.empty, p.l1, p.l1, p.l2, p.l3, p.l4];
  // actually "flip shades between light and dark mode so it always reads as a face"
  // We'll compute luminance and in light mode darker pixels -> stronger accent, in dark mode lighter pixels -> stronger accent.
  const avatarSquares = [];
  for (let y=0;y<avatarSize;y++){
    for(let x=0;x<avatarSize;x++){
      const v = raw[y*avatarSize+x]; // 0 dark .. 255 light
      // normalize 0..1 where 1 = "face feature / dark"
      const t = 1 - (v/255);
      // quantize to 0..6
      let level = Math.round(t * 6);
      level = clamp(level,0,6);
      avatarSquares.push({x,y,level,v});
    }
  }

  // layout
  const gridX = 70, gridY = 70;
  const cell = 7, gap = 2;
  const gridW = avatarSize * (cell+gap);
  const gridH = avatarSize * (cell+gap);

  // pixel name grid on right
  const nameText = name.toUpperCase();
  const letterW = 5, letterH = 7;
  const pxSize = 10, pxGap = 3;
  const nameStartX = gridX + gridW + 90;
  const nameStartY = 118;
  const nameCols = nameText.length * (letterW + 1) - 1;
  const nameRows = letterH;
  // background graph grid behind name (like contribution graph)
  const bgCols = Math.max(nameCols + 4, 40);
  const bgRows = nameRows + 4;

  // collect which bg cells are part of the name
  const nameCells = new Set();
  const nameCellList = [];
  let cxOff = 2; // offset inside bg grid
  const cyOff = 2;
  for (let i=0;i<nameText.length;i++){
    const ch = nameText[i];
    const glyph = font5x7[ch] || font5x7[' '];
    for (let gy=0;gy<letterH;gy++){
      for (let gx=0;gx<letterW;gx++){
        if (glyph[gy][gx] === '1') {
          const col = cxOff + i*(letterW+1) + gx;
          const row = cyOff + gy;
          const key = `${col},${row}`;
          nameCells.add(key);
          nameCellList.push({col,row,order: col*10 + row}); // left-to-right
        }
      }
    }
  }
  nameCellList.sort((a,b)=>a.order-b.order);

  // deterministic pseudo-random for bg squares
  function pseudo(x,y){
    const n = Math.sin(x*127.1 + y*311.7 + 42) * 43758.5453;
    return n - Math.floor(n);
  }

  const nameAreaW = bgCols * (pxSize+pxGap);
  const nameAreaH = bgRows * (pxSize+pxGap);

  // build defs/style
  let defs = '';
  let style = fontFaceCSS(
    await loadFontBase64(name + role + loc + "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()#->. ", false),
    await loadFontBase64(name + role + loc + "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789()#->. ", true)
  );
  style += popKeyframes('pop', 6, 0.2);
  style += `
@keyframes nameGlow{
  0%{opacity:0; transform:translateY(4px) scale(0.5);}
  5%{opacity:1; transform:translateY(0) scale(1);}
  65%{opacity:1; transform:translateY(0) scale(1);}
  82%{opacity:0; transform:translateY(0) scale(0.9);}
  100%{opacity:0;}
}
@keyframes sweep{
  0%{transform:translateX(-180px);opacity:0;}
  15%{opacity:0;}
  35%{opacity:0.55;}
  60%{transform:translateX(${nameAreaW + 180}px);opacity:0;}
  100%{transform:translateX(${nameAreaW + 180}px);opacity:0;}
}
@keyframes cursorBlink{0%,40%{opacity:1}45%,70%{opacity:0}100%{opacity:0}}
`;
  // clip for sweep
  defs += `<clipPath id="nameClip"><rect x="0" y="0" width="${nameAreaW}" height="${nameAreaH}" rx="4"/></clipPath>`;
  defs += `<linearGradient id="sweepG" x1="0" x2="1" y1="0" y2="0">
    <stop offset="0%" stop-color="${p.l4}" stop-opacity="0"/>
    <stop offset="50%" stop-color="${p.l1}" stop-opacity="0.9"/>
    <stop offset="100%" stop-color="${p.l4}" stop-opacity="0"/>
  </linearGradient>`;

  let body = '';
  body += bgGrid(p,w,h,24,0.25);

  // avatar frame label
  body += `<text x="${gridX}" y="${gridY-18}" font-family="JBM,monospace" font-size="13" fill="${p.muted}">~/avatar.grid</text>`;

  // avatar squares
  // For light theme: higher level = darker/redder = facial features. For dark theme: flip so highlights read.
  for (const s of avatarSquares) {
    const ax = gridX + s.x*(cell+gap);
    const ay = gridY + s.y*(cell+gap);
    let fill;
    if (s.level === 0) {
      fill = p.empty;
    } else {
      // map 1..6 to palette
      const idx = s.level; // 1-6
      if (themeName === 'light') {
        // darker pixels -> stronger color
        fill = [p.empty, p.empty, p.l1, p.l2, p.l3, p.l3, p.l4][idx];
      } else {
        // dark mode: invert so face reads (lighter source pixels become prominent)
        // use the level directly but pick from brighter end for "features"
        fill = [p.empty, p.empty, p.l1, p.l2, p.l3, p.l3, p.l4][idx];
      }
    }
    const delay = ((s.x + s.y) * 0.03).toFixed(2);
    const op = s.level === 0 ? 0.45 : 1;
    body += `<rect x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" width="${cell}" height="${cell}" rx="2" fill="${fill}" opacity="${op}" style="animation:pop 12s ease-out ${delay}s infinite;transform-origin:${(ax+cell/2).toFixed(1)}px ${(ay+cell/2).toFixed(1)}px"/>`;
  }
  // avatar border
  body += `<rect x="${gridX-6}" y="${gridY-6}" width="${gridW+6}" height="${gridH+6}" rx="8" fill="none" stroke="${p.border}" stroke-width="1"/>`;

  // right side: name pixel grid
  const nx = nameStartX;
  const ny = nameStartY;
  body += `<text x="${nx}" y="${ny-22}" font-family="JBM,monospace" font-size="13" fill="${p.muted}">~/whoami</text>`;
  body += `<g transform="translate(${nx},${ny})">`;
  body += `<g clip-path="url(#nameClip)">`;
  // background contribution-like squares
  for (let row=0; row<bgRows; row++){
    for (let col=0; col<bgCols; col++){
      const key = `${col},${row}`;
      if (nameCells.has(key)) continue;
      const r = pseudo(col,row);
      const level = r < 0.55 ? 0 : r < 0.72 ? 1 : r < 0.86 ? 2 : r < 0.95 ? 1 : 0;
      const fill = [p.empty,p.l1,p.l2,p.l3,p.l4][level];
      const ox = col*(pxSize+pxGap);
      const oy = row*(pxSize+pxGap);
      const delay = (r*0.6).toFixed(2);
      body += `<rect x="${ox}" y="${oy}" width="${pxSize}" height="${pxSize}" rx="2" fill="${fill}" opacity="${level===0?0.18:0.28}" style="animation:pop 12s ease-out ${delay}s infinite;transform-origin:${ox+pxSize/2}px ${oy+pxSize/2}px"/>`;
    }
  }
  // name squares (lit up)
  nameCellList.forEach((cellInfo, idx) => {
    const ox = cellInfo.col*(pxSize+pxGap);
    const oy = cellInfo.row*(pxSize+pxGap);
    const delay = (0.8 + idx * 0.035).toFixed(3);
    // base dim square
    body += `<rect x="${ox}" y="${oy}" width="${pxSize}" height="${pxSize}" rx="2" fill="${p.empty}" opacity="0.3"/>`;
    // lit square
    body += `<rect class="namepx" x="${ox}" y="${oy}" width="${pxSize}" height="${pxSize}" rx="2" fill="${p.l3}" style="animation:nameGlow 12s ease-out ${delay}s infinite;transform-origin:${ox+pxSize/2}px ${oy+pxSize/2}px"/>`;
    // highlight
    body += `<rect x="${ox+2}" y="${oy+2}" width="${Math.max(2,pxSize-5)}" height="${Math.max(2,pxSize-5)}" rx="1" fill="${p.l4}" opacity="0.0" style="animation:nameGlow 12s ease-out ${delay}s infinite;transform-origin:${ox+pxSize/2}px ${oy+pxSize/2}px"/>`;
  });

  // sweep
  body += `<g style="animation:sweep 12s ease-in-out 2.8s infinite"><rect x="-120" y="0" width="120" height="${nameAreaH}" fill="url(#sweepG)" opacity="0.5"/></g>`;
  body += `</g>`; // clip
  body += `</g>`; // translate

  // role & location
  const infoX = nx;
  const infoY = ny + nameAreaH + 38;
  body += `<text x="${infoX}" y="${infoY}" font-family="JBM,monospace" font-size="20" fill="${p.text}">${esc(role)}</text>`;
  body += `<g transform="translate(${infoX},${infoY+22})">`;
  body += `<rect x="0" y="0" width="10" height="10" rx="2" fill="${p.l3}" style="animation:pop 12s ease-out 1.6s infinite;transform-origin:5px 5px"/>`;
  body += `<text x="18" y="10" font-family="JBM,monospace" font-size="15" fill="${p.muted}">${esc(loc)}</text>`;
  body += `<text x="${18 + loc.length*9 + 10}" y="10" font-family="JBM,monospace" font-size="15" fill="${p.l3}" style="animation:cursorBlink 12s step-end 0s infinite">█</text>`;
  body += `</g>`;

  // corner decorations
  body += `<g fill="${p.l3}" opacity="0.7">`;
  [[28,28],[w-40,28],[28,h-40],[w-40,h-40]].forEach(([cx,cy],i)=>{
    body += `<rect x="${cx}" y="${cy}" width="10" height="10" rx="2" style="animation:pop 12s ease-out ${i*0.1}s infinite;transform-origin:${cx+5}px ${cy+5}px"/>`;
  });
  body += `</g>`;

  return cardShell({w,h,p,defs,style,body,title});
}

// ---------- 2. ABOUT (git log) ----------
async function renderAbout(themeName) {
  const p = palette(themeName);
  const w=1280, h=340;
  const title = 'About - git log graph';
  const commits = config.about.map((c) => ({ ...c, hash: c.hash || hashText(c.message + c.date) }));

  let style = fontFaceCSS(
    await loadFontBase64("git log --graph --oneline about commits HEADmain* /-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ ", false),
    await loadFontBase64("git log --graph --oneline about commits HEADmain* /-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ ", true)
  );
  style += popKeyframes('pop',4,0.3);
  style += fadeKeyframes('fade');
  style += `
@keyframes lineGrow{0%{stroke-dashoffset:1}20%{stroke-dashoffset:0}72%{stroke-dashoffset:0;opacity:1}88%{opacity:0}100%{stroke-dashoffset:1;opacity:0}}
@keyframes textIn{0%{opacity:0;transform:translateX(-8px)}8%{opacity:1;transform:translateX(0)}72%{opacity:1}88%{opacity:0}100%{opacity:0}}
`;

  const left = 90;
  const top = 105;
  const lineH = 58;
  const graphX = left;
  const textX = left + 70;

  let body = '';
  body += bgGrid(p,w,h,24,0.18);
  // terminal chrome
  body += `<text x="${left}" y="60" font-family="JBM,monospace" font-size="22" fill="${p.muted}">$ git log --graph --oneline</text>`;
  body += `<g opacity="0.7">`;
  body += `<circle cx="${w-90}" cy="52" r="6" fill="${p.l1}"/><circle cx="${w-70}" cy="52" r="6" fill="${p.l2}"/><circle cx="${w-50}" cy="52" r="6" fill="${p.l3}"/>`;
  body += `</g>`;

  // vertical branch line
  const lineTop = top - 10;
  const lineBottom = top + (commits.length-1)*lineH + 10;
  const lineLen = lineBottom - lineTop;
  body += `<line x1="${graphX}" y1="${lineTop}" x2="${graphX}" y2="${lineBottom}" stroke="${p.l2}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${lineLen}" pathLength="1" style="animation:lineGrow 12s ease-out 0.2s infinite"/>`;

  commits.forEach((c, i) => {
    const y = top + i*lineH;
    const delay = (0.5 + i*0.7).toFixed(2);
    const nodeDelay = (0.4 + i*0.7).toFixed(2);
    const isHead = i === 0;
    // node
    body += `<circle cx="${graphX}" cy="${y}" r="7" fill="${p.bg}" stroke="${p.l3}" stroke-width="2.5"/>`;
    body += `<circle cx="${graphX}" cy="${y}" r="4" fill="${p.l3}" style="animation:pop 12s ease-out ${nodeDelay}s infinite;transform-origin:${graphX}px ${y}px"/>`;
    // connector tick
    body += `<line x1="${graphX+10}" y1="${y}" x2="${graphX+32}" y2="${y}" stroke="${p.l2}" stroke-width="2" stroke-linecap="round" style="animation:fade 12s ease-out ${nodeDelay}s infinite"/>`;
    // text
    const hash = esc(c.hash);
    const msg = esc(c.message);
    const date = esc(c.date);
    const headTag = isHead ? `<tspan fill="${p.l3}" font-weight="700"> (HEAD -&gt; main)</tspan>` : '';
    body += `<g style="animation:textIn 12s ease-out ${delay}s infinite">`;
    body += `<text x="${textX}" y="${y+6}" font-family="JBM,monospace" font-size="20" fill="${p.muted}">* <tspan fill="${p.l2}">${hash}</tspan> <tspan fill="${p.text}">${msg}</tspan>${headTag}</text>`;
    body += `<text x="${w-90}" y="${y+6}" text-anchor="end" font-family="JBM,monospace" font-size="15" fill="${p.muted}">${date}</text>`;
    body += `</g>`;
  });

  // bottom hint
  body += `<text x="${left}" y="${h-35}" font-family="JBM,monospace" font-size="14" fill="${p.muted}" opacity="0.8"># newest first</text>`;

  return cardShell({w,h,p,style,body,title});
}

// ---------- 3. STACK ----------
async function renderStack(themeName) {
  const p = palette(themeName);
  const w=1280, h=430;
  const title = 'Tech stack';
  const items = config.stack.slice(0,16);
  const cols = 8;
  const rows = Math.ceil(items.length / cols);
  const tile = 118;
  const gap = 22;
  const gridW = cols*tile + (cols-1)*gap;
  const gridH = rows*tile + (rows-1)*gap;
  const startX = (w - gridW) / 2;
  const startY = 92;

  const allText = items.join('') + 'Stack';
  let style = fontFaceCSS(
    await loadFontBase64(allText + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.+-# ", false),
    await loadFontBase64(allText + "Stack", true)
  );
  style += `
@keyframes flipIn{
  0%{opacity:0;transform:perspective(400px) rotateY(90deg) scale(0.8);}
  6%{opacity:1;transform:perspective(400px) rotateY(0deg) scale(1);}
  72%{opacity:1;transform:perspective(400px) rotateY(0deg) scale(1);}
  88%{opacity:0;transform:perspective(400px) rotateY(0deg) scale(0.96);}
  100%{opacity:0;transform:perspective(400px) rotateY(90deg) scale(0.8);}
}
`;

  let body = '';
  body += bgGrid(p,w,h,24,0.15);
  body += `<text x="${startX}" y="58" font-family="JBM,monospace" font-size="22" fill="${p.muted}">$ ls stack/</text>`;

  items.forEach((name, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = startX + col*(tile+gap);
    const y = startY + row*(tile+gap);
    const delay = (0.3 + i * 0.18).toFixed(2);
    const iconUri = iconDataUri(name, p.text, 34);
    const label = name.length > 10 ? name.slice(0,9) + '…' : name;
    body += `<g style="animation:flipIn 12s ease-out ${delay}s infinite;transform-origin:${x+tile/2}px ${y+tile/2}px">`;
    body += `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="14" fill="${p.bg}" stroke="${p.border}" stroke-width="1.2"/>`;
    body += `<rect x="${x+8}" y="${y+8}" width="${tile-16}" height="${tile-16}" rx="10" fill="${p.empty}" opacity="0.35"/>`;
    body += `<image href="${iconUri}" x="${x+tile/2-17}" y="${y+22}" width="34" height="34"/>`;
    body += `<text x="${x+tile/2}" y="${y+86}" text-anchor="middle" font-family="JBM,monospace" font-size="12" fill="${p.muted}">${esc(label)}</text>`;
    // corner pixel
    body += `<rect x="${x+tile-12}" y="${y+6}" width="6" height="6" rx="1.5" fill="${p.l3}" opacity="0.7"/>`;
    body += `</g>`;
  });

  return cardShell({w,h,p,style,body,title});
}

// ---------- 4. STATS (half width) ----------
async function renderStats(themeName) {
  const p = palette(themeName);
  const w=630, h=360;
  const title = 'GitHub stats';
  const stats = [
    { label: 'Commits', value: data.stats.commits, color: p.l3 },
    { label: 'PRs', value: data.stats.prs, color: p.l2 },
    { label: 'Issues', value: data.stats.issues, color: p.l1 },
    { label: 'Stars', value: data.stats.stars, color: p.l3 },
    { label: 'Repos', value: data.stats.repos, color: p.l2 },
  ];
  const allText = stats.map(s=>s.label+fmtNum(s.value)).join('') + 'Stats0123456789kM. Sample data';
  let style = fontFaceCSS(await loadFontBase64(allText,false), await loadFontBase64(allText,true));
  style += popKeyframes('pop',6,0.2);
  style += `
@keyframes dropIn{
  0%{opacity:0;transform:translateY(-30px);}
  7%{opacity:1;transform:translateY(0);}
  10%{transform:translateY(-3px);}
  12%{transform:translateY(0);}
  72%{opacity:1;transform:translateY(0);}
  88%{opacity:0;}
  100%{opacity:0;transform:translateY(-30px);}
}
@keyframes countIn{0%{opacity:0;transform:translateY(6px)}8%{opacity:1;transform:translateY(0)}72%{opacity:1}88%{opacity:0}100%{opacity:0}}
`;
  let body = '';
  body += bgGrid(p,w,h,20,0.15);
  body += `<text x="36" y="48" font-family="JBM,monospace" font-size="22" fill="${p.muted}">$ stats --github</text>`;
  if (isSample) body += sampleBadge(p, w-150, 28);

  const chartX = 50;
  const chartY = 290;
  const colW = 96;
  const blockW = 58;
  const blockH = 14;
  const blockGap = 4;
  const maxBlocks = 10;

  // log scale
  const maxVal = Math.max(...stats.map(s=>s.value), 1);
  const logMax = Math.log10(maxVal + 1);

  stats.forEach((s, i) => {
    const cx = chartX + i*colW;
    const bx = cx + (colW-blockW)/2;
    const v = Math.max(0, s.value);
    const blocks = v === 0 ? 0 : clamp(Math.round((Math.log10(v+1) / logMax) * maxBlocks), 1, maxBlocks);
    // tower blocks
    for (let b=0; b<blocks; b++) {
      const by = chartY - (b+1)*(blockH+blockGap);
      const delay = (0.4 + i*0.25 + (blocks-1-b)*0.06).toFixed(2);
      const shade = b === blocks-1 ? p.l4 : (b > blocks-3 ? p.l3 : p.l2);
      body += `<rect x="${bx}" y="${by}" width="${blockW}" height="${blockH}" rx="3" fill="${shade}" style="animation:dropIn 12s ease-out ${delay}s infinite;transform-origin:${bx+blockW/2}px ${by+blockH/2}px"/>`;
      body += `<rect x="${bx+2}" y="${by+2}" width="${blockW-4}" height="3" rx="1" fill="${p.l1}" opacity="0.25" style="animation:dropIn 12s ease-out ${delay}s infinite;transform-origin:${bx+blockW/2}px ${by+blockH/2}px"/>`;
    }
    // number on top
    const numY = chartY - blocks*(blockH+blockGap) - 10;
    body += `<text x="${cx+colW/2}" y="${numY}" text-anchor="middle" font-family="JBM,monospace" font-size="18" font-weight="700" fill="${p.text}" style="animation:countIn 12s ease-out ${(0.8+i*0.25).toFixed(2)}s infinite">${esc(fmtNum(s.value))}</text>`;
    // label
    body += `<text x="${cx+colW/2}" y="${chartY+26}" text-anchor="middle" font-family="JBM,monospace" font-size="12" fill="${p.muted}">${esc(s.label)}</text>`;
    // baseline
    body += `<rect x="${bx-4}" y="${chartY}" width="${blockW+8}" height="2" rx="1" fill="${p.border}"/>`;
  });

  return cardShell({w,h,p,style,body,title});
}

// ---------- 5. LANGUAGES (half width) ----------
async function renderLanguages(themeName) {
  const p = palette(themeName);
  const w=630, h=360;
  const title = 'Top languages';
  const langs = (data.languages || []).slice(0,6);
  const colors = [p.l4, p.l3, p.l2, p.l1, '#C96B63', '#7A5E5A'];
  // assign display colors that fit theme but remain distinguishable
  const langColors = langs.map((l,i)=>[p.l4,p.l3,p.l2,p.l1, themeName==='light'?'#D98A82':'#B45A5A', themeName==='light'?'#C9A8A2':'#6E3A3A'][i % 6]);

  const allText = langs.map(l=>l.name+Math.round(l.percent)+'%').join('') + 'Languages Top 0123456789% Sample data';
  let style = fontFaceCSS(await loadFontBase64(allText,false), await loadFontBase64(allText,true));
  style += popKeyframes('pop',4,0.2);
  style += fadeKeyframes('fade');
  let body='';
  body += bgGrid(p,w,h,20,0.15);
  body += `<text x="36" y="48" font-family="JBM,monospace" font-size="22" fill="${p.muted}">$ languages --top</text>`;
  if (isSample) body += sampleBadge(p, w-150, 28);

  // 10x10 grid
  const gridSize = 10;
  const cell = 20;
  const gap = 5;
  const gridW = gridSize*(cell+gap)-gap;
  const gridH = gridSize*(cell+gap)-gap;
  const gx = 50;
  const gy = 90;

  // build cell assignment
  const cells = [];
  langs.forEach((l, li) => {
    for(let k=0;k<(l.squares||0);k++) cells.push(li);
  });
  while(cells.length < 100) cells.push(-1);
  if (cells.length > 100) cells.length = 100;

  // render row by row
  for (let row=0; row<gridSize; row++){
    for(let col=0; col<gridSize; col++){
      const idx = row*gridSize + col;
      const li = cells[idx];
      const x = gx + col*(cell+gap);
      const y = gy + row*(cell+gap);
      const fill = li >= 0 ? langColors[li] : p.empty;
      const op = li >= 0 ? 1 : 0.35;
      const delay = (0.4 + idx * 0.02).toFixed(2);
      body += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="4" fill="${fill}" opacity="${op}" style="animation:pop 12s ease-out ${delay}s infinite;transform-origin:${x+cell/2}px ${y+cell/2}px"/>`;
    }
  }

  // legend
  const lx = gx + gridW + 45;
  let ly = gy + 10;
  langs.forEach((l, i) => {
    const delay = (0.6 + i*0.15).toFixed(2);
    const pct = Math.round(l.percent);
    body += `<g style="animation:fade 12s ease-out ${delay}s infinite">`;
    body += `<rect x="${lx}" y="${ly-10}" width="14" height="14" rx="3" fill="${langColors[i]}"/>`;
    body += `<text x="${lx+22}" y="${ly+2}" font-family="JBM,monospace" font-size="14" fill="${p.text}">${esc(l.name)}</text>`;
    body += `<text x="${w-40}" y="${ly+2}" text-anchor="end" font-family="JBM,monospace" font-size="13" fill="${p.muted}">${pct}%</text>`;
    body += `</g>`;
    ly += 34;
  });

  return cardShell({w,h,p,style,body,title});
}

// ---------- 6. STREAK / CONTRIBUTIONS ----------
async function renderStreak(themeName) {
  const p = palette(themeName);
  const w=1280, h=340;
  const title = 'Contribution streak';
  const weeks = data.calendar?.weeks || [];
  const flat = weeks.flatMap(wk => wk.contributionDays);
  const total = data.stats?.contributions || data.calendar?.totalContributions || 0;
  const streak = data.streak || { current:0, longest:0, longestStart:null,longestEnd:null,currentStart:null,currentEnd:null };

  // determine longest streak date set
  const longestSet = new Set();
  if (streak.longestStart && streak.longestEnd) {
    let inRange = false;
    for (const d of flat) {
      if (d.date === streak.longestStart) inRange = true;
      if (inRange && d.contributionCount > 0) longestSet.add(d.date);
      if (d.date === streak.longestEnd) break;
      if (inRange && d.contributionCount === 0) { /* break streak */ }
    }
    // fallback: if empty (sample mismatch) mark by scanning
  }
  if (longestSet.size === 0 && streak.longest > 0) {
    // compute from flat
    let cur=0, curStart=null, best=0, bestS=null,bestE=null;
    for(const d of flat){
      if(d.contributionCount>0){ if(cur===0) curStart=d.date; cur++; if(cur>best){best=cur;bestS=curStart;bestE=d.date;} }
      else {cur=0;curStart=null;}
    }
    let inRange=false;
    for(const d of flat){ if(d.date===bestS) inRange=true; if(inRange && d.contributionCount>0) longestSet.add(d.date); if(d.date===bestE) break; }
  }

  const allText = `Contributions streak total current longest ${total} ${streak.current} ${streak.longest} ${streak.currentStart||''} ${streak.currentEnd||''} ${streak.longestStart||''} ${streak.longestEnd||''} days Sample data 0123456789-`;
  let style = fontFaceCSS(await loadFontBase64(allText,false), await loadFontBase64(allText,true));
  style += popKeyframes('pop',3,0.2);
  style += `
@keyframes glow{
  0%{opacity:0;filter:none;}
  5%{opacity:1;}
  65%{opacity:1;}
  82%{opacity:0.15;}
  100%{opacity:0;}
}
@keyframes countIn{0%{opacity:0;transform:translateY(8px)}8%{opacity:1;transform:translateY(0)}72%{opacity:1}88%{opacity:0}100%{opacity:0}}
`;
  let body='';
  body += bgGrid(p,w,h,24,0.12);
  body += `<text x="50" y="48" font-family="JBM,monospace" font-size="22" fill="${p.muted}">$ streak --year</text>`;
  if (isSample) body += sampleBadge(p, w-160, 28);

  // year graph
  const cell = 11;
  const gap = 3;
  const gridX = 50;
  const gridY = 90;
  const cols = weeks.length; // ~53
  const maxW = 53*(cell+gap);
  // scale down if needed
  const cellW = cell;
  const cellH = cell;

  // compute quartiles for levels
  const counts = flat.map(d=>d.contributionCount).filter(v=>v>0).sort((a,b)=>a-b);
  const q = (n) => counts[Math.floor((counts.length-1)*n)] || 1;
  const q1=q(0.25), q2=q(0.5), q3=q(0.75);
  function level(c){
    if(c<=0) return 0;
    if(c<=q1) return 1;
    if(c<=q2) return 2;
    if(c<=q3) return 3;
    return 4;
  }

  // index days in longest streak for sequential animation
  const longestDaysOrdered = flat.filter(d=>longestSet.has(d.date)).map(d=>d.date);
  const longestIndex = new Map(longestDaysOrdered.map((d,i)=>[d,i]));

  weeks.forEach((week, wi) => {
    week.contributionDays.forEach((day, di) => {
      const x = gridX + wi*(cellW+gap);
      const y = gridY + di*(cellH+gap);
      const lv = level(day.contributionCount);
      const fill = p.squareLevels[lv];
      const delay = (0.2 + wi*0.02 + di*0.005).toFixed(3);
      const inLongest = longestSet.has(day.date);
      // base cell
      body += `<rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="2" fill="${fill}" opacity="${lv===0?0.45:0.9}" style="animation:pop 12s ease-out ${delay}s infinite;transform-origin:${x+cellW/2}px ${y+cellH/2}px"/>`;
      if (inLongest) {
        const li = longestIndex.get(day.date) || 0;
        const gDelay = (2.2 + li*0.06).toFixed(2);
        body += `<rect x="${x-1}" y="${y-1}" width="${cellW+2}" height="${cellH+2}" rx="3" fill="none" stroke="${p.l4}" stroke-width="1.5" opacity="0" style="animation:glow 12s ease-out ${gDelay}s infinite"/>`;
        body += `<rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="2" fill="${p.l4}" opacity="0" style="animation:glow 12s ease-out ${gDelay}s infinite"/>`;
      }
    });
  });

  // month-ish labels (sparse)
  const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  let lastMonth = -1;
  weeks.forEach((week, wi) => {
    const first = week.contributionDays[0];
    if (!first) return;
    const dt = new Date(first.date+'T00:00:00Z');
    const m = dt.getUTCMonth();
    if (m !== lastMonth && wi % 4 === 0) {
      lastMonth = m;
      const x = gridX + wi*(cellW+gap);
      body += `<text x="${x}" y="${gridY-10}" font-family="JBM,monospace" font-size="10" fill="${p.muted}">${monthNames[m]}</text>`;
    }
  });

  // stats on right
  const sx = gridX + 53*(cellW+gap) + 50;
  const sy = 110;
  const statBox = (label, value, sub, y, delay) => {
    body += `<g style="animation:countIn 12s ease-out ${delay}s infinite">`;
    body += `<text x="${sx}" y="${y}" font-family="JBM,monospace" font-size="14" fill="${p.muted}">${esc(label)}</text>`;
    body += `<text x="${sx}" y="${y+34}" font-family="JBM,monospace" font-size="34" font-weight="700" fill="${p.text}">${esc(String(value))}</text>`;
    if (sub) body += `<text x="${sx}" y="${y+54}" font-family="JBM,monospace" font-size="12" fill="${p.muted}">${esc(sub)}</text>`;
    body += `</g>`;
  };
  statBox('Total contributions', fmtNum(total), 'last year', sy, 0.8);
  statBox('Current streak', `${streak.current} days`, formatRange(streak.currentStart, streak.currentEnd), sy+90, 1.0);
  statBox('Longest streak', `${streak.longest} days`, formatRange(streak.longestStart, streak.longestEnd), sy+180, 1.2);

  // legend
  const ly = h - 40;
  body += `<text x="${gridX}" y="${ly}" font-family="JBM,monospace" font-size="11" fill="${p.muted}">Less</text>`;
  p.squareLevels.forEach((c,i)=>{
    body += `<rect x="${gridX+40+i*16}" y="${ly-10}" width="12" height="12" rx="2" fill="${c}" opacity="${i===0?0.45:1}"/>`;
  });
  body += `<text x="${gridX+40+5*16+6}" y="${ly}" font-family="JBM,monospace" font-size="11" fill="${p.muted}">More</text>`;
  body += `<text x="${gridX+220}" y="${ly}" font-family="JBM,monospace" font-size="11" fill="${p.l3}">■ longest streak</text>`;

  return cardShell({w,h,p,style,body,title});
}

function formatRange(a,b){
  if(!a || !b) return '';
  const fmt = (d) => {
    const dt = new Date(d+'T00:00:00Z');
    return dt.toLocaleString('en-US',{month:'short', day:'numeric', timeZone:'UTC'});
  };
  return `${fmt(a)} - ${fmt(b)}`;
}

// ---------- 7. PROJECTS ----------
async function renderProjectHeading(themeName) {
  const p = palette(themeName);
  const w=1280, h=90;
  const title = 'Projects';
  let style = fontFaceCSS(await loadFontBase64('Projects featured $ ls projects/0123456789',false), await loadFontBase64('Projects',true));
  style += fadeKeyframes('fade');
  style += popKeyframes('pop',4,0.3);
  let body = '';
  body += bgGrid(p,w,h,24,0.12);
  body += `<text x="50" y="54" font-family="JBM,monospace" font-size="24" font-weight="700" fill="${p.text}">$ ls projects/</text>`;
  body += `<text x="290" y="54" font-family="JBM,monospace" font-size="15" fill="${p.muted}" style="animation:fade 12s ease-out 0.4s infinite">featured work</text>`;
  // decorative squares
  for(let i=0;i<8;i++){
    body += `<rect x="${w-320+i*28}" y="40" width="14" height="14" rx="3" fill="${[p.empty,p.l1,p.l2,p.l3,p.l4,p.l3,p.l2,p.l1][i]}" style="animation:pop 12s ease-out ${(0.2+i*0.08).toFixed(2)}s infinite;transform-origin:${w-313+i*28}px 47px"/>`;
  }
  return cardShell({w,h,p,style,body,title});
}

function langColor(name, p) {
  const map = { 'TypeScript': '#3178c6', 'JavaScript':'#f1e05a', 'Python':'#3572A5', 'C':'#555555', 'Rust':'#dea584', 'Go':'#00ADD8', 'Nix':'#7e7eff', 'Shell':'#89e051' };
  return map[name] || p.l3;
}

async function renderProjectCard(themeName, project, index) {
  const p = palette(themeName);
  const w=630, h=200;
  const title = `Project ${project.name}`;
  const tags = (project.tags||[]).slice(0,3);
  const allText = `${project.name}${project.description}${project.language}${tags.join('')}0123456789 #->`;
  let style = fontFaceCSS(await loadFontBase64(allText + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz .,-_',false), await loadFontBase64(project.name,true));
  style += popKeyframes('pop',5,0.3);
  style += fadeKeyframes('fade');
  style += `
@keyframes slideIn{0%{opacity:0;transform:translateX(-10px)}8%{opacity:1;transform:translateX(0)}72%{opacity:1}88%{opacity:0}100%{opacity:0}}
`;
  let body = '';
  body += bgGrid(p,w,h,20,0.10);

  // file tab look
  body += `<rect x="28" y="28" width="${Math.min(320, project.name.length*14+60)}" height="34" rx="8" fill="${p.empty}" stroke="${p.border}"/>`;
  body += `<rect x="42" y="40" width="10" height="10" rx="2" fill="${p.l3}" style="animation:pop 12s ease-out ${0.2+index*0.1}s infinite;transform-origin:47px 45px"/>`;
  body += `<text x="60" y="51" font-family="JBM,monospace" font-size="16" font-weight="700" fill="${p.text}" style="animation:slideIn 12s ease-out ${0.3+index*0.1}s infinite">${esc(project.name)}</text>`;

  // description
  const desc = project.description || '';
  const maxChars = 52;
  const lines = wrapText(desc, maxChars).slice(0,2);
  lines.forEach((line, li) => {
    body += `<text x="42" y="${100 + li*24}" font-family="JBM,monospace" font-size="14" fill="${p.muted}" style="animation:fade 12s ease-out ${(0.5+index*0.1+li*0.1).toFixed(2)}s infinite">${esc(line)}</text>`;
  });

  // language dot + name
  const ly = h - 38;
  const lc = langColor(project.language, p);
  body += `<circle cx="48" cy="${ly-4}" r="5" fill="${lc}" style="animation:pop 12s ease-out ${0.7+index*0.1}s infinite;transform-origin:48px ${ly-4}px"/>`;
  body += `<text x="60" y="${ly}" font-family="JBM,monospace" font-size="13" fill="${p.muted}" style="animation:fade 12s ease-out ${0.75+index*0.1}s infinite">${esc(project.language||'')}</text>`;

  // tags
  let tx = 170;
  tags.forEach((tag, ti) => {
    const tw = tag.length*8+18;
    body += `<g style="animation:fade 12s ease-out ${(0.8+index*0.1+ti*0.08).toFixed(2)}s infinite">`;
    body += `<rect x="${tx}" y="${ly-18}" width="${tw}" height="22" rx="6" fill="${p.empty}" stroke="${p.border}"/>`;
    body += `<text x="${tx+tw/2}" y="${ly-3}" text-anchor="middle" font-family="JBM,monospace" font-size="11" fill="${p.muted}">${esc(tag)}</text>`;
    body += `</g>`;
    tx += tw + 8;
  });

  // arrow hint
  body += `<text x="${w-42}" y="${ly}" text-anchor="end" font-family="JBM,monospace" font-size="18" fill="${p.l3}" style="animation:fade 12s ease-out ${1.0+index*0.1}s infinite">-&gt;</text>`;

  // top-right mini squares decoration
  for(let i=0;i<4;i++){
    body += `<rect x="${w-50-i*16}" y="34" width="8" height="8" rx="2" fill="${[p.l4,p.l3,p.l2,p.l1][i]}" opacity="0.7" style="animation:pop 12s ease-out ${(0.3+i*0.1).toFixed(2)}s infinite;transform-origin:${w-46-i*16}px 38px"/>`;
  }

  return cardShell({w,h,p,style,body,title});
}

function wrapText(text, max) {
  const words = (text||'').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const word of words) {
    const next = cur ? cur + ' ' + word : word;
    if (next.length > max && cur) { lines.push(cur); cur = word; }
    else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

// ---------- 8. LINKS ----------
async function renderLinkCard(themeName, link) {
  const p = palette(themeName);
  const w=310, h=120;
  const title = link.label;
  const label = link.label;
  const url = link.url.replace(/^mailto:/,'').replace(/^https?:\/\//,'').replace(/\/$/,'');
  const allText = label + url + '-> ';
  let style = fontFaceCSS(await loadFontBase64(allText + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789./@-_',false), await loadFontBase64(label,true));
  style += popKeyframes('pop',4,0.3);
  style += fadeKeyframes('fade');
  let body='';
  body += bgGrid(p,w,h,16,0.10);

  const iconName = link.label === 'Email' ? 'mail' : link.label;
  const iconUri = link.label === 'Email'
    ? `data:image/svg+xml;base64,${Buffer.from(fallbackIconSvg('mail', p.text, 26)).toString('base64')}`
    : iconDataUri(iconName, p.text, 26);

  body += `<rect x="18" y="20" width="46" height="46" rx="10" fill="${p.empty}" stroke="${p.border}"/>`;
  body += `<image href="${iconUri}" x="28" y="30" width="26" height="26" style="animation:pop 12s ease-out 0.3s infinite;transform-origin:41px 43px"/>`;
  body += `<text x="76" y="42" font-family="JBM,monospace" font-size="18" font-weight="700" fill="${p.text}" style="animation:fade 12s ease-out 0.4s infinite">${esc(label)}</text>`;
  const shortUrl = url.length > 28 ? url.slice(0,27)+'…' : url;
  body += `<text x="76" y="64" font-family="JBM,monospace" font-size="11" fill="${p.muted}" style="animation:fade 12s ease-out 0.55s infinite">${esc(shortUrl)}</text>`;

  // corner squares
  for(let i=0;i<3;i++){
    body += `<rect x="${w-30-i*14}" y="${h-28}" width="8" height="8" rx="2" fill="${[p.l3,p.l2,p.l1][i]}" opacity="0.7" style="animation:pop 12s ease-out ${(0.5+i*0.1).toFixed(2)}s infinite;transform-origin:${w-26-i*14}px ${h-24}px"/>`;
  }
  // arrow
  body += `<text x="${w-24}" y="42" text-anchor="end" font-family="JBM,monospace" font-size="16" fill="${p.l3}" style="animation:fade 12s ease-out 0.7s infinite">-&gt;</text>`;

  return cardShell({w,h,p,style,body,title});
}

// ---------- 9. FOOTER ----------
async function renderFooter(themeName) {
  const p = palette(themeName);
  const w=1280, h=140;
  const title = 'Footer';
  const cmd = '$ git push origin main';
  const done = 'Everything up-to-date.';
  const allText = cmd + done + '▊ ';
  let style = fontFaceCSS(await loadFontBase64(allText,false), await loadFontBase64(allText,true));
  style += popKeyframes('pop',3,0.2);
  style += `
@keyframes fillBar{
  0%{width:0;opacity:0.7;}
  30%{width:520px;opacity:1;}
  72%{width:520px;opacity:1;}
  88%{width:520px;opacity:0;}
  100%{width:0;opacity:0;}
}
@keyframes textReveal{
  0%,35%{opacity:0;transform:translateY(4px);}
  42%{opacity:1;transform:translateY(0);}
  72%{opacity:1;}
  88%{opacity:0;}
  100%{opacity:0;}
}
@keyframes cursorBlink{0%,40%{opacity:1}45%,70%{opacity:0}72%,100%{opacity:0}}
`;
  let body='';
  body += bgGrid(p,w,h,24,0.10);
  body += `<text x="60" y="52" font-family="JBM,monospace" font-size="20" fill="${p.text}">${esc(cmd)}</text>`;
  body += `<text x="${60 + cmd.length*12}" y="52" font-family="JBM,monospace" font-size="20" fill="${p.l3}" style="animation:cursorBlink 12s step-end 0s infinite">▊</text>`;

  // progress bar made of squares
  const barX = 60;
  const barY = 74;
  const segments = 26;
  const segW = 16;
  const segGap = 4;
  for(let i=0;i<segments;i++){
    const x = barX + i*(segW+segGap);
    const delay = (0.3 + i*0.1).toFixed(2);
    body += `<rect x="${x}" y="${barY}" width="${segW}" height="14" rx="3" fill="${p.empty}" stroke="${p.border}" stroke-width="0.5"/>`;
    body += `<rect x="${x}" y="${barY}" width="${segW}" height="14" rx="3" fill="${i===segments-1?p.l4:p.l3}" style="animation:pop 12s ease-out ${delay}s infinite;transform-origin:${x+segW/2}px ${barY+7}px"/>`;
  }
  body += `<text x="${barX + segments*(segW+segGap) + 16}" y="${barY+12}" font-family="JBM,monospace" font-size="14" fill="${p.muted}" style="animation:textReveal 12s ease-out 0s infinite">${esc(done)}</text>`;

  // right side little squares
  for(let i=0;i<5;i++){
    const colors=[p.l1,p.l2,p.l3,p.l2,p.l1];
    body += `<rect x="${w-180+i*26}" y="58" width="14" height="14" rx="3" fill="${colors[i]}" style="animation:pop 12s ease-out ${(1+i*0.1).toFixed(2)}s infinite;transform-origin:${w-173+i*26}px 65px"/>`;
  }

  return cardShell({w,h,p,style,body,title});
}

// ---------- README / preview / main ----------
async function writeSVG(name, content) {
  await fs.mkdir(cardsDir, { recursive: true });
  await fs.writeFile(path.join(cardsDir, name), content, 'utf8');
  console.log('wrote', name);
}

function relCard(name){ return `profile/cards/${name}`; }

async function renderAll() {
  await fs.mkdir(cardsDir, { recursive: true });

  const themesList = ['light','dark'];
  for (const t of themesList) {
    await writeSVG(`header-${t}.svg`, await renderHeader(t));
    await writeSVG(`about-${t}.svg`, await renderAbout(t));
    await writeSVG(`stack-${t}.svg`, await renderStack(t));
    await writeSVG(`stats-${t}.svg`, await renderStats(t));
    await writeSVG(`languages-${t}.svg`, await renderLanguages(t));
    await writeSVG(`streak-${t}.svg`, await renderStreak(t));
    await writeSVG(`projects-heading-${t}.svg`, await renderProjectHeading(t));
    for (let i=0;i<config.projects.length;i++){
      await writeSVG(`project-${i+1}-${t}.svg`, await renderProjectCard(t, config.projects[i], i));
    }
    for (let i=0;i<config.links.length;i++){
      await writeSVG(`link-${i+1}-${t}.svg`, await renderLinkCard(t, config.links[i]));
    }
    await writeSVG(`footer-${t}.svg`, await renderFooter(t));
  }

  const readme = buildReadme();
  await fs.writeFile(path.join(root, 'README.md'), readme, 'utf8');
  console.log('wrote README.md');

  await writePreview();
}

function picture(basename, alt, widthStyle='100%') {
  const light = `./${relCard(`${basename}-light.svg`)}`;
  const dark = `./${relCard(`${basename}-dark.svg`)}`;
  return `<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="${dark}" />\n  <source media="(prefers-color-scheme: light)" srcset="${light}" />\n  <img alt="${esc(alt)}" src="${light}" width="${widthStyle}" />\n</picture>`;
}

function buildReadme() {
  const lines = [];
  lines.push(`<div align="center">`);
  lines.push('');
  lines.push(picture('header', `${config.name} profile header`, '100%'));
  lines.push('');
  lines.push(picture('about', 'About Ahmed - git log style bio', '100%'));
  lines.push('');
  lines.push(picture('stack', 'Tech stack', '100%'));
  lines.push('');
  lines.push('<p>');
  lines.push(picture('stats', 'GitHub stats', '49%'));
  lines.push(' ');
  lines.push(picture('languages', 'Top languages', '49%'));
  lines.push('</p>');
  lines.push('');
  lines.push(picture('streak', 'Contribution streak and activity graph', '100%'));
  lines.push('');
  lines.push(picture('projects-heading', 'Featured projects', '100%'));
  lines.push('');
  // projects in pairs, each wrapped in link
  for (let i=0; i<config.projects.length; i+=2) {
    lines.push('<p>');
    for (let j=i; j<Math.min(i+2, config.projects.length); j++) {
      const proj = config.projects[j];
      const href = proj.isProfile ? `https://github.com/${config.username}` : `https://github.com/${proj.repo}`;
      const img = picture(`project-${j+1}`, `Project: ${proj.name}`, '49%');
      lines.push(`<a href="${href}">${img}</a>`);
      if (j === i && j+1 < config.projects.length) lines.push(' ');
    }
    lines.push('</p>');
    lines.push('');
  }
  // links row
  lines.push('<p>');
  config.links.forEach((link, i) => {
    const img = picture(`link-${i+1}`, link.label, '23%');
    lines.push(`<a href="${link.url}">${img}</a>`);
    if (i < config.links.length-1) lines.push(' ');
  });
  lines.push('</p>');
  lines.push('');
  lines.push(picture('footer', 'Footer - git push origin main', '100%'));
  lines.push('');
  lines.push('</div>');
  lines.push('');
  return lines.join('\n');
}

async function writePreview() {
  // A simple local preview that shows cards in light and dark at GitHub README width (max ~900px content but images are full width; we'll show 860px container)
  const cards = [];
  cards.push({name:'header', w:'100%'});
  cards.push({name:'about', w:'100%'});
  cards.push({name:'stack', w:'100%'});
  cards.push({name:'stats', w:'49%', pair:'languages'});
  cards.push({name:'streak', w:'100%'});
  cards.push({name:'projects-heading', w:'100%'});
  for(let i=0;i<config.projects.length;i++) cards.push({name:`project-${i+1}`, w:'49%', pair: (i%2===0 && i+1<config.projects.length)?`project-${i+2}`:null, skipIfSecond:i%2===1});
  for(let i=0;i<config.links.length;i++) cards.push({name:`link-${i+1}`, w:'23%', linkRow:true});

  function imgTag(theme, name, w){
    return `<img src="./profile/cards/${name}-${theme}.svg" alt="${name}" style="width:${w};height:auto;display:inline-block;vertical-align:top;"/>`;
  }

  // build blocks
  let lightBlocks = '';
  let darkBlocks = '';
  function addBlock(htmlL, htmlD){ lightBlocks += htmlL + '\n'; darkBlocks += htmlD + '\n'; }

  addBlock(imgTag('light','header','100%'), imgTag('dark','header','100%'));
  addBlock(imgTag('light','about','100%'), imgTag('dark','about','100%'));
  addBlock(imgTag('light','stack','100%'), imgTag('dark','stack','100%'));
  addBlock(`<div class="row">${imgTag('light','stats','49%')}${imgTag('light','languages','49%')}</div>`, `<div class="row">${imgTag('dark','stats','49%')}${imgTag('dark','languages','49%')}</div>`);
  addBlock(imgTag('light','streak','100%'), imgTag('dark','streak','100%'));
  addBlock(imgTag('light','projects-heading','100%'), imgTag('dark','projects-heading','100%'));
  for(let i=0;i<config.projects.length;i+=2){
    let l=`<div class="row">`, d=`<div class="row">`;
    for(let j=i;j<Math.min(i+2,config.projects.length);j++){
      l+=imgTag('light',`project-${j+1}`,'49%');
      d+=imgTag('dark',`project-${j+1}`,'49%');
    }
    l+='</div>'; d+='</div>';
    addBlock(l,d);
  }
  let lr=`<div class="row">`, dr=`<div class="row">`;
  for(let i=0;i<config.links.length;i++){ lr+=imgTag('light',`link-${i+1}`,'23%'); dr+=imgTag('dark',`link-${i+1}`,'23%'); }
  lr+='</div>'; dr+='</div>';
  addBlock(lr,dr);
  addBlock(imgTag('light','footer','100%'), imgTag('dark','footer','100%'));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Profile Cards Preview</title>
<style>
  body{margin:0;font-family:ui-monospace,monospace;background:#111;color:#eee;}
  .wrap{max-width:900px;margin:0 auto;padding:24px 16px;}
  h1{font-size:18px;margin:0 0 8px;}
  p{color:#aaa;margin:0 0 24px;font-size:13px;}
  .section{margin-bottom:28px;}
  .label{font-size:12px;color:#aaa;margin:0 0 8px;letter-spacing:.08em;text-transform:uppercase;}
  .panel{border-radius:16px;padding:16px;}
  .panel.light{background:#f6f8fa;}
  .panel.dark{background:#0d1117;}
  .row{display:flex;gap:2%;flex-wrap:wrap;align-items:flex-start;}
  .panel img{margin:0 0 10px 0;}
  .row img{margin-bottom:10px;}
</style>
</head>
<body>
  <div class="wrap">
    <h1>Profile Cards Preview</h1>
    <p>Local preview at GitHub README width (900px container). Light and dark variants shown separately.</p>
    <div class="section">
      <div class="label">Light mode</div>
      <div class="panel light">
        ${lightBlocks}
      </div>
    </div>
    <div class="section">
      <div class="label">Dark mode</div>
      <div class="panel dark">
        ${darkBlocks}
      </div>
    </div>
  </div>
</body>
</html>`;
  await fs.writeFile(path.join(root, 'profile', 'preview.html'), html, 'utf8');
  console.log('wrote profile/preview.html');
}

await renderAll();
