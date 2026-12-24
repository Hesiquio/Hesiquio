#!/usr/bin/env node
/**
 * Auto-generates Tokyo Night Neon Gamified SVG telemetry cards
 * for Hesiquio's GitHub Profile README using GitHub GraphQL API.
 *
 * Works with zero external npm dependencies on Node.js 20+.
 * - Uses GITHUB_TOKEN env var when running in GitHub Actions
 * - Falls back to `gh api graphql` when running locally
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const ASSETS_DIR = join(ROOT_DIR, 'assets');

const USERNAME = process.env.GITHUB_USERNAME || 'Hesiquio';
const TZ_OFFSET = '-06:00'; // Campeche / México Central Standard Time (CST, UTC-6)
const TZ_OFFSET_MS = -6 * 60 * 60 * 1000;
const DAILY_GOAL = Number(process.env.DAILY_GOAL || 5);

const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const WEEKDAYS_ES = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];

const PALETTE = {
  bgDeep: '#0f111a',
  bgCard: '#16161e',
  bgPanel: '#1a1b26',
  bgTrack: '#24283b',
  border: '#2f3549',
  cyan: '#7dcfff',
  cyanBright: '#2ac3de',
  blue: '#7aa2f7',
  purple: '#bb9af7',
  pink: '#f7768e',
  green: '#9ece6a',
  teal: '#73daca',
  orange: '#ff9e64',
  yellow: '#e0af68',
  text: '#c0caf5',
  textBright: '#eef2ff',
  muted: '#787c99',
  dim: '#565f89',
};

const LANG_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f7df1e',
  Python: '#3776ab',
  PHP: '#8892bf',
  HTML: '#e34c26',
  CSS: '#bb9af7',
  Shell: '#9ece6a',
  Vue: '#41b883',
  Rust: '#ff9e64',
  Go: '#00add8',
  Java: '#e0af68',
  Dart: '#2ac3de',
  SCSS: '#f7768e',
  SQL: '#7aa2f7',
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getLocalNow() {
  const nowUtc = Date.now();
  const shifted = new Date(nowUtc + TZ_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  const hours = String(shifted.getUTCHours()).padStart(2, '0');
  const minutes = String(shifted.getUTCMinutes()).padStart(2, '0');
  return {
    year,
    dateStr: `${year}-${month}-${day}`,
    displayDate: `${shifted.getUTCDate()} ${MONTHS_ES[shifted.getUTCMonth()]} ${year}`,
    displayTime: `${hours}:${minutes} CST`,
    dateObjUtc: new Date(Date.UTC(year, shifted.getUTCMonth(), shifted.getUTCDate())),
  };
}

function formatDateShort(dateStr, includeYear = false) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const base = `${d} ${MONTHS_ES[m - 1]}`;
  return includeYear ? `${base} ${y}` : base;
}

function formatNumber(n) {
  return new Intl.NumberFormat('es-MX').format(n);
}

function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getWeekdayEs(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS_ES[dt.getUTCDay()];
}

async function graphql(query) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'hesiquio-profile-stats',
      },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) {
      throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
    }
    const json = await res.json();
    if (json.errors) {
      throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
    }
    return json.data;
  }

  // Fallback for local execution via authenticated `gh` CLI
  const output = execFileSync('gh', ['api', 'graphql', '-f', `query=${query}`], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const json = JSON.parse(output);
  if (json.errors) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function fetchProfileData() {
  const localNow = getLocalNow();

  // 1. Fetch metadata, contribution years, public repos & languages, and exact today window
  const baseQuery = `{
    user(login: "${USERNAME}") {
      name
      login
      createdAt
      followers { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, orderBy: {field: UPDATED_AT, direction: DESC}) {
        totalCount
        nodes {
          name
          stargazerCount
          forkCount
          languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
            edges {
              size
              node { name color }
            }
          }
        }
      }
      contributionsCollection {
        contributionYears
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        restrictedContributionsCount
        contributionCalendar {
          totalContributions
        }
      }
      todayCollection: contributionsCollection(
        from: "${localNow.dateStr}T00:00:00${TZ_OFFSET}",
        to: "${localNow.dateStr}T23:59:59${TZ_OFFSET}"
      ) {
        totalCommitContributions
        restrictedContributionsCount
        contributionCalendar { totalContributions }
      }
    }
  }`;

  const baseData = await graphql(baseQuery);
  const user = baseData.user;
  const years = [...user.contributionsCollection.contributionYears].sort((a, b) => a - b);

  // 2. Fetch full day-by-day calendar for every contribution year in a single batched query
  const yearAliases = years
    .map(
      (y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00${TZ_OFFSET}", to: "${y}-12-31T23:59:59${TZ_OFFSET}") {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }`
    )
    .join('\n');

  const yearsQuery = `{ user(login: "${USERNAME}") { ${yearAliases} } }`;
  const yearsData = await graphql(yearsQuery);

  // Merge all days into a sorted map keyed by YYYY-MM-DD up to localNow.dateStr
  const dayMap = new Map();
  let allTimeTotal = 0;

  for (const y of years) {
    const cal = yearsData.user[`y${y}`]?.contributionCalendar;
    if (!cal) continue;
    for (const week of cal.weeks) {
      for (const day of week.contributionDays) {
        if (day.date <= localNow.dateStr) {
          // Keep max in case of boundary overlap across year queries
          const prev = dayMap.get(day.date) || 0;
          dayMap.set(day.date, Math.max(prev, day.contributionCount));
        }
      }
    }
  }

  // Override today with exact local-timezone count so "hoy" matches Campeche/México time
  const todayExact = user.todayCollection?.contributionCalendar?.totalContributions ?? (dayMap.get(localNow.dateStr) || 0);
  dayMap.set(localNow.dateStr, todayExact);

  const sortedDates = [...dayMap.keys()].sort();
  for (const d of sortedDates) {
    allTimeTotal += dayMap.get(d);
  }

  // Compute Longest Streak across all time
  let longestStreak = 0;
  let longestStart = null;
  let longestEnd = null;
  let runLen = 0;
  let runStart = null;

  for (const date of sortedDates) {
    const count = dayMap.get(date);
    if (count > 0) {
      if (runLen === 0) runStart = date;
      runLen += 1;
      if (runLen >= longestStreak) {
        longestStreak = runLen;
        longestStart = runStart;
        longestEnd = date;
      }
    } else {
      runLen = 0;
      runStart = null;
    }
  }

  // Compute Current Streak (if today == 0, check if yesterday > 0 so streak stays alive until midnight)
  const yesterdayStr = addDays(localNow.dateStr, -1);
  let currentStreak = 0;
  let currentStart = null;
  let currentEnd = null;
  let streakPendingToday = false;

  let cursor = localNow.dateStr;
  if ((dayMap.get(localNow.dateStr) || 0) === 0 && (dayMap.get(yesterdayStr) || 0) > 0) {
    cursor = yesterdayStr;
    streakPendingToday = true;
  }

  while ((dayMap.get(cursor) || 0) > 0) {
    if (!currentEnd) currentEnd = cursor;
    currentStart = cursor;
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  // Last 7 days & Last 30 days arrays (ending today)
  const last7Days = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(localNow.dateStr, -i);
    last7Days.push({
      date: d,
      label: getWeekdayEs(d),
      count: dayMap.get(d) || 0,
      isToday: i === 0,
    });
  }

  const last30Days = [];
  let total30d = 0;
  let activeDays30d = 0;
  let peak30d = { date: localNow.dateStr, count: 0 };
  for (let i = 29; i >= 0; i--) {
    const d = addDays(localNow.dateStr, -i);
    const c = dayMap.get(d) || 0;
    last30Days.push({ date: d, count: c, isToday: i === 0 });
    total30d += c;
    if (c > 0) activeDays30d += 1;
    if (c >= peak30d.count) peak30d = { date: d, count: c };
  }

  // Rolling 365 days stats & best single day in the last 365 days
  let yearTotal = 0;
  let activeDaysYear = 0;
  let bestDayYear = { date: localNow.dateStr, count: 0 };
  for (let i = 364; i >= 0; i--) {
    const d = addDays(localNow.dateStr, -i);
    const c = dayMap.get(d) || 0;
    yearTotal += c;
    if (c > 0) activeDaysYear += 1;
    if (c >= bestDayYear.count) bestDayYear = { date: d, count: c };
  }

  // Aggregate Top Languages across public non-fork repos
  const langBytes = new Map();
  let totalStars = 0;
  for (const repo of user.repositories.nodes) {
    totalStars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      const color = LANG_COLORS[name] || edge.node.color || PALETTE.cyan;
      const prev = langBytes.get(name) || { name, size: 0, color };
      prev.size += edge.size;
      langBytes.set(name, prev);
    }
  }

  const totalLangSize = [...langBytes.values()].reduce((acc, l) => acc + l.size, 0) || 1;
  const topLanguages = [...langBytes.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 6)
    .map((l) => ({
      name: l.name,
      color: l.color,
      pct: Number(((l.size / totalLangSize) * 100).toFixed(1)),
    }));

  // Gamified rank & streak badge
  const devRank = computeDevRank(yearTotal);
  const streakLevel = computeStreakLevel(currentStreak, todayExact, streakPendingToday);

  return {
    localNow,
    user: {
      name: user.name || USERNAME,
      login: user.login,
      followers: user.followers.totalCount,
      publicRepos: user.repositories.totalCount,
      totalStars,
      sinceYear: years[0] || localNow.year,
    },
    todayCount: todayExact,
    currentStreak,
    currentStart,
    currentEnd,
    streakPendingToday,
    longestStreak,
    longestStart,
    longestEnd,
    last7Days,
    last30Days,
    total30d,
    activeDays30d,
    peak30d,
    yearTotal,
    activeDaysYear,
    bestDayYear,
    allTimeTotal,
    restrictedYear: user.contributionsCollection.restrictedContributionsCount || 0,
    topLanguages,
    devRank,
    streakLevel,
  };
}

function computeDevRank(yearTotal) {
  if (yearTotal >= 1500) return { grade: 'S+', label: 'Arquitecto Legendario', color: PALETTE.pink, pct: 0.98 };
  if (yearTotal >= 1000) return { grade: 'S', label: 'Código Imparable', color: PALETTE.purple, pct: 0.90 };
  if (yearTotal >= 600) return { grade: 'A+', label: 'Builder Élite', color: PALETTE.cyan, pct: 0.82 };
  if (yearTotal >= 350) return { grade: 'A', label: 'Dev Activo', color: PALETTE.green, pct: 0.72 };
  if (yearTotal >= 150) return { grade: 'B+', label: 'En Ascenso', color: PALETTE.yellow, pct: 0.58 };
  return { grade: 'B', label: 'Explorador', color: PALETTE.blue, pct: 0.42 };
}

function computeStreakLevel(streak, todayCount, pendingToday) {
  if (streak === 0) {
    return { badge: 'MODO DESCANSO', title: 'Listo para despegar', color: PALETTE.blue };
  }
  if (pendingToday) {
    return { badge: '¡RACHA EN RIESGO!', title: 'Haz 1 commit hoy', color: PALETTE.yellow };
  }
  if (streak >= 30) {
    return { badge: 'LEYENDA 30+', title: 'Lv. 6 · Imparable', color: PALETTE.pink };
  }
  if (streak >= 14) {
    return { badge: 'MODO TURBO', title: 'Lv. 5 · Turbo Dev', color: PALETTE.purple };
  }
  if (streak >= 7) {
    return { badge: 'ON FIRE', title: 'Lv. 4 · Semana Perfecta', color: PALETTE.orange };
  }
  if (streak >= 3) {
    return { badge: 'EN RACHA', title: 'Lv. 3 · Constante', color: PALETTE.green };
  }
  return {
    badge: todayCount > 0 ? 'ACTIVO HOY' : 'ARRANCANDO',
    title: 'Lv. 2 · Calentando',
    color: PALETTE.cyan,
  };
}

/* ============================================================================
 * SVG 1: Animated Tokyo Night Neon Header Banner (850 x 210)
 * ========================================================================== */
