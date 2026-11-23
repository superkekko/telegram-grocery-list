import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManualList } from '../src/manual.js';
import { mimeFromPath } from '../src/telegram.js';

const list = (t) => parseManualList(t).map((i) => `${i.name}:${i.level ?? '-'}`);

test('elenco semplice, con o senza livello', () => {
  assert.deepEqual(list('latte, pane basso, uova finite'), ['latte:-', 'pane:basso', 'uova:esaurito']);
  assert.deepEqual(list('farina media; olio: poco\nzucchero alto'), ['farina:medio', 'olio:basso', 'zucchero:alto']);
});
test('i numeri sono ignorati (niente quantita), la virgola decimale non separa', () => {
  assert.deepEqual(list('2 yogurt, 3x pomodori, 1,5 latte, farina x3'), ['yogurt:-', 'pomodori:-', 'latte:-', 'farina:-']);
});
test('non divide su "e" e ignora vuoti e liste puntate', () => {
  assert.deepEqual(list('pasta e fagioli,, - olio'), ['pasta e fagioli:-', 'olio:-']);
  assert.deepEqual(list('   '), []);
});
test('liste enormi vengono limitate', () => {
  assert.equal(parseManualList(Array.from({ length: 80 }, (_, i) => `p${i}`).join(',')).length, 30);
});
test('tipo file dal percorso Telegram', () => {
  assert.equal(mimeFromPath('documents/file_1.pdf'), 'application/pdf');
  assert.equal(mimeFromPath('photos/file_2.jpg'), 'image/jpeg');
  assert.equal(mimeFromPath('documents/x.PNG'), 'image/png');
});
