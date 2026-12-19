import fs from 'node:fs';

const BOS = '<BOS>';
const MAX_ORDER = 4;

const ABBREVIATIONS = new Set([
  'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'sr.', 'jr.', 'etc.', 'e.g.', 'i.e.', 'vs.',
]);

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'when', 'at', 'by', 'for', 'with',
  'about', 'into', 'from', 'to', 'in', 'out', 'on', 'off', 'over', 'under', 'up', 'down',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do',
  'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might',
  'must', 'this', 'that', 'these', 'those', 'it', 'its', 'he', 'him', 'his', 'she',
  'her', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'i', 'me', 'my',
  'not', 'no', 'so', 'too', 'very', 'just', 'also', 'than', 'only', 'now', 'here',
  'there', 'where', 'what', 'who', 'why', 'how', 'which', 'while', 'all', 'any', 'some',
  'more', 'most', 'much', 'many', 'one', 'two', 'three', 'next', 'last', 'new', 'old',
  'get', 'got', 'going', 'go', 'goes', 'went', 'make', 'made', 'like', 'know', 'want',
  'need', 'really', 'right', 'way', 'day', 'time', 'good', 'great', 'nice', 'well',
  'still', 'already', 'always', 'never', 'often', 'back', 'before', 'after', 'again',
  'because', 'though', 'until', 'once', 'around', 'every', 'something', 'anything',
  'everything', 'nothing', 'everyone', 'someone', 'today', 'tomorrow', 'yesterday',
  'tonight', 'morning', 'evening', 'afternoon', 'night', 'week', 'month', 'year',
]);

/**
 * Splits multi-sentence text into sentence segments on ., !, ? or newlines,
 * preserving common abbreviations and decimal numbers.
 */
export function splitIntoSentences(text) {
  const input = String(text || '').replace(/\r\n?/g, '\n');
  const sentences = [];
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (ch === '\n') {
      const part = input.slice(start, i).trim();
      if (part) sentences.push({ text: part, closed: true });
      start = i + 1;
      continue;
    }

    if (ch === '.' || ch === '!' || ch === '?') {
      const prevChunk = input.slice(Math.max(0, i - 6), i + 1).toLowerCase().trim().split(/\s+/).pop();
      if (
        ch === '.' &&
        (ABBREVIATIONS.has(prevChunk) || (/\d/.test(input[i - 1] || '') && /\d/.test(input[i + 1] || '')))
      ) {
        continue;
      }
      const next = input[i + 1] || '';
      if (next === '' || /\s/.test(next)) {
        const part = input.slice(start, i + 1).trim();
        if (part) sentences.push({ text: part, closed: true });
        start = i + 1;
      }
    }
  }

  const tail = input.slice(start).trim();
  if (tail) sentences.push({ text: tail, closed: false });
  return sentences;
}

/** Tokenizes text into normalized lowercase word tokens (preserving contractions). */
export function tokenizeWords(text) {
  const matches = String(text || '').toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g);
  return matches || [];
}