function renderHeaderSvg(stats) {
  const statusText = stats.todayCount > 0
    ? `ONLINE · ${stats.todayCount} ${stats.todayCount === 1 ? 'COMMIT' : 'COMMITS'} HOY · RACHA ${stats.currentStreak}D`
    : stats.currentStreak > 0
      ? `ONLINE · RACHA ${stats.currentStreak}D ACTIVA · AI-DLC`
      : 'ONLINE · AI-DLC · LOCAL-FIRST · EDTECH';

  const pillWidth = Math.max(240, Math.round(statusText.length * 6.9 + 46));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 210" width="850" height="210" role="img" aria-label="Hesiquio Zárate - Desarrollador de Software y Docente Investigador">
  <defs>
    <linearGradient id="hdr-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f111a"/>
      <stop offset="50%" stop-color="#161626"/>
      <stop offset="100%" stop-color="#1a1b2e"/>
    </linearGradient>
    <linearGradient id="hdr-border" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="50%" stop-color="#bb9af7"/>
      <stop offset="100%" stop-color="#f7768e"/>
    </linearGradient>
    <linearGradient id="hdr-title" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="48%" stop-color="#bb9af7"/>
      <stop offset="100%" stop-color="#f7768e"/>
    </linearGradient>
    <radialGradient id="glow-left" cx="15%" cy="25%" r="45%">
      <stop offset="0%" stop-color="#7dcfff" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#7dcfff" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow-right" cx="88%" cy="78%" r="45%">
      <stop offset="0%" stop-color="#f7768e" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#f7768e" stop-opacity="0"/>
    </radialGradient>
    <pattern id="cyber-grid" width="34" height="34" patternUnits="userSpaceOnUse">
      <path d="M 34 0 L 0 0 0 34" fill="none" stroke="#292e42" stroke-width="0.7" opacity="0.5"/>
    </pattern>
    <clipPath id="hdr-clip">
      <rect x="2" y="2" width="846" height="206" rx="16"/>
    </clipPath>
    <style>
      .sans { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      @keyframes pulseDot {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.45; transform: scale(0.85); }
      }
      @keyframes blinkCursor {
        0%, 49% { opacity: 1; }
        50%, 100% { opacity: 0; }
      }
      @keyframes floatNode {
        0%, 100% { transform: translateY(0px); opacity: 0.55; }
        50% { transform: translateY(-6px); opacity: 0.95; }
      }
      .dot-live { animation: pulseDot 2.2s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
      .cursor { animation: blinkCursor 1.1s steps(1) infinite; }
      .node-1 { animation: floatNode 4.2s ease-in-out infinite; }
      .node-2 { animation: floatNode 5.4s ease-in-out 0.8s infinite; }
      .node-3 { animation: floatNode 4.8s ease-in-out 1.6s infinite; }
    </style>
  </defs>

  <g clip-path="url(#hdr-clip)">
    <rect x="0" y="0" width="850" height="210" fill="url(#hdr-bg)"/>
    <rect x="0" y="0" width="850" height="210" fill="url(#cyber-grid)"/>
    <rect x="0" y="0" width="850" height="210" fill="url(#glow-left)"/>
    <rect x="0" y="0" width="850" height="210" fill="url(#glow-right)"/>

    <!-- Top glowing bar -->
    <rect x="0" y="0" width="850" height="3.5" fill="url(#hdr-border)"/>

    <!-- Decorative cyber nodes on the right -->
    <g opacity="0.75">
      <line x1="690" y1="54" x2="758" y2="92" stroke="#7aa2f7" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>
      <line x1="758" y1="92" x2="796" y2="52" stroke="#bb9af7" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>
      <line x1="758" y1="92" x2="725" y2="152" stroke="#f7768e" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>
      <line x1="725" y1="152" x2="804" y2="146" stroke="#7dcfff" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>
      <circle class="node-1" cx="690" cy="54" r="4.5" fill="#7dcfff"/>
      <circle class="node-2" cx="758" cy="92" r="6" fill="#bb9af7"/>
      <circle class="node-3" cx="796" cy="52" r="3.5" fill="#9ece6a"/>
      <circle class="node-1" cx="725" cy="152" r="4.5" fill="#f7768e"/>
      <circle class="node-2" cx="804" cy="146" r="3.5" fill="#ff9e64"/>
    </g>

    <!-- HUD Corner Brackets -->
    <path d="M 20 34 L 20 20 L 34 20" fill="none" stroke="#7dcfff" stroke-width="2" opacity="0.7"/>
    <path d="M 830 34 L 830 20 L 816 20" fill="none" stroke="#f7768e" stroke-width="2" opacity="0.7"/>
    <path d="M 20 176 L 20 190 L 34 190" fill="none" stroke="#bb9af7" stroke-width="2" opacity="0.7"/>
    <path d="M 830 176 L 830 190 L 816 190" fill="none" stroke="#7dcfff" stroke-width="2" opacity="0.7"/>

    <!-- Live Status Pill -->
    <g transform="translate(42, 32)">
      <rect x="0" y="0" width="${pillWidth}" height="26" rx="13" fill="#1a1b26" stroke="#2f3549" stroke-width="1"/>
      <circle class="dot-live" cx="16" cy="13" r="4.5" fill="#9ece6a"/>
      <text x="30" y="17" class="mono" font-size="10.5" font-weight="600" fill="#9ece6a" letter-spacing="0.7">${escapeXml(statusText)}</text>
    </g>

    <!-- Main Name -->
    <text x="42" y="106" class="sans" font-size="40" font-weight="800" fill="url(#hdr-title)" letter-spacing="-0.5">¡Hola! Soy Hesiquio Zárate</text>

    <!-- Role Subtitle -->
    <text x="42" y="136" class="sans" font-size="15.5" font-weight="600" fill="#c0caf5">
      Desarrollador de Software <tspan fill="#7dcfff">·</tspan> Docente Investigador <tspan fill="#bb9af7">·</tspan> Impulsor de AI-DLC
    </text>

    <!-- Terminal Line -->
    <g transform="translate(42, 156)">
      <rect x="0" y="0" width="490" height="28" rx="7" fill="#0d0f18" stroke="#292e42" stroke-width="1"/>
      <text x="12" y="18" class="mono" font-size="12" fill="#7dcfff">❯</text>
      <text x="27" y="18" class="mono" font-size="12" fill="#a9b1d6">building <tspan fill="#bb9af7">local-first</tspan> &amp; <tspan fill="#9ece6a">gamified EdTech</tspan> @ <tspan fill="#ff9e64">Tec de Escárcega</tspan></text>
      <rect class="cursor" x="454" y="8" width="7" height="13" rx="1" fill="#f7768e"/>
    </g>
  </g>

  <!-- Outer neon frame -->
  <rect x="1.5" y="1.5" width="847" height="207" rx="16" fill="none" stroke="url(#hdr-border)" stroke-width="1.5" opacity="0.75"/>
</svg>`;
}

/* ============================================================================
 * SVG 2: Daily Dev HUD — Today's Commits + Current Streak + Longest & 7-Day Bars (850 x 260)
 * ========================================================================== */
function renderStreakTodaySvg(stats) {
  const {
    todayCount,
    currentStreak,
    currentStart,
    currentEnd,
    streakPendingToday,
    longestStreak,
    longestStart,
    longestEnd,
    last7Days,
    localNow,
    streakLevel,
  } = stats;

  // Daily XP Progress Bar (left panel)
  const xpRatio = Math.min(todayCount / DAILY_GOAL, 1);
  const xpWidth = Math.max(todayCount > 0 ? 10 : 0, Math.round(xpRatio * 204));
  const xpLabel = todayCount >= DAILY_GOAL
    ? `¡Meta diaria superada! (${todayCount}/${DAILY_GOAL})`
    : `${todayCount}/${DAILY_GOAL} meta diaria · ${Math.round(xpRatio * 100)}% XP`;

  // Streak Ring (center panel, r=42, circumference ~ 263.89)
  const ringR = 42;
  const ringCirc = 2 * Math.PI * ringR;
  const streakTarget = currentStreak >= 30 ? 60 : currentStreak >= 14 ? 30 : currentStreak >= 7 ? 14 : 7;
  const ringProgress = currentStreak === 0 ? 0.04 : Math.min(Math.max(currentStreak / streakTarget, 0.12), 1);
  const ringOffset = (ringCirc * (1 - ringProgress)).toFixed(2);

  const currentRange = currentStreak > 0
    ? `${formatDateShort(currentStart)} – ${formatDateShort(currentEnd)}`
    : 'Sin racha activa';

  const longestRange = longestStreak > 0
    ? `${formatDateShort(longestStart, true)} – ${formatDateShort(longestEnd, true)}`
    : '—';

  // 7-day mini bar chart (right panel: baseline y=222, maxH=38 => top=184, count label=179, well below y=156 title)
  const max7 = Math.max(...last7Days.map((d) => d.count), 1);
  const barMaxH = 38;
  const barBaseline = 222;
  const barsSvg = last7Days
    .map((d, idx) => {
      const bx = 602 + idx * 30;
      const bh = d.count === 0 ? 4 : Math.max(7, Math.round((d.count / max7) * barMaxH));
      const by = barBaseline - bh;
      const fill = d.isToday
        ? 'url(#bar-today)'
        : d.count > 0
          ? 'url(#bar-active)'
          : '#24283b';
      const labelColor = d.isToday ? PALETTE.cyan : PALETTE.muted;
      const countText = d.count > 0
        ? `<text x="${bx + 9}" y="${by - 5}" text-anchor="middle" class="mono" font-size="9.5" font-weight="700" fill="${d.isToday ? PALETTE.cyan : PALETTE.text}">${d.count}</text>`
        : '';
      return `
      ${countText}
      <rect x="${bx}" y="${by}" width="18" height="${bh}" rx="4" fill="${fill}"/>
      <text x="${bx + 9}" y="238" text-anchor="middle" class="mono" font-size="10" font-weight="${d.isToday ? '700' : '500'}" fill="${labelColor}">${d.label}</text>`;
    })
    .join('');

  const todaySubtext = todayCount === 0
    ? (streakPendingToday ? '¡Haz 1 commit para salvar tu racha!' : 'Aún sin commits hoy — ¡a darle!')
    : todayCount === 1
      ? '1 contribución registrada hoy'
      : `${todayCount} contribuciones registradas hoy`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 272" width="850" height="272" role="img" aria-label="Panel diario de contribuciones y racha de Hesiquio">
  <defs>
    <linearGradient id="st-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#13141f"/>
      <stop offset="100%" stop-color="#1a1b26"/>
    </linearGradient>
    <linearGradient id="st-border" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="50%" stop-color="#ff9e64"/>
      <stop offset="100%" stop-color="#f7768e"/>
    </linearGradient>
    <linearGradient id="xp-fill" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="55%" stop-color="#9ece6a"/>
      <stop offset="100%" stop-color="#73daca"/>
    </linearGradient>
    <linearGradient id="ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ff9e64"/>
      <stop offset="50%" stop-color="#f7768e"/>
      <stop offset="100%" stop-color="#bb9af7"/>
    </linearGradient>
    <linearGradient id="bar-active" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#bb9af7"/>
      <stop offset="100%" stop-color="#7aa2f7"/>
    </linearGradient>
    <linearGradient id="bar-today" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="100%" stop-color="#9ece6a"/>
    </linearGradient>
    <style>
      .sans { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      @keyframes softPulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.65; }
      }
      .pulse { animation: softPulse 2.6s ease-in-out infinite; }
    </style>
  </defs>

  <!-- Main Card -->
  <rect x="1.5" y="1.5" width="847" height="269" rx="16" fill="url(#st-bg)" stroke="url(#st-border)" stroke-width="1.5" opacity="0.95"/>

  <!-- HUD Header Bar -->
  <text x="26" y="34" class="mono" font-size="12" font-weight="700" fill="#7dcfff" letter-spacing="1.2">⚡ DAILY DEV HUD · HOY &amp; RACHA</text>

  <!-- Status Badge Pill -->
  <g transform="translate(500, 16)">
    <rect x="0" y="0" width="136" height="24" rx="12" fill="#24283b" stroke="${streakLevel.color}" stroke-width="1"/>
    <text x="68" y="15.5" text-anchor="middle" class="mono" font-size="10" font-weight="700" fill="${streakLevel.color}">${escapeXml(streakLevel.badge)}</text>
  </g>

  <!-- Updated Timestamp -->
  <text x="824" y="32" text-anchor="end" class="mono" font-size="10.5" fill="#787c99">${escapeXml(localNow.displayDate)} · ${escapeXml(localNow.displayTime)}</text>
  <line x1="24" y1="48" x2="826" y2="48" stroke="#292e42" stroke-width="1"/>

  <!-- ================= PANEL 1: COMMITS DE HOY (x: 24..278) ================= -->
  <rect x="24" y="64" width="254" height="186" rx="12" fill="#1a1b26" stroke="#292e42" stroke-width="1"/>
  <text x="42" y="88" class="mono" font-size="11" font-weight="700" fill="#7dcfff" letter-spacing="0.8">🎯 COMMITS DE HOY</text>
  <text x="260" y="88" text-anchor="end" class="mono" font-size="10" fill="#565f89">${escapeXml(formatDateShort(localNow.dateStr))}</text>

  <text x="42" y="156" class="sans" font-size="56" font-weight="800" fill="${todayCount > 0 ? PALETTE.green : PALETTE.text}">${todayCount}</text>
  <text x="${todayCount >= 10 ? 118 : 84}" y="144" class="sans" font-size="13" font-weight="600" fill="#a9b1d6">${todayCount === 1 ? 'contribución' : 'contribuciones'}</text>
  <text x="${todayCount >= 10 ? 118 : 84}" y="160" class="mono" font-size="10.5" fill="#787c99">en tu perfil hoy</text>

  <text x="42" y="189" class="sans" font-size="11" fill="#a9b1d6">${escapeXml(todaySubtext)}</text>

  <!-- Daily XP Progress Bar -->
  <rect x="42" y="202" width="218" height="10" rx="5" fill="#24283b"/>
  <rect x="42" y="202" width="${Math.min(Math.round(xpRatio * 218), 218)}" height="10" rx="5" fill="url(#xp-fill)"/>
  <text x="42" y="232" class="mono" font-size="10" fill="#73daca">${escapeXml(xpLabel)}</text>

  <!-- ================= PANEL 2: RACHA ACTUAL (x: 294..566) ================= -->
  <rect x="294" y="64" width="272" height="186" rx="12" fill="#1a1b26" stroke="#292e42" stroke-width="1"/>
  <text x="430" y="88" text-anchor="middle" class="mono" font-size="11" font-weight="700" fill="#ff9e64" letter-spacing="0.8">🔥 RACHA ACTUAL</text>

  <!-- Glowing Progress Ring -->
  <g transform="translate(430, 150)">
    <circle cx="0" cy="0" r="${ringR}" fill="none" stroke="#24283b" stroke-width="8"/>
    <circle class="pulse" cx="0" cy="0" r="${ringR}" fill="none" stroke="url(#ring-grad)" stroke-width="8" stroke-linecap="round"
      stroke-dasharray="${ringCirc.toFixed(2)}" stroke-dashoffset="${ringOffset}" transform="rotate(-90)"/>
    <text x="0" y="6" text-anchor="middle" class="sans" font-size="30" font-weight="800" fill="#eef2ff">${currentStreak}</text>
    <text x="0" y="22" text-anchor="middle" class="mono" font-size="10" font-weight="600" fill="#ff9e64">${currentStreak === 1 ? 'DÍA' : 'DÍAS'}</text>
  </g>

  <text x="430" y="217" text-anchor="middle" class="mono" font-size="10.5" font-weight="600" fill="${streakLevel.color}">${escapeXml(streakLevel.title)}</text>
  <text x="430" y="234" text-anchor="middle" class="mono" font-size="10" fill="#787c99">${escapeXml(currentRange)}</text>

  <!-- ================= PANEL 3: RACHA RÉCORD + 7 DÍAS (x: 582..826) ================= -->
  <rect x="582" y="64" width="244" height="186" rx="12" fill="#1a1b26" stroke="#292e42" stroke-width="1"/>
  <text x="600" y="88" class="mono" font-size="11" font-weight="700" fill="#e0af68" letter-spacing="0.8">🏆 RÉCORD HISTÓRICO</text>

  <text x="600" y="116" class="sans" font-size="24" font-weight="800" fill="#eef2ff">${longestStreak} <tspan font-size="12" font-weight="600" fill="#e0af68">días seguidos</tspan></text>
  <text x="600" y="131" class="mono" font-size="9.5" fill="#787c99">${escapeXml(longestRange)}</text>

  <line x1="600" y1="141" x2="808" y2="141" stroke="#292e42" stroke-width="1"/>
  <text x="600" y="156" class="mono" font-size="9.5" font-weight="600" fill="#bb9af7" letter-spacing="0.6">ÚLTIMOS 7 DÍAS</text>

  <!-- 7-Day Bars -->
  ${barsSvg}
</svg>`;
}

/* ============================================================================
 * SVG 3: General GitHub Stats + Top Languages (850 x 250)
 * ========================================================================== */
function renderStatsLangsSvg(stats) {
  const {
    yearTotal,
    allTimeTotal,
    activeDaysYear,
    bestDayYear,
    user,
    topLanguages,
    devRank,
  } = stats;

  // Rank Ring (r=38, circ ~ 238.76)
  const rR = 38;
  const rCirc = 2 * Math.PI * rR;
  const rOffset = (rCirc * (1 - devRank.pct)).toFixed(2);

  // Stacked language bar (width = 352px, symmetric 20px left/right inside 434..826)
  const barTotalW = 352;
  const sumPct = topLanguages.reduce((a, l) => a + l.pct, 0) || 100;
  let curX = 0;
  const stackedSegments = topLanguages
    .map((l, idx) => {
      const w = idx === topLanguages.length - 1
        ? Math.max(barTotalW - curX, 2)
        : Math.max(4, Math.round((l.pct / sumPct) * barTotalW));
      const seg = `<rect x="${curX}" y="0" width="${w}" height="11" fill="${l.color}"/>`;
      curX += w;
      return seg;
    })
    .join('');

  // Language list rows (2 columns x 3 rows, symmetric 20px margins)
  const langRows = topLanguages
    .map((l, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const lx = 454 + col * 186;
      const ly = 112 + row * 40;
      const colW = 166;
      const microW = Math.max(8, Math.round((l.pct / 100) * colW));
      return `
      <g transform="translate(${lx}, ${ly})">
        <circle cx="5" cy="5" r="4.5" fill="${l.color}"/>
        <text x="16" y="9" class="sans" font-size="12" font-weight="600" fill="#c0caf5">${escapeXml(l.name)}</text>
        <text x="${colW}" y="9" text-anchor="end" class="mono" font-size="11" font-weight="700" fill="#a9b1d6">${l.pct}%</text>
        <rect x="0" y="16" width="${colW}" height="5" rx="2.5" fill="#24283b"/>
        <rect x="0" y="16" width="${microW}" height="5" rx="2.5" fill="${l.color}"/>
      </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 250" width="850" height="250" role="img" aria-label="Estadísticas generales y lenguajes más usados de Hesiquio">
  <defs>
    <linearGradient id="sl-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#13141f"/>
      <stop offset="100%" stop-color="#1a1b26"/>
    </linearGradient>
    <linearGradient id="sl-border" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#bb9af7"/>
      <stop offset="50%" stop-color="#7aa2f7"/>
      <stop offset="100%" stop-color="#73daca"/>
    </linearGradient>
    <clipPath id="lang-bar-clip">
      <rect x="0" y="0" width="${barTotalW}" height="11" rx="5.5"/>
    </clipPath>
    <style>
      .sans { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    </style>
  </defs>

  <rect x="1.5" y="1.5" width="847" height="247" rx="16" fill="url(#sl-bg)" stroke="url(#sl-border)" stroke-width="1.5" opacity="0.95"/>

  <!-- ================= LEFT PANEL: GITHUB STATS (x: 24..418) ================= -->
  <rect x="24" y="20" width="394" height="210" rx="12" fill="#1a1b26" stroke="#292e42" stroke-width="1"/>
  <text x="42" y="45" class="mono" font-size="11.5" font-weight="700" fill="#bb9af7" letter-spacing="0.9">📊 ESTADÍSTICAS GITHUB</text>
  <line x1="42" y1="56" x2="400" y2="56" stroke="#292e42" stroke-width="1"/>

  <!-- Metrics List -->
  <g transform="translate(42, 78)">
    <text x="0" y="0" class="sans" font-size="12.5" fill="#a9b1d6">⚡ Contribuciones (365d)</text>
    <text x="236" y="0" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#7dcfff">${formatNumber(yearTotal)}</text>

    <text x="0" y="28" class="sans" font-size="12.5" fill="#a9b1d6">🌌 Histórico (desde ${user.sinceYear})</text>
    <text x="236" y="28" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#bb9af7">${formatNumber(allTimeTotal)}</text>

    <text x="0" y="56" class="sans" font-size="12.5" fill="#a9b1d6">📅 Días activos (365d)</text>
    <text x="236" y="56" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#9ece6a">${activeDaysYear} días</text>

    <text x="0" y="84" class="sans" font-size="12.5" fill="#a9b1d6">🚀 Mejor día (365d)</text>
    <text x="236" y="84" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#ff9e64">${bestDayYear.count} (${escapeXml(formatDateShort(bestDayYear.date))})</text>

    <text x="0" y="112" class="sans" font-size="12.5" fill="#a9b1d6">📦 Repos públicos</text>
    <text x="236" y="112" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#e0af68">${user.publicRepos}</text>

    <text x="0" y="140" class="sans" font-size="12.5" fill="#a9b1d6">👥 Seguidores</text>
    <text x="236" y="140" text-anchor="end" class="mono" font-size="13.5" font-weight="700" fill="#73daca">${user.followers}</text>
  </g>

  <!-- Gamified Dev Rank Ring -->
  <g transform="translate(348, 134)">
    <circle cx="0" cy="0" r="${rR}" fill="none" stroke="#24283b" stroke-width="7"/>
    <circle cx="0" cy="0" r="${rR}" fill="none" stroke="${devRank.color}" stroke-width="7" stroke-linecap="round"
      stroke-dasharray="${rCirc.toFixed(2)}" stroke-dashoffset="${rOffset}" transform="rotate(-90)"/>
    <text x="0" y="8" text-anchor="middle" class="sans" font-size="28" font-weight="800" fill="${devRank.color}">${escapeXml(devRank.grade)}</text>
    <text x="0" y="58" text-anchor="middle" class="mono" font-size="9.5" font-weight="700" fill="#c0caf5">RANK ANUAL</text>
    <text x="0" y="72" text-anchor="middle" class="sans" font-size="9.5" fill="#787c99">${escapeXml(devRank.label)}</text>
  </g>

  <!-- ================= RIGHT PANEL: TOP LANGUAGES (x: 434..826) ================= -->
  <rect x="434" y="20" width="392" height="210" rx="12" fill="#1a1b26" stroke="#292e42" stroke-width="1"/>
  <text x="454" y="45" class="mono" font-size="11.5" font-weight="700" fill="#73daca" letter-spacing="0.9">💻 LENGUAJES MÁS USADOS</text>
  <text x="806" y="45" text-anchor="end" class="mono" font-size="10" fill="#565f89">repos públicos</text>
  <line x1="454" y1="56" x2="806" y2="56" stroke="#292e42" stroke-width="1"/>

  <!-- Stacked Neon Bar -->
  <g transform="translate(454, 74)" clip-path="url(#lang-bar-clip)">
    <rect x="0" y="0" width="${barTotalW}" height="11" fill="#24283b"/>
    ${stackedSegments}
  </g>

  <!-- Top 6 Languages Grid -->
  ${langRows}
</svg>`;
}

/* ============================================================================
 * SVG 4: 30-Day Neon Activity Area/Line Graph (850 x 230)
 * ========================================================================== */
function renderActivityGraphSvg(stats) {
  const { last30Days, total30d, activeDays30d, peak30d } = stats;

  const padL = 52;
  const padR = 28;
  const padT = 66;
  const padB = 38;
  const chartW = 850 - padL - padR; // 770
  const chartH = 230 - padT - padB; // 126

  const maxVal = Math.max(...last30Days.map((d) => d.count), 4);
  const yCeiling = Math.max(4, Math.ceil(maxVal / 4) * 4);

  const points = last30Days.map((d, i) => {
    const x = padL + (i / (last30Days.length - 1)) * chartW;
    const y = padT + chartH - (d.count / yCeiling) * chartH;
    return { ...d, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  // Smooth monotone-like cubic bezier curve
  let linePath = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = Number(((p0.x + p1.x) / 2).toFixed(1));
    linePath += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }

  const baseY = padT + chartH;
  const areaPath = `${linePath} L ${points[points.length - 1].x} ${baseY} L ${points[0].x} ${baseY} Z`;

  // Horizontal gridlines (5 even integer ticks)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = Math.round(yCeiling * t);
    const y = Number((padT + chartH - t * chartH).toFixed(1));
    return `
      <line x1="${padL}" y1="${y}" x2="${padL + chartW}" y2="${y}" stroke="#24283b" stroke-width="1" stroke-dasharray="${t === 0 ? 'none' : '4 4'}"/>
      <text x="${padL - 10}" y="${y + 4}" text-anchor="end" class="mono" font-size="10" fill="#565f89">${val}</text>`;
  }).join('');

  // X-axis date ticks (every 5 days + today)
  const xTickIndices = [0, 5, 10, 15, 20, 25, 29];
  const xLabels = xTickIndices
    .map((idx) => {
      const p = points[idx];
      const textAnchor = idx === 0 ? 'start' : idx === 29 ? 'end' : 'middle';
      return `<text x="${p.x}" y="${baseY + 20}" text-anchor="${textAnchor}" class="mono" font-size="10" fill="${idx === 29 ? PALETTE.cyan : PALETTE.muted}">${escapeXml(formatDateShort(p.date))}</text>`;
    })
    .join('');

  // Data point circles
  const dots = points
    .map((p) => {
      const isPeak = p.date === peak30d.date && p.count > 0;
      if (p.isToday) {
        const todayLabel = p.count > 0
          ? `<text x="${p.x}" y="${Math.max(p.y - 12, padT - 4)}" text-anchor="end" class="mono" font-size="10" font-weight="700" fill="#7dcfff">${p.count} hoy</text>`
          : '';
        return `
          <circle class="today-ring" cx="${p.x}" cy="${p.y}" r="8" fill="#7dcfff" opacity="0.25"/>
          <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#7dcfff" stroke="#0f111a" stroke-width="1.5"/>
          ${todayLabel}`;
      }
      if (isPeak) {
        return `
          <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#f7768e" stroke="#0f111a" stroke-width="1.5"/>
          <text x="${p.x}" y="${Math.max(p.y - 10, padT - 4)}" text-anchor="middle" class="mono" font-size="10" font-weight="700" fill="#f7768e">${p.count}</text>`;
      }
      if (p.count > 0) {
        return `<circle cx="${p.x}" cy="${p.y}" r="2.8" fill="#bb9af7"/>`;
      }
      return '';
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 850 230" width="850" height="230" role="img" aria-label="Gráfica de actividad de los últimos 30 días de Hesiquio">
  <defs>
    <linearGradient id="ag-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#13141f"/>
      <stop offset="100%" stop-color="#1a1b26"/>
    </linearGradient>
    <linearGradient id="ag-border" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7dcfff"/>
      <stop offset="50%" stop-color="#bb9af7"/>
      <stop offset="100%" stop-color="#f7768e"/>
    </linearGradient>
    <linearGradient id="ag-line" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7aa2f7"/>
      <stop offset="50%" stop-color="#bb9af7"/>
      <stop offset="85%" stop-color="#f7768e"/>
      <stop offset="100%" stop-color="#7dcfff"/>
    </linearGradient>
    <linearGradient id="ag-area" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#bb9af7" stop-opacity="0.34"/>
      <stop offset="70%" stop-color="#7aa2f7" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#1a1b26" stop-opacity="0"/>
    </linearGradient>
    <style>
      .sans { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif; }
      .mono { font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
      @keyframes ping {
        0%, 100% { r: 8; opacity: 0.3; }
        50% { r: 12; opacity: 0.08; }
      }
      .today-ring { animation: ping 2.2s ease-in-out infinite; }
    </style>
  </defs>

  <rect x="1.5" y="1.5" width="847" height="227" rx="16" fill="url(#ag-bg)" stroke="url(#ag-border)" stroke-width="1.5" opacity="0.95"/>

  <!-- Header & Summary Pills -->
  <text x="26" y="34" class="mono" font-size="12" font-weight="700" fill="#f7768e" letter-spacing="1.1">📈 PULSO DE ACTIVIDAD · ÚLTIMOS 30 DÍAS</text>

  <g transform="translate(466, 16)">
    <rect x="0" y="0" width="112" height="24" rx="12" fill="#24283b"/>
    <text x="56" y="15.5" text-anchor="middle" class="mono" font-size="10" fill="#c0caf5">30d: <tspan font-weight="700" fill="#7dcfff">${total30d}</tspan></text>

    <rect x="120" y="0" width="112" height="24" rx="12" fill="#24283b"/>
    <text x="176" y="15.5" text-anchor="middle" class="mono" font-size="10" fill="#c0caf5">Pico: <tspan font-weight="700" fill="#f7768e">${peak30d.count}/día</tspan></text>

    <rect x="240" y="0" width="118" height="24" rx="12" fill="#24283b"/>
    <text x="299" y="15.5" text-anchor="middle" class="mono" font-size="10" fill="#c0caf5">Activos: <tspan font-weight="700" fill="#9ece6a">${activeDays30d}/30</tspan></text>
  </g>

  <line x1="24" y1="48" x2="826" y2="48" stroke="#292e42" stroke-width="1"/>

  <!-- Grid, Area, Line, Dots, Labels -->
  ${ticks}
  <path d="${areaPath}" fill="url(#ag-area)"/>
  <path d="${linePath}" fill="none" stroke="url(#ag-line)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  ${dots}
  ${xLabels}
</svg>`;
}

function updateReadmeStatsBlock(stats) {
  const readmePath = join(ROOT_DIR, 'README.md');
  if (!existsSync(readmePath)) return;
  const content = readFileSync(readmePath, 'utf8');
  const startMarker = '<!-- STATS:START -->';
  const endMarker = '<!-- STATS:END -->';
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return;

  const badgeToday = encodeURIComponent(`${stats.todayCount} hoy`);
  const badgeStreak = encodeURIComponent(`${stats.currentStreak} días`);
  const badgeLongest = encodeURIComponent(`${stats.longestStreak} días`);
  const badgeYear = encodeURIComponent(`${stats.yearTotal} este año`);

  const block = [
    startMarker,
    '<p align="center">',
    `  <img src="https://img.shields.io/badge/🎯_Commits_Hoy-${badgeToday}-7dcfff?style=for-the-badge&labelColor=1a1b26" alt="Commits Hoy" />`,
    `  <img src="https://img.shields.io/badge/🔥_Racha_Actual-${badgeStreak}-ff9e64?style=for-the-badge&labelColor=1a1b26" alt="Racha Actual" />`,
    `  <img src="https://img.shields.io/badge/🏆_Récord-${badgeLongest}-bb9af7?style=for-the-badge&labelColor=1a1b26" alt="Récord de Racha" />`,
    `  <img src="https://img.shields.io/badge/⚡_Último_Año-${badgeYear}-9ece6a?style=for-the-badge&labelColor=1a1b26" alt="Contribuciones del Año" />`,
    '</p>',
    endMarker,
  ].join('\n');

  const updated = content.slice(0, startIdx) + block + content.slice(endIdx + endMarker.length);
  if (updated !== content) {
    writeFileSync(readmePath, updated, 'utf8');
  }
}

async function main() {
  console.log(`Fetching GitHub profile telemetry for @${USERNAME}...`);
  const stats = await fetchProfileData();

  mkdirSync(ASSETS_DIR, { recursive: true });
  writeFileSync(join(ASSETS_DIR, 'header.svg'), renderHeaderSvg(stats), 'utf8');
  writeFileSync(join(ASSETS_DIR, 'streak-today.svg'), renderStreakTodaySvg(stats), 'utf8');
  writeFileSync(join(ASSETS_DIR, 'stats-langs.svg'), renderStatsLangsSvg(stats), 'utf8');
  writeFileSync(join(ASSETS_DIR, 'activity-graph.svg'), renderActivityGraphSvg(stats), 'utf8');

  updateReadmeStatsBlock(stats);

  console.log('Generated SVGs successfully:', {
    todayCount: stats.todayCount,
    currentStreak: stats.currentStreak,
    longestStreak: stats.longestStreak,
    yearTotal: stats.yearTotal,
    allTimeTotal: stats.allTimeTotal,
    rank: stats.devRank.grade,
    topLanguages: stats.topLanguages.map((l) => `${l.name} (${l.pct}%)`),
  });
}

main().catch((err) => {
  console.error('Failed to update stats:', err);
  process.exit(1);
});
