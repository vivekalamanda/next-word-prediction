const editor = document.getElementById('editor');
const buttons = Array.from(document.querySelectorAll('.suggestion'));
const countsEl = document.getElementById('counts');
const showConfEl = document.getElementById('show-confidence');
const autoLearnEl = document.getElementById('auto-learn');
const copyBtn = document.getElementById('copy-btn');
const clearBtn = document.getElementById('clear-btn');

const LIMIT = buttons.length;

let current = { mode: 'next', prefix: '', suggestions: [], details: [] };
let lastLearnedText = '';
let timer = null;
let abortCtrl = null;

function updateCounts() {
  const fullText = editor.value.trim();
  const totalWords = (fullText.match(/\S+/g) || []).length;
  const totalSentences = fullText
    ? fullText.split(/(?:[.!?]+\s+|\n+)/).filter((part) => part.trim().length > 0).length
    : 0;
  countsEl.textContent = `${totalSentences} ${totalSentences === 1 ? 'sentence' : 'sentences'} · ${totalWords} ${totalWords === 1 ? 'word' : 'words'}`;
}

function renderButtons() {
  const showConf = showConfEl.checked;
  buttons.forEach((btn, idx) => {
    const item = current.details[idx];
    btn.innerHTML = '';
    if (item && item.word) {
      const wordSpan = document.createElement('span');
      wordSpan.className = 's-word';
      wordSpan.textContent = item.word;
      btn.appendChild(wordSpan);

      if (showConf && typeof item.confidence === 'number') {
        const confSpan = document.createElement('span');
        confSpan.className = 's-conf';
        confSpan.textContent = `${Math.round(item.confidence)}%`;
        btn.appendChild(confSpan);
      }

      btn.disabled = false;
      const action = item.action || current.mode;
      const reason = item.source ? ` · ${item.source}` : '';
      btn.title = action === 'complete'
        ? `Complete "${current.prefix}" → "${item.word}" (${item.confidence}%${reason})`
        : `Next word "${item.word}" (${item.confidence}%${reason})`;
    } else {
      btn.disabled = true;
      btn.title = '';
    }
  });
}

function renderSuggestions(data) {
  const list = Array.isArray(data?.suggestions) ? data.suggestions : [];
  const details = Array.isArray(data?.details)
    ? data.details
    : list.map((word) => ({ word, confidence: null, source: '' }));

  current = {
    mode: data?.mode || 'next',
    prefix: data?.prefix || '',
    suggestions: list,
    details,
  };
  renderButtons();
  updateCounts();
}

async function fetchSuggestions() {
  updateCounts();
  if (abortCtrl) abortCtrl.abort();
  abortCtrl = new AbortController();

  try {
    const cursorPos = editor.selectionStart ?? editor.value.length;
    const textUpToCursor = editor.value.slice(0, cursorPos);
    const res = await fetch('/api/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: abortCtrl.signal,
      body: JSON.stringify({ text: textUpToCursor, limit: LIMIT }),
    });
    if (!res.ok) return;
    const data = await res.json();
    if (!Array.isArray(data.suggestions)) {
      countsEl.textContent = 'Old server running — restart npm start';
      return;
    }
    renderSuggestions(data);
  } catch (err) {
    if (err.name !== 'AbortError') {
      countsEl.textContent = 'Server not reachable — run npm start';
      console.error('Prediction failed:', err);
    }
  }
}

function scheduleUpdate(immediate = false) {
  clearTimeout(timer);
  if (immediate) {
    fetchSuggestions();
  } else {
    timer = setTimeout(fetchSuggestions, 45);
  }
}

async function maybeLearnCompletedSentences() {
  if (!autoLearnEl.checked) return;
  const text = editor.value;
  if (!/[.!?]\s+$/.test(text)) return;
  const trimmed = text.trim();
  if (!trimmed || trimmed === lastLearnedText) return;

  lastLearnedText = trimmed;
  await fetch('/api/learn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: trimmed }),
  }).catch(() => {});
}

function applySuggestion(index) {
  const item = current.details[index];
  const word = item?.word || current.suggestions[index];
  if (!word) return;

  const action = item?.action || current.mode;
  const start = editor.selectionStart ?? editor.value.length;
  const end = editor.selectionEnd ?? editor.value.length;
  const before = editor.value.slice(0, start);
  const after = editor.value.slice(end);

  let nextBefore;
  if (action === 'complete' && current.prefix && before.toLowerCase().endsWith(current.prefix)) {
    nextBefore = before.slice(0, before.length - current.prefix.length) + word + ' ';
  } else {
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    nextBefore = before + (needsSpace ? ' ' : '') + word + ' ';
  }

  editor.value = nextBefore + after;
  editor.focus();
  editor.setSelectionRange(nextBefore.length, nextBefore.length);
  scheduleUpdate(true);
}

editor.addEventListener('input', () => {
  maybeLearnCompletedSentences();
  scheduleUpdate(false);
});

editor.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && current.suggestions.length > 0) {
    e.preventDefault();
    applySuggestion(0);
  }
});

editor.addEventListener('click', () => scheduleUpdate(true));
editor.addEventListener('keyup', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
    scheduleUpdate(true);
  }
});

showConfEl.addEventListener('change', () => renderButtons());

buttons.forEach((btn, idx) => {
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => applySuggestion(idx));
});

copyBtn.addEventListener('click', async () => {
  if (!editor.value) return;
  await navigator.clipboard.writeText(editor.value).catch(() => {});
  const old = copyBtn.textContent;
  copyBtn.textContent = 'Copied';
  setTimeout(() => { copyBtn.textContent = old; }, 1200);
});

clearBtn.addEventListener('click', () => {
  editor.value = '';
  editor.focus();
  scheduleUpdate(true);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    editor.value = chip.dataset.text || '';
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    scheduleUpdate(true);
  });
});

fetchSuggestions();