/** Lightweight suffix stemmer so e.g. "raining"/"rain", "exams"/"exam", "studying"/"study" share topic links. */
export function stemWord(word) {
  if (!word || word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  return word;
}

function extractTopicStems(words) {
  const seen = new Set();
  for (const w of words) {
    if (w.length < 3 || STOPWORDS.has(w)) continue;
    seen.add(stemWord(w));
  }
  return Array.from(seen);
}

function formatSuggestion(word, capitalize) {
  if (word === 'i') return 'I';
  if (word.startsWith("i'")) return `I${word.slice(1)}`;
  if (capitalize && word.length > 0) return word[0].toUpperCase() + word.slice(1);
  return word;
}

/** Checks if every character of `sub` appears in `word` in order (catches missing vowels like "certfca" -> "certificate"). */
function isSubsequence(sub, word) {
  let i = 0;
  for (let j = 0; j < word.length && i < sub.length; j += 1) {
    if (sub[i] === word[j]) i += 1;
  }
  return i === sub.length;
}

/** Levenshtein edit distance with early exit sentinel (returns 99 if length diff > maxDist). */
function editDistance(a, b, maxDist = 2) {
  if (Math.abs(a.length - b.length) > maxDist) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export class KeyboardPredictor {
  constructor() {
    this.tables = Array.from({ length: MAX_ORDER }, () => new Map());
    this.unigrams = new Map();
    this.dictionary = new Set();
    // Multi-sentence topic co-occurrence: sourceStem -> Map(targetContentWord -> count)
    this.topicCooc = new Map();
    this.learnedSentences = new Set();
  }

  loadVocabularyFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    const words = content.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || [];
    for (const w of words) {
      if (w.length > 0) this.dictionary.add(w);
    }
  }

  trainFromFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    // Blank lines separate multi-sentence paragraphs/documents for topic modeling
    const paragraphs = content.replace(/\r\n?/g, '\n').split(/\n{2,}/);
    for (const para of paragraphs) {
      if (para.trim()) this.train(para, { trackAsLearned: false });
    }
  }

  train(text, { trackAsLearned = true } = {}) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    for (const line of lines) {
      const sentences = splitIntoSentences(line);
      if (sentences.length === 0) continue;

      const paraContentWords = [];
      const paraStems = [];

      for (const s of sentences) {
        const words = tokenizeWords(s.text);
        if (words.length === 0) continue;

        if (trackAsLearned) {
          const key = words.join(' ');
          if (this.learnedSentences.has(key)) continue;
          this.learnedSentences.add(key);
        }

        const content = words.filter((w) => w.length >= 3 && !STOPWORDS.has(w));
        paraContentWords.push(content);
        paraStems.push(extractTopicStems(words));

        const stream = [BOS, ...words];
        for (let i = 1; i < stream.length; i += 1) {
          const target = stream[i];
          this.unigrams.set(target, (this.unigrams.get(target) || 0) + 1);
          this.dictionary.add(target);

          for (let order = 2; order <= MAX_ORDER; order += 1) {
            if (i - (order - 1) < 0) continue;
            const ctx = stream.slice(i - (order - 1), i).join(' ');
            const table = this.tables[order - 1];
            let nextMap = table.get(ctx);
            if (!nextMap) {
              nextMap = new Map();
              table.set(ctx, nextMap);
            }
            nextMap.set(target, (nextMap.get(target) || 0) + 1);
          }
        }
      }

      // Build bidirectional document-level topic co-occurrence across sentences in the same paragraph
      const uniqueContent = new Set(paraContentWords.flat());
      const uniqueStems = new Set(paraStems.flat());
      for (const stem of uniqueStems) {
        let row = this.topicCooc.get(stem);
        if (!row) {
          row = new Map();
          this.topicCooc.set(stem, row);
        }
        for (const word of uniqueContent) {
          if (stemWord(word) === stem) continue;
          row.set(word, (row.get(word) || 0) + 1);
        }
      }
    }
  }

  _buildTopicBoost(contextWords) {
    const boost = new Map();
    const stems = extractTopicStems(contextWords);
    if (stems.length === 0) return boost;

    for (const stem of stems) {
      const row = this.topicCooc.get(stem);
      if (!row) continue;
      let rowTotal = 0;
      for (const c of row.values()) rowTotal += c;
      if (rowTotal === 0) continue;
      for (const [word, count] of row.entries()) {
        // Stronger signal when a word repeatedly co-occurs with this topic stem
        const score = (count / rowTotal) * (1 + Math.log1p(count));
        boost.set(word, (boost.get(word) || 0) + score);
      }
    }
    return boost;
  }

  /**
   * Predicts context-aware next words or prefix completions with confidence scores.
   */
  predict(rawText, limit = 4) {
    const text = String(rawText || '');
    const maxItems = Math.max(1, Math.min(8, Number(limit) || 4));
    const endsWithSpace = text.length === 0 || /\s$/.test(text);
    const endsWithPunct = /[.!?]\s*$/.test(text);
    const sentences = splitIntoSentences(text);

    let mode = 'next';
    let prefix = '';
    let contextText = text;

    if (!endsWithSpace && !endsWithPunct) {
      const m = text.match(/([A-Za-z']+)$/);
      if (m) {
        mode = 'complete';
        prefix = m[1].toLowerCase();
        contextText = text.slice(0, text.length - prefix.length);
      }
    }

    const ctxSentences = splitIntoSentences(contextText);
    const lastCtxSent = ctxSentences.length > 0 ? ctxSentences[ctxSentences.length - 1] : null;
    const atSentenceStart = !lastCtxSent || lastCtxSent.closed || endsWithPunct || contextText.trim().length === 0;

    const activeWords = atSentenceStart ? [] : tokenizeWords(lastCtxSent.text);
    const stream = [BOS, ...activeWords];

    // Earlier sentences + active sentence content words drive multi-sentence topic understanding
    const allContextWords = [];
    const earlierWords = new Map();
    const prevSlice = atSentenceStart ? ctxSentences : ctxSentences.slice(0, -1);
    for (const s of prevSlice) {
      const words = tokenizeWords(s.text);
      allContextWords.push(...words);
      for (const w of words) {
        if (w.length >= 3) earlierWords.set(w, (earlierWords.get(w) || 0) + 1);
      }
    }
    allContextWords.push(...activeWords);

    const topicBoost = this._buildTopicBoost(allContextWords);

    const scores = new Map();
    const reasons = new Map();
    const setReason = (word, label, strength) => {
      const prev = reasons.get(word);
      if (!prev || strength > prev.strength) {
        reasons.set(word, { label, strength });
      }
    };
    const addScore = (word, value, reasonLabel = null, reasonStrength = 0) => {
      if (word === BOS) return;
      if (mode === 'complete' && (!word.startsWith(prefix) || word === prefix)) return;
      scores.set(word, (scores.get(word) || 0) + value);
      if (reasonLabel) setReason(word, reasonLabel, reasonStrength);
    };

    // 1. Local N-gram weighted backoff (4-gram -> 3-gram -> 2-gram)
    const orderWeights = { 4: 1000, 3: 240, 2: 45 };
    for (let order = MAX_ORDER; order >= 2; order -= 1) {
      if (stream.length < order - 1) continue;
      const ctx = stream.slice(stream.length - (order - 1)).join(' ');
      const nextMap = this.tables[order - 1].get(ctx);
      if (!nextMap) continue;

      let total = 0;
      for (const c of nextMap.values()) total += c;
      if (total === 0) continue;

      const weight = orderWeights[order];
      for (const [word, count] of nextMap.entries()) {
        addScore(word, weight * (count / total), `${order}-gram`, weight);
      }
    }

    // 2. Multi-sentence topic affinity (boosts context-matching nouns/verbs like exam -> library/college, fever -> doctor/hospital)
    const recentSet = new Set(activeWords.slice(-2));
    const topicScale = mode === 'complete' ? 60 : (atSentenceStart ? 18 : 75);
    for (const [word, tScore] of topicBoost.entries()) {
      if (STOPWORDS.has(word)) continue;
      if (mode === 'next' && recentSet.has(word)) continue; // avoid suggesting "take" right after "take my"
      addScore(word, topicScale * tScore, 'topic', 120);
    }

    // 3. Words already introduced in earlier sentences (entity / user-name continuity)
    if (mode === 'complete') {
      for (const [word, count] of earlierWords.entries()) {
        addScore(word, 28 * Math.min(3, count), 'context', 90);
      }
      if (atSentenceStart && prevSlice.length === 0) {
        ['hello', 'good', 'hi', 'thank', 'what'].forEach((w, idx) =>
          addScore(w, 8 - idx * 1.2, 'starter', 30)
        );
      }
    } else if (atSentenceStart && prevSlice.length === 0) {
      ['hello', 'good', 'i', 'hi', 'thank', 'what'].forEach((w, idx) =>
        addScore(w, 12 - idx * 1.5, 'starter', 10)
      );
    }

    // 4. Unigram frequency fallback / prefix coverage from corpus
    let totalUni = 0;
    for (const c of this.unigrams.values()) totalUni += c;
    const denom = Math.max(1, totalUni);

    if (mode === 'complete') {
      for (const [word, count] of this.unigrams.entries()) {
        if (word.startsWith(prefix) && word !== prefix) {
          addScore(word, 4 + 120 * (count / denom), 'frequency', 20);
        }
      }
      // 5. Curated English dictionary ensures common prefixes like "coll" -> "college", "collect", "colleague" always appear
      for (const word of this.dictionary) {
        if (word.startsWith(prefix) && word !== prefix && !scores.has(word)) {
          addScore(word, 2.5, 'dictionary', 5);
        }
      }
    } else if (scores.size < maxItems * 2) {
      for (const [word, count] of this.unigrams.entries()) {
        addScore(word, 6 * (count / denom), 'frequency', 5);
      }
    }

    let entries = Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const buildItems = (rawEntries, actionType) => {
      const top = rawEntries.slice(0, maxItems);
      const sum = top.reduce((acc, [, s]) => acc + Math.max(0.01, s), 0);
      return top.map(([word, rawScore]) => ({
        word: formatSuggestion(word, atSentenceStart),
        action: actionType,
        confidence: Number((sum > 0 ? (Math.max(0.01, rawScore) / sum) * 100 : 0).toFixed(1)),
        source: reasons.get(word)?.label || 'model',
      }));
    };

    const isKnownExactWord = mode === 'complete' && (this.unigrams.has(prefix) || this.dictionary.has(prefix));
    const activeTopics = extractTopicStems(allContextWords).slice(0, 6);
    const allWords = tokenizeWords(text);

    // Case 1: User typed a COMPLETE valid word with no trailing space (e.g. "i am going to collect", "hello", "thank")
    // Blend strong next-word predictions (action: 'next') with top prefix completions (action: 'complete')
    // so the bar NEVER gets stuck showing only "collection 100%" with 3 empty slots!
    if (isKnownExactWord) {
      const nextResult = this.predict(`${text} `, maxItems);
      const nextItems = nextResult.details.map((d) => ({ ...d, action: 'next' }));

      // Keep a strong completion ONLY if it actually fits context or if prefix is short (likely still typing)
      const compEntries = entries.filter(([w]) => w !== prefix);
      const hasContextBackedComp = compEntries.some(([, s]) => s >= 25);
      if (compEntries.length === 0) {
        return nextResult;
      }

      const compSlots = prefix.length <= 3
        ? Math.min(2, compEntries.length)
        : (hasContextBackedComp ? Math.min(2, compEntries.length) : 1);

      const merged = [];
      const seenWords = new Set();
      const pushUnique = (item) => {
        const key = item.word.toLowerCase();
        if (seenWords.has(key) || merged.length >= maxItems) return;
        seenWords.add(key);
        merged.push(item);
      };

      // If prefix is short (e.g. "go", "hel", "th"), show top completion(s) first;
      // if prefix is already a full word (e.g. "collect", "college", "hello"), lead with next words!
      if (prefix.length <= 3) {
        const compScaled = compEntries.slice(0, compSlots).map(([w, s]) => ({
          word: formatSuggestion(w, atSentenceStart),
          action: 'complete',
          rawScore: s * 1.15,
          source: reasons.get(w)?.label || 'prefix',
        }));
        const nextScaled = nextItems.map((it, idx) => ({
          word: it.word,
          action: 'next',
          rawScore: (it.confidence || 10) * (1.0 - idx * 0.05),
          source: it.source,
        }));
        const pool = [...compScaled, ...nextScaled];
        const sum = pool.reduce((a, b) => a + Math.max(0.1, b.rawScore), 0);
        for (const it of pool) {
          pushUnique({
            word: it.word,
            action: it.action,
            confidence: Number(((Math.max(0.1, it.rawScore) / sum) * 100).toFixed(1)),
            source: it.source,
          });
        }
      } else {
        const nextKeep = Math.max(1, maxItems - compSlots);
        const topNext = nextItems.slice(0, nextKeep);
        const topComp = compEntries.slice(0, compSlots).map(([w]) => ({
          word: formatSuggestion(w, atSentenceStart),
          action: 'complete',
          confidence: 0,
          source: reasons.get(w)?.label || 'prefix',
        }));
        // Give next words the lion's share (88%) and completion(s) the rest (12%) when word is already complete
        const nextShare = hasContextBackedComp ? 76 : 90;
        const nextSum = topNext.reduce((a, b) => a + Math.max(0.1, b.confidence), 0) || 1;
        for (const it of topNext) {
          pushUnique({
            ...it,
            confidence: Number(((Math.max(0.1, it.confidence) / nextSum) * nextShare).toFixed(1)),
          });
        }
        const compShare = (100 - nextShare) / Math.max(1, topComp.length);
        for (const it of topComp) {
          pushUnique({
            ...it,
            confidence: Number(compShare.toFixed(1)),
          });
        }
      }

      // Renormalize cleanly to ~100%
      const totalC = merged.reduce((s, it) => s + it.confidence, 0) || 1;
      for (const it of merged) {
        it.confidence = Number(((it.confidence / totalC) * 100).toFixed(1));
      }

      return {
        mode: merged[0]?.action || 'next',
        prefix,
        suggestions: merged.map((x) => x.word),
        details: merged,
        topics: nextResult.topics,
        stats: {
          sentences: sentences.length,
          words: allWords.length,
          learned: this.learnedSentences.size,
          vocabSize: this.dictionary.size,
        },
      };
    }

    // Case 2: Incomplete prefix with zero exact matches -> fuzzy/typo recovery, never drop to random unigrams
    if (mode === 'complete' && entries.length === 0 && prefix.length >= 3) {
      const fuzzy = [];
      const maxDist = prefix.length >= 6 ? 2 : 1;
      for (const word of this.dictionary) {
        if (word.length < 3) continue;
        const prefixStemMatch = prefix.length >= 5 && word.startsWith(prefix.slice(0, prefix.length - 1));
        const dist = editDistance(prefix, word, maxDist);
        // Also catch missing-letter shorthand like "certfca" -> "certificate"
        const longPrefixDist = word.length > prefix.length
          ? editDistance(prefix, word.slice(0, prefix.length), 2)
          : 99;
        const subseqMatch = prefix.length >= 5
          && word.length <= prefix.length + 5
          && word.startsWith(prefix.slice(0, 2))
          && isSubsequence(prefix, word);
        if (prefixStemMatch || dist <= maxDist || (prefix.length >= 5 && longPrefixDist <= 1) || subseqMatch) {
          const freq = this.unigrams.get(word) || 0;
          const tBoost = topicBoost.get(word) || 0;
          const bestD = Math.min(dist, longPrefixDist + 0.5, subseqMatch ? 1.5 : 99);
          const score = (prefixStemMatch ? 18 : (4 - bestD) * 8) + tBoost * 25 + Math.log1p(freq);
          fuzzy.push([word, score]);
        }
      }
      fuzzy.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      entries = fuzzy.slice(0, maxItems);
      for (const [word] of entries) setReason(word, 'typo-match', 50);
    }

    const items = buildItems(entries, mode);

    return {
      mode,
      prefix,
      suggestions: items.map((x) => x.word),
      details: items,
      topics: activeTopics,
      stats: {
        sentences: sentences.length,
        words: allWords.length,
        learned: this.learnedSentences.size,
        vocabSize: this.dictionary.size,
      },
    };
  }
}
