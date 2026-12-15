import fs from 'node:fs/promises';
import path from 'node:path';

const token = process.env.GITHUB_TOKEN;
const username = JSON.parse(await fs.readFile(new URL('./config.json', import.meta.url))).username;
const outDir = new URL('./data/', import.meta.url);
const outFile = new URL('./data/github.json', import.meta.url);

if (!token) {
  console.log('GITHUB_TOKEN not set; skipping fetch and keeping existing/sample data.');
  process.exit(0);
}

const query = `
query($login:String!) {
  user(login:$login) {
    login
    name
    followers { totalCount }
    repositories(privacy:PUBLIC, isFork:false, ownerAffiliations:OWNER, first:100, orderBy:{field:STARGAZERS, direction:DESC}) {
      totalCount
      nodes {
        name
        description
        stargazerCount
        forkCount
        primaryLanguage { name color }
        languages(first:10, orderBy:{field:SIZE, direction:DESC}) {
          edges { size node { name color } }
        }
      }
    }
    starredRepositories { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            color
            weekday
          }
        }
      }
    }
  }
}
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    'Authorization': `bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'profile-card-generator'
  },
  body: JSON.stringify({ query, variables: { login: username } })
});

if (!res.ok) {
  const text = await res.text();
  console.error(`GitHub API error ${res.status}: ${text.slice(0, 500)}`);
  process.exit(1);
}

const json = await res.json();
if (json.errors) {
  console.error('GitHub GraphQL errors:', JSON.stringify(json.errors).slice(0, 800));
  process.exit(1);
}

const user = json.data.user;
const calendar = user.contributionsCollection.contributionCalendar;
const days = calendar.weeks.flatMap(w => w.contributionDays);

// compute streaks
let currentStreak = 0;
let longestStreak = 0;
let longestStart = null;
let longestEnd = null;
let tempStart = null;
let tempLen = 0;
let prevDate = null;
const today = new Date().toISOString().slice(0, 10);

for (const d of days) {
  if (d.contributionCount > 0) {
    if (tempLen === 0) tempStart = d.date;
    tempLen++;
    if (tempLen > longestStreak) {
      longestStreak = tempLen;
      longestStart = tempStart;
      longestEnd = d.date;
    }
  } else {
    tempLen = 0;
    tempStart = null;
  }
  prevDate = d.date;
}

// current streak: count backwards from today (or last day)
const sorted = [...days].sort((a,b) => a.date.localeCompare(b.date));
let i = sorted.length - 1;
// if today has no contrib yet, allow starting from yesterday
if (i >= 0 && sorted[i].date === today && sorted[i].contributionCount === 0) i--;
for (; i >= 0; i--) {
  if (sorted[i].contributionCount > 0) currentStreak++;
  else break;
}
let currentStart = null;
let currentEnd = null;
if (currentStreak > 0) {
  const endIdx = sorted.findIndex(d => d.date === (sorted[sorted.length-1].date === today && sorted[sorted.length-1].contributionCount === 0 ? sorted[sorted.length-2]?.date : sorted[sorted.length-1].date));
  // recompute current streak end/start cleanly
  let end = sorted.length - 1;
  if (sorted[end].date === today && sorted[end].contributionCount === 0) end--;
  currentEnd = sorted[end]?.date || null;
  currentStart = sorted[end - currentStreak + 1]?.date || null;
}

// language aggregation
const langMap = new Map();
for (const repo of user.repositories.nodes) {
  for (const edge of repo.languages.edges) {
    const name = edge.node.name;
    const prev = langMap.get(name) || { name, color: edge.node.color, size: 0 };
    prev.size += edge.size;
    langMap.set(name, prev);
  }
}
const languages = [...langMap.values()].sort((a,b) => b.size - a.size).slice(0, 8);
const langTotal = languages.reduce((s,l) => s + l.size, 0);
for (const l of languages) l.percent = langTotal ? (l.size / langTotal) * 100 : 0;

// normalize to 100% integer squares
let assigned = 0;
for (const l of languages) { l.squares = Math.round(l.percent); assigned += l.squares; }
// adjust to sum 100
if (languages.length > 0) {
  let diff = 100 - assigned;
  for (let k = 0; diff !== 0 && k < languages.length * 2; k++) {
    const idx = k % languages.length;
    if (diff > 0) { languages[idx].squares++; diff--; }
    else if (languages[idx].squares > 0) { languages[idx].squares--; diff++; }
  }
}

const data = {
  fetchedAt: new Date().toISOString(),
  source: 'github',
  user: {
    login: user.login,
    name: user.name,
    followers: user.followers.totalCount,
    publicRepos: user.repositories.totalCount,
    stars: user.starredRepositories.totalCount,
  },
  stats: {
    commits: user.contributionsCollection.totalCommitContributions + user.contributionsCollection.restrictedContributionsCount,
    prs: user.contributionsCollection.totalPullRequestContributions,
    issues: user.contributionsCollection.totalIssueContributions,
    stars: user.repositories.nodes.reduce((s,r)=>s+r.stargazerCount,0),
    repos: user.repositories.totalCount,
    contributions: calendar.totalContributions
  },
  streak: {
    current: currentStreak,
    currentStart,
    currentEnd,
    longest: longestStreak,
    longestStart,
    longestEnd
  },
  languages,
  calendar: {
    totalContributions: calendar.totalContributions,
    weeks: calendar.weeks
  },
  topRepos: user.repositories.nodes.slice(0, 6).map(r => ({
    name: r.name,
    description: r.description,
    stars: r.stargazerCount,
    language: r.primaryLanguage?.name || null,
    languageColor: r.primaryLanguage?.color || null
  }))
};

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(outFile, JSON.stringify(data, null, 2));
console.log(`Wrote ${outFile.pathname}`);
