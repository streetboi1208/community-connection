'use strict';
// Point rates Eddie set Dec 13 2026: nonprofit events in the app keep 1 / 0.75; self-logged, CNB internal events and board service earn a flat 0.5.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/points');

const weekdayWork = { date: '2026-12-09', minutes: 120, start: '09:00', end: '11:00' };   // Wednesday, during work hours
const weekdayAfter = { date: '2026-12-09', minutes: 120, start: '18:00', end: '20:00' };  // Wednesday evening

test('nonprofit event hours (kiosk or admin) keep the after/during split', () => {
  assert.equal(P.hoursLine({ ...weekdayAfter, otype: 'community', source: 'kiosk' }).points, 2);
  assert.equal(P.hoursLine({ ...weekdayWork, otype: 'community', source: 'admin' }).points, 1.5);
});

test('volunteering logged on your own earns 0.5 an hour any time of day', () => {
  assert.equal(P.hoursLine({ ...weekdayAfter, otype: 'community', source: 'self' }).points, 1);
  assert.equal(P.hoursLine({ ...weekdayWork, otype: 'community', source: 'self' }).points, 1);
});

test('CNB internal events earn 0.5 an hour, however they were tracked', () => {
  assert.equal(P.hoursLine({ ...weekdayAfter, otype: 'bank', source: 'kiosk' }).points, 1);
  assert.equal(P.hoursLine({ ...weekdayWork, otype: 'bank', source: 'self' }).points, 1);
});

test('board service earns 0.5 an hour, or nothing when turned off', () => {
  assert.equal(P.board(weekdayAfter, true).points, 1);
  assert.equal(P.board(weekdayWork, true).points, 1);
  assert.equal(P.board(weekdayWork, false).points, 0);
});

test('dinners and luncheons count a flat 90 minutes however long they run', () => {
  assert.equal(P.event({ minutes: 240, kind: 'evening' }, 0.5).points, 0.75);
  assert.equal(P.event({ minutes: 240, kind: 'luncheon' }, 0.5).points, 0.38);
  assert.equal(P.event({ minutes: 0, kind: 'evening' }, 0.5).points, 0, 'no attendance, no points');
});

test.after(() => require('../src/db').pool?.end?.());
