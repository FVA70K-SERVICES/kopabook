import assert from 'node:assert';
import { announcementEmail } from '../functions/api/_mail.js';
const m = announcementEmail({ userName:'Ada Lovelace', heading:'Merry Christmas from KopaBook',
  paragraphs:['Merry Christmas from all of us at KopaBook.','Thank you <script>alert(1)</script> for building with us.'] });
assert.equal(m.subject,'Merry Christmas from KopaBook');
assert.ok(m.html.includes('Dear Ada,'),'first name greeting');
assert.ok(!m.html.includes('<script>alert'),'escaped');
assert.ok(m.html.includes('info@kopabook.com'),'opt-out instruction');
assert.ok(m.text.includes('Fortune Godson'),'signed');
assert.ok(m.html.includes('records payments'),'records-not-payments footer');
console.log('broadcast-mail: 6 checks pass');
