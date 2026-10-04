(function () {
  const progressBar = document.getElementById("progress-bar");
  const form = document.getElementById("spell-form");
  const input = document.getElementById("spell-input");
  const checkBtn = document.getElementById("check-btn");
  const drawer = document.getElementById("success-drawer");
  const feedback = document.getElementById("spell-feedback");

  let session = null;
  let currentWord = null;
  let currentIndex = 0;
  let answer = "";
  let attemptRecorded = false;

  function shuffle(items) {
    return window.PaperGardenVocabStore.pickRandomItems(items, items.length);
  }

  function extractBracketedToken(sentence) {
    const match = sentence.match(/\[([^\]]+)\]/);
    return match ? match[1] : null;
  }

  // The answer is the form used in the sentence (e.g. "forged"), so the sentence stays grammatical.
  function sampleQuiz(word) {
    const defs = word.definitions || [];
    for (const def of shuffle(defs)) {
      const valid = (def.sentences || []).filter((s) => extractBracketedToken(s));
      if (valid.length) {
        const sentence = valid[Math.floor(Math.random() * valid.length)];
        return { def, sentence, answer: extractBracketedToken(sentence) };
      }
    }
    return { def: defs[0] || null, sentence: null, answer: word.word };
  }

  // Accents and curly apostrophes are not what we're testing: "cliche" counts for "cliché".
  function normalize(text) {
    return text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // Marks which letters of each string are part of their longest common subsequence,
  // so the missed letters in the answer and the extra letters in her attempt can be highlighted.
  function lcsMarks(a, b) {
    const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        table[i][j] = a[i] === b[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    const inA = new Array(a.length).fill(false);
    const inB = new Array(b.length).fill(false);
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        inA[i] = true;
        inB[j] = true;
        i += 1;
        j += 1;
      } else if (table[i + 1][j] >= table[i][j + 1]) {
        i += 1;
      } else {
        j += 1;
      }
    }
    return { inA, inB };
  }

  function renderDiff(element, text, marks, wrongClass) {
    element.innerHTML = "";
    [...text].forEach((char, index) => {
      const span = document.createElement("span");
      span.className = marks[index] ? "ok" : wrongClass;
      span.textContent = char;
      element.appendChild(span);
    });
  }

  function renderSentence(sentence) {
    const element = document.getElementById("spell-sentence");
    element.textContent = "";
    if (!sentence) {
      return;
    }
    const [before, after] = sentence.split(/\[[^\]]+\]/);
    const gap = document.createElement("span");
    gap.className = "inline-block border-b-2 border-primary min-w-[100px] mx-1";
    gap.textContent = " ";
    element.append(before, gap, after || "");
  }

  function speak() {
    if (!("speechSynthesis" in window)) {
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(answer);
    utterance.lang = "en-GB";
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang === "en-GB");
    if (voice) {
      utterance.voice = voice;
    }
    utterance.rate = 0.85;
    window.speechSynthesis.speak(utterance);
  }

  function updateProgress() {
    const total = session.wordIds.length;
    const completion = Math.min(100, Math.round((currentIndex / Math.max(1, total)) * 100));
    progressBar.style.width = `${completion}%`;
  }

  function renderWord(word) {
    const quiz = sampleQuiz(word);
    answer = quiz.answer;
    attemptRecorded = false;

    document.getElementById("spell-pos").textContent = quiz.def ? quiz.def.part_of_speech : "";
    document.getElementById("spell-definition").textContent = quiz.def ? quiz.def.definition : "";
    renderSentence(quiz.sentence);

    feedback.classList.add("hidden");
    feedback.classList.remove("flex");
    drawer.classList.remove("is-open");
    input.value = "";
    input.disabled = false;
    checkBtn.disabled = false;
    input.focus();
  }

  async function recordFirstAttempt(isCorrect) {
    if (attemptRecorded) {
      return;
    }
    attemptRecorded = true;
    await window.PaperGardenProgressStore.recordAttempt(currentWord.id, isCorrect);
    await window.PaperGardenSessionStore.recordAttemptResult(isCorrect);
  }

  async function checkAnswer(event) {
    event.preventDefault();
    const attempt = normalize(input.value);
    if (!attempt) {
      return;
    }

    const target = normalize(answer);
    const wasFirstTry = !attemptRecorded;

    if (attempt === target) {
      await recordFirstAttempt(true);
      input.disabled = true;
      checkBtn.disabled = true;
      input.blur();
      document.getElementById("success-title").textContent = wasFirstTry ? "Well spelt!" : "Got it now!";
      drawer.classList.add("is-open");
      return;
    }

    await recordFirstAttempt(false);
    const { inA, inB } = lcsMarks(target, attempt);
    document.getElementById("spell-feedback-text").textContent =
      `Not quite. The word is "${answer}". Look at the red letters, then type it from memory.`;
    renderDiff(document.getElementById("spell-answer-diff"), target, inA, "missed");
    renderDiff(document.getElementById("spell-attempt-diff"), attempt, inB, "extra");
    feedback.classList.remove("hidden");
    feedback.classList.add("flex");
    input.value = "";
    input.focus();
  }

  async function goNext() {
    if (!drawer.classList.contains("is-open")) {
      return;
    }
    drawer.classList.remove("is-open");
    currentIndex += 1;
    await window.PaperGardenSessionStore.updateStageCursor("spelling", currentIndex);
    updateProgress();

    if (currentIndex >= session.wordIds.length) {
      window.location.href = "pruning.html";
      return;
    }

    currentWord = await window.PaperGardenVocabStore.getWordById(session.wordIds[currentIndex]);
    renderWord(currentWord);
  }

  async function init() {
    session = await window.PaperGardenSessionStore.ensureActiveSession();
    currentIndex = (session.stageCursor && session.stageCursor.spelling) || 0;

    if (currentIndex >= session.wordIds.length) {
      window.location.href = "pruning.html";
      return;
    }

    currentWord = await window.PaperGardenVocabStore.getWordById(session.wordIds[currentIndex]);
    renderWord(currentWord);
    updateProgress();
  }

  // Look, cover, write: the correct spelling disappears once she starts retyping, so she
  // spells it from memory instead of copying it letter by letter.
  input.addEventListener("input", () => {
    feedback.classList.add("hidden");
    feedback.classList.remove("flex");
  });

  form.addEventListener("submit", (event) => {
    checkAnswer(event).catch((error) => console.error(error));
  });
  document.getElementById("speak-btn").addEventListener("click", speak);
  document.getElementById("continue-btn").addEventListener("click", () => {
    goNext().catch((error) => console.error(error));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      goNext().catch((error) => console.error(error));
    }
  });

  window.renderFooter({ active: "home" });
  init().catch((error) => console.error(error));
})();
