(function () {
  const wordEl = document.getElementById("sort-word");
  const countEl = document.getElementById("sort-count");
  const knownBtn = document.getElementById("known-btn");
  const unsureBtn = document.getElementById("unsure-btn");
  const undoBtn = document.getElementById("undo-btn");

  // Only words with no progress record yet: words she has already practised don't need sorting.
  let queue = [];
  let history = [];
  let busy = false;

  function render() {
    countEl.textContent = `${queue.length} words left to sort`;
    undoBtn.disabled = history.length === 0;

    if (queue.length === 0) {
      wordEl.textContent = "All sorted!";
      knownBtn.disabled = true;
      unsureBtn.disabled = true;
      return;
    }

    wordEl.textContent = queue[0].word;
    knownBtn.disabled = false;
    unsureBtn.disabled = false;
  }

  async function decide(isKnown) {
    if (busy || queue.length === 0) {
      return;
    }
    busy = true;
    try {
      const word = queue.shift();
      await window.PaperGardenProgressStore.recordSort(word.id, isKnown);
      history.push(word);
      render();
    } finally {
      busy = false;
    }
  }

  async function undo() {
    if (busy || history.length === 0) {
      return;
    }
    busy = true;
    try {
      const word = history.pop();
      await window.PaperGardenProgressStore.deleteProgress(word.id);
      queue.unshift(word);
      render();
    } finally {
      busy = false;
    }
  }

  // Must match the ids used in vocab-pdf.jsonl, so a sort made before a word's content
  // exists is picked up once the content is added.
  function pdfWordId(word) {
    return `pdf-${word.toLowerCase().replace(/[ ']/g, "-")}`;
  }

  // The plain 11+ list (words only). Content for these is generated in batches, starting
  // with the words she marks "not sure", so she can sort them before any content exists.
  async function loadPlainWords() {
    const response = await fetch("resources/data/words-pdf.txt", { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`Unable to load words-pdf.txt: ${response.status}`);
    }
    const text = await response.text();
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((word) => ({ id: pdfWordId(word), word }));
  }

  async function copyUnsure() {
    const [words, progressList] = await Promise.all([
      loadPlainWords(),
      window.PaperGardenProgressStore.readAllProgress(),
    ]);
    const unsureIds = new Set(
      progressList.filter((record) => record.sorted === "unsure").map((record) => record.wordId)
    );
    const list = words.filter((word) => unsureIds.has(word.id)).map((word) => word.word);
    const status = document.getElementById("copy-status");
    const fallback = document.getElementById("copy-fallback");
    try {
      await navigator.clipboard.writeText(list.join("\n"));
      status.textContent = `Copied ${list.length} words that still need cards.`;
    } catch (error) {
      // The clipboard API only works on https (e.g. GitHub Pages), not on a plain http address.
      fallback.value = list.join("\n");
      fallback.classList.remove("hidden");
      fallback.select();
      status.textContent = `${list.length} words. Copy them from the box.`;
    }
  }

  async function init() {
    const [contentWords, plainWords, progressList] = await Promise.all([
      window.PaperGardenVocabStore.loadWords(),
      loadPlainWords(),
      window.PaperGardenProgressStore.readAllProgress(),
    ]);
    const seen = new Set(progressList.map((record) => record.wordId));
    const byId = new Map([...plainWords, ...contentWords].map((word) => [word.id, word]));
    const unsorted = [...byId.values()].filter((word) => !seen.has(word.id));
    queue = window.PaperGardenVocabStore.pickRandomItems(unsorted, unsorted.length);
    render();
  }

  knownBtn.addEventListener("click", () => decide(true).catch((error) => console.error(error)));
  unsureBtn.addEventListener("click", () => decide(false).catch((error) => console.error(error)));
  undoBtn.addEventListener("click", () => undo().catch((error) => console.error(error)));
  document.getElementById("copy-btn").addEventListener("click", () => copyUnsure().catch((error) => console.error(error)));

  // Laptop shortcuts: right arrow = know it, left arrow = not sure, Backspace = undo.
  document.addEventListener("keydown", (event) => {
    const actions = { ArrowRight: () => decide(true), ArrowLeft: () => decide(false), Backspace: undo };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action().catch((error) => console.error(error));
    }
  });

  window.renderFooter({ active: "home" });
  init().catch((error) => console.error(error));
})();
