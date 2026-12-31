// Calendar celebrations mail for KopaBook account holders.
// Rules (Fortune, 2026-12-31 / 2027-01-01):
// - Customized personal wish per user, sent at 10:00 in the user's own
//   timezone on the day itself (start of their day, never midnight,
//   never the day after).
// - General events for everyone who has not opted out; national events
//   only for users whose business country matches; religious events
//   ONLY for users who explicitly opted in to that faith's wishes.
//   Nobody's religion is ever inferred.
// - One send per user per event per year (celebration_sends primary
//   key), one per email address, suppression list honoured, daily cap
//   protects the shared Resend free quota (100/day across products).
// Variable-date religious events (Eid, Easter, Diwali...) are added
// here only with a verified date for that year; never guessed.

export const RELIGIOUS_KEYS = ["christian", "muslim", "hindu", "jewish", "other"];
export const DAILY_CAP = 20; // KopaBook share of shared Resend quota

// month/day fixed-date catalogue. `countries` = national, country names
// as stored on businesses.country. `religion` = opt-in key required.
export const EVENTS = [
  { key: "new-year", name: "New Year", month: 1, day: 1, kind: "general" },
  { key: "womens-day", name: "International Women's Day", month: 3, day: 8, kind: "general" },
  { key: "workers-day", name: "Workers' Day", month: 5, day: 1, kind: "general" },
  { key: "teachers-day", name: "World Teachers' Day", month: 10, day: 5, kind: "general" },
  { key: "ng-democracy-day", name: "Democracy Day", month: 6, day: 12, kind: "national", countries: ["Nigeria"] },
  { key: "ng-independence-day", name: "Independence Day", month: 10, day: 1, kind: "national", countries: ["Nigeria"] },
  { key: "gh-independence-day", name: "Independence Day", month: 3, day: 6, kind: "national", countries: ["Ghana"] },
  { key: "gh-republic-day", name: "Republic Day", month: 7, day: 1, kind: "national", countries: ["Ghana"] },
  { key: "ke-madaraka-day", name: "Madaraka Day", month: 6, day: 1, kind: "national", countries: ["Kenya"] },
  { key: "ke-mashujaa-day", name: "Mashujaa Day", month: 10, day: 20, kind: "national", countries: ["Kenya"] },
  { key: "ke-jamhuri-day", name: "Jamhuri Day", month: 12, day: 12, kind: "national", countries: ["Kenya"] },
  { key: "tz-union-day", name: "Union Day", month: 4, day: 26, kind: "national", countries: ["Tanzania", "United Republic of Tanzania"] },
  { key: "tz-independence-day", name: "Independence Day", month: 12, day: 9, kind: "national", countries: ["Tanzania", "United Republic of Tanzania"] },
  { key: "za-freedom-day", name: "Freedom Day", month: 4, day: 27, kind: "national", countries: ["South Africa"] },
  { key: "za-heritage-day", name: "Heritage Day", month: 9, day: 24, kind: "national", countries: ["South Africa"] },
  { key: "in-republic-day", name: "Republic Day", month: 1, day: 26, kind: "national", countries: ["India"] },
  { key: "in-independence-day", name: "Independence Day", month: 8, day: 15, kind: "national", countries: ["India"] },
  { key: "pk-pakistan-day", name: "Pakistan Day", month: 3, day: 23, kind: "national", countries: ["Pakistan"] },
  { key: "pk-independence-day", name: "Independence Day", month: 8, day: 14, kind: "national", countries: ["Pakistan"] },
  { key: "bd-independence-day", name: "Independence Day", month: 3, day: 26, kind: "national", countries: ["Bangladesh"] },
  { key: "bd-victory-day", name: "Victory Day", month: 12, day: 16, kind: "national", countries: ["Bangladesh"] },
  { key: "iq-national-day", name: "National Day", month: 10, day: 3, kind: "national", countries: ["Iraq"] },
  { key: "af-independence-day", name: "Independence Day", month: 8, day: 19, kind: "national", countries: ["Afghanistan"] },
  { key: "ca-canada-day", name: "Canada Day", month: 7, day: 1, kind: "national", countries: ["Canada"] },
  { key: "us-independence-day", name: "Independence Day", month: 7, day: 4, kind: "national", countries: ["United States", "USA"] },
  { key: "gb-st-georges-day", name: "St George's Day", month: 4, day: 23, kind: "national", countries: ["United Kingdom", "England"] },
  // Religious: explicit opt-in only, never inferred, never default.
  { key: "christmas", name: "Christmas", month: 12, day: 25, kind: "religious", religion: "christian" },
];

