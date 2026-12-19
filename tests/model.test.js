import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KeyboardPredictor, splitIntoSentences, stemWord } from '../src/model.js';
import { createServer } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_PATH = path.join(__dirname, '..', 'data', 'sentences.txt');
const VOCAB_PATH = path.join(__dirname, '..', 'data', 'vocabulary.txt');

function createLoadedModel() {
  const model = new KeyboardPredictor();
  model.loadVocabularyFile(VOCAB_PATH);
  model.trainFromFile(CORPUS_PATH);
  return model;
}

test('splits multiple sentences while preserving abbreviations and stems words', () => {
  const segs = splitIntoSentences('Dr. Smith arrived early. How are you? I am great!');
  assert.equal(segs.length, 3);
  assert.equal(segs[0].text, 'Dr. Smith arrived early.');
  assert.equal(segs[1].text, 'How are you?');
  assert.equal(segs[2].text, 'I am great!');
  assert.equal(stemWord('raining'), 'rain');
  assert.equal(stemWord('exams'), 'exam');
});

test('predicts college/collect and certificate completions accurately', () => {
  const model = createLoadedModel();

  const coll = model.predict('i am going to coll', 4);
  assert.equal(coll.mode, 'complete');
  assert.ok(coll.suggestions.includes('college'));
  assert.ok(coll.suggestions.includes('collect'));

  const cert = model.predict('i am going to collect the college certific', 4);
  assert.equal(cert.suggestions[0], 'certificate');
  assert.ok(cert.suggestions.includes('certificates'));

  const afterCollege = model.predict('i am going to collect the college ', 4);
  assert.equal(afterCollege.suggestions[0], 'certificate');
});

test('complete valid word blends next-word predictions instead of only "collection 100%"', () => {
  const model = createLoadedModel();

  const collect = model.predict('i am going to collect', 4);
  assert.equal(collect.suggestions.length, 4);
  assert.equal(collect.details[0].action, 'next');
  assert.ok(collect.suggestions.includes('my') || collect.suggestions.includes('the'));
  assert.ok(collect.details.some((d) => d.word === 'collection' && d.action === 'complete'));

  const thank = model.predict('thank', 4);
  assert.equal(thank.details[0].word, 'you');
  assert.equal(thank.details[0].action, 'next');
});

test('handles typos, prefix completions, and confidence normalization', () => {
  const model = createLoadedModel();

  const typo1 = model.predict('i am going to collg', 4);
  assert.equal(typo1.suggestions[0], 'college');

  const typo2 = model.predict('i am going to collect the college certfca', 4);
  assert.ok(!typo2.suggestions.includes('I'));
  assert.ok(!typo2.suggestions.includes('the'));
  assert.ok(typo2.suggestions.includes('certificate'));

  const hel = model.predict('hel', 4);
  assert.equal(hel.suggestions[0], 'Hello');

  const sumPct = hel.details.reduce((s, d) => s + d.confidence, 0);
  assert.ok(Math.abs(sumPct - 100) <= 0.5, `Expected confidence sum ~100, got ${sumPct}`);
});

test('uses multi-sentence context and capitalizes new sentence openers', () => {
  const model = createLoadedModel();

  const rain = model.predict('It is raining heavily outside. I should take my ', 4);
  assert.equal(rain.suggestions[0], 'umbrella');
  assert.ok(!rain.suggestions.includes('take'));

  const fever = model.predict('I have a bad fever today. I need to visit the ', 4);
  assert.equal(fever.suggestions[0], 'doctor');

  const opener = model.predict('Good morning everyone. ', 4);
  assert.equal(opener.mode, 'next');
  assert.match(opener.suggestions[0], /^[A-Z]/);
});

test('learns new sentences typed by the user', () => {
  const model = createLoadedModel();
  model.train('My favorite dessert is mango icecream.');
  const res = model.predict('My favorite dessert is ', 4);
  assert.equal(res.suggestions[0], 'mango');
});

test('HTTP server returns action metadata and confidence scores', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const pred = await fetch(`${base}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'i am going to collect', limit: 4 }),
    }).then((r) => r.json());
    assert.equal(pred.suggestions.length, 4);
    assert.equal(pred.details[0].action, 'next');
    assert.equal(typeof pred.details[0].confidence, 'number');

    const cert = await fetch(`${base}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'i am going to collect the college certific', limit: 4 }),
    }).then((r) => r.json());
    assert.equal(cert.suggestions[0], 'certificate');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
