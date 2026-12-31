import assert from 'node:assert';
import { eventsToday, zonedHourToUtc, celebrationMessage, normalizePrefs } from '../functions/api/_celebrations.js';
import { celebrationEmail } from '../functions/api/_mail.js';

const defaults = normalizePrefs(null);
assert.deepEqual(defaults.religious, [], 'religious off by default');

// New Year 2027, Lagos: 09:00 local not due, 10:00 local due.
let ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'Africa/Lagos',
  now: new Date('2027-01-01T08:00:00Z') }); // 09:00 WAT
assert.equal(ev.length, 1); assert.equal(ev[0].eventKey, 'new-year-2027');
assert.equal(ev[0].due, false, 'not before 10am local');
ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'Africa/Lagos',
  now: new Date('2027-01-01T09:00:00Z') }); // 10:00 WAT
assert.equal(ev[0].due, true, 'due at 10am local');
assert.equal(ev[0].sendAt.toISOString(), '2027-01-01T09:00:00.000Z');

// Same instant, Los Angeles is 01:00 Jan 1: event today, not due.
ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'America/Los_Angeles',
  now: new Date('2027-01-01T09:00:00Z') });
assert.equal(ev.length, 1); assert.equal(ev[0].due, false, '01:00 local, not due');
// Earlier still, Los Angeles is Dec 31: no event.
ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'America/Los_Angeles',
  now: new Date('2027-01-01T05:00:00Z') });
assert.equal(ev.length, 0, 'still Dec 31 local');
// 10:00 Los Angeles = 18:00 UTC.
assert.equal(zonedHourToUtc(2027, 1, 1, 10, 'America/Los_Angeles').toISOString(),
  '2027-01-01T18:00:00.000Z');
// Dhaka 10:00 = 04:00 UTC.
assert.equal(zonedHourToUtc(2027, 1, 1, 10, 'Asia/Dhaka').toISOString(),
  '2027-01-01T04:00:00.000Z');

// National day only for matching country.
ev = eventsToday({ country: 'Kenya', prefs: defaults, timezone: 'Africa/Nairobi',
  now: new Date('2027-10-01T08:00:00Z') });
assert.equal(ev.length, 0, 'Nigeria Independence not sent to Kenya');
ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'Africa/Lagos',
  now: new Date('2027-10-01T09:30:00Z') });
assert.equal(ev[0].eventKey, 'ng-independence-day-2027');

// Religious: Christmas only with explicit christian opt-in.
ev = eventsToday({ country: 'Nigeria', prefs: defaults, timezone: 'Africa/Lagos',
  now: new Date('2027-12-25T10:00:00Z') });
assert.equal(ev.length, 0, 'no Christmas without opt-in');
ev = eventsToday({ country: 'Nigeria',
  prefs: { general: 1, national: 1, religious: ['christian'] },
  timezone: 'Africa/Lagos', now: new Date('2027-12-25T10:00:00Z') });
assert.equal(ev[0].eventKey, 'christmas-2027');

// Opted out of general: no New Year.
ev = eventsToday({ country: 'Nigeria',
  prefs: { general: 0, national: 1, religious: [] },
  timezone: 'Africa/Lagos', now: new Date('2027-01-01T10:00:00Z') });
assert.equal(ev.length, 0);

// Customized message + unsubscribe link, escaped.
const msg = celebrationMessage({ key: 'new-year', name: 'New Year', year: 2027 },
  { firstName: 'Ada', businessName: 'Ada <Stores>' });
assert.ok(msg.subject.includes('Ada'));
const mail = celebrationEmail({ ...msg,
  unsubscribeUrl: 'https://kopabook.com/api/celebrations/unsubscribe?token=1.abc',
  preferencesUrl: 'https://kopabook.com/app/settings' });
assert.ok(mail.html.includes('Unsubscribe from celebration wishes'));
assert.ok(!mail.html.includes('<Stores>'), 'business name escaped');
assert.ok(mail.text.includes('records payments') || mail.text.includes('KopaBook'));
console.log('celebrations: all checks pass');