export function validTimezone(tz) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; }
  catch { return false; }
}

// Local date/time parts of an instant in a timezone.
export function localParts(date, tz) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

// UTC instant of HH:00 local time on a local date in a timezone.
export function zonedHourToUtc(year, month, day, hour, tz) {
  let guess = Date.UTC(year, month - 1, day, hour, 0, 0);
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
    const diff = Date.UTC(year, month - 1, day, hour, 0, 0) - asUtc;
    if (!diff) break;
    guess += diff;
  }
  return new Date(guess);
}

export function eventAllowed(event, { country, prefs }) {
  if (event.kind === "general") return prefs.general !== 0;
  if (event.kind === "national") {
    if (prefs.national === 0) return false;
    const c = String(country || "").trim().toLowerCase();
    return event.countries.some((x) => x.toLowerCase() === c);
  }
  if (event.kind === "religious") {
    return (prefs.religious || []).includes(event.religion);
  }
  return false;
}

// Events whose local date (in the user's timezone) is today, with the
// 10:00 local send instant. `due` = 10:00 reached and still same day.
export function eventsToday({ country, prefs, timezone, now = new Date() }) {
  const tz = validTimezone(timezone) ? timezone : "Africa/Lagos";
  const local = localParts(now, tz);
  return EVENTS
    .filter((e) => e.month === local.month && e.day === local.day)
    .filter((e) => eventAllowed(e, { country, prefs }))
    .map((e) => {
      const sendAt = zonedHourToUtc(local.year, local.month, local.day, 10, tz);
      return { ...e, year: local.year, eventKey: `${e.key}-${local.year}`,
        timezone: tz, sendAt, due: now >= sendAt };
    });
}

export function normalizePrefs(row) {
  if (!row) return { general: 1, national: 1, religious: [], timezone: null };
  let religious = [];
  try { religious = JSON.parse(row.religious_json || "[]"); } catch { religious = []; }
  return {
    general: row.general === 0 ? 0 : 1,
    national: row.national === 0 ? 0 : 1,
    religious: (Array.isArray(religious) ? religious : []).filter((k) => RELIGIOUS_KEYS.includes(k)),
    timezone: row.timezone || null,
  };
}

// Customized wish. Personal: first name + their business when known.
export function celebrationMessage(event, { firstName, businessName }) {
  const name = String(firstName || "").trim() || "there";
  const biz = String(businessName || "").trim();
  const year = event.year;
  if (event.key === "new-year") {
    return {
      subject: `Happy New Year ${year}, ${name} - from KopaBook`,
      heading: `Happy New Year ${year}, ${name}`,
      paragraphs: [
        `Happy New Year, ${name}. Thank you for keeping your business book with KopaBook${biz ? ` at ${biz}` : ""}.`,
        `May ${year} bring you clear records, steady sales and customers who pay on time. Whatever you are building this year, we will keep your book ready for it: every sale, stock movement, debt and expense recorded as it happens.`,
        `Start the year strong: open KopaBook, check your stock and debts, and record your first sale of ${year}.`,
      ],
    };
  }
  return {
    subject: `Happy ${event.name}, ${name} - from KopaBook`,
    heading: `Happy ${event.name}, ${name}`,
    paragraphs: [
      `Happy ${event.name}, ${name}, from all of us at KopaBook${biz ? ` to you and everyone at ${biz}` : ""}.`,
      `Thank you for building with us. We wish you a good day and a strong season for your business.`,
    ],
  };
}
