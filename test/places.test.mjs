// The one pure piece of the future Google swap: turning Google's happy hour periods into this app's windows.
// The input shape is the Places API (New) REST resource, regularSecondaryOpeningHours (day 0 = Sunday).
import test from 'node:test';
import assert from 'node:assert/strict';
import { windowsFromGoogleHours } from '../app/adapters/places.js';

const period = (day, openH, openM, closeH, closeM, closeDay = day) => ({
  open: { day, hour: openH, minute: openM },
  close: { day: closeDay, hour: closeH, minute: closeM },
});

test('weekday happy hour periods with the same times become one window', () => {
  const hours = [{
    secondaryHoursType: 'HAPPY_HOUR',
    periods: [1, 2, 3, 4, 5].map((d) => period(d, 15, 0, 18, 0)),
  }];
  assert.deepEqual(windowsFromGoogleHours(hours), [
    { days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '15:00', end: '18:00' },
  ]);
});

test('different times on different days stay separate windows', () => {
  const hours = [{
    secondaryHoursType: 'HAPPY_HOUR',
    periods: [period(1, 16, 30, 18, 0), period(6, 14, 0, 17, 0)],
  }];
  assert.deepEqual(windowsFromGoogleHours(hours), [
    { days: ['mon'], start: '16:30', end: '18:00' },
    { days: ['sat'], start: '14:00', end: '17:00' },
  ]);
});

test('a period that closes after midnight belongs to the day it opens', () => {
  const hours = [{ secondaryHoursType: 'HAPPY_HOUR', periods: [period(5, 22, 0, 1, 0, 6)] }];
  assert.deepEqual(windowsFromGoogleHours(hours), [{ days: ['fri'], start: '22:00', end: '01:00' }]);
});

test('other kinds of secondary hours are ignored', () => {
  const hours = [
    { secondaryHoursType: 'KITCHEN', periods: [period(1, 11, 0, 21, 0)] },
    { secondaryHoursType: 'BRUNCH', periods: [period(0, 10, 0, 14, 0)] },
  ];
  assert.deepEqual(windowsFromGoogleHours(hours), []);
});

test('a place with no secondary hours gives no windows', () => {
  assert.deepEqual(windowsFromGoogleHours(undefined), []);
  assert.deepEqual(windowsFromGoogleHours([]), []);
});

test('a period with no close time is skipped rather than guessed', () => {
  const hours = [{ secondaryHoursType: 'HAPPY_HOUR', periods: [{ open: { day: 2, hour: 15, minute: 0 } }] }];
  assert.deepEqual(windowsFromGoogleHours(hours), []);
});
