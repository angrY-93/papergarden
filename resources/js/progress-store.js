(function () {
  const DB_NAME = "paper-garden-db";
  const DB_VERSION = 2;
  const PROGRESS_STORE = "progress";
  const SESSION_STORE = "sessions";

  let dbPromise = null;

  function ensureStores(db) {
    if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
      const store = db.createObjectStore(PROGRESS_STORE, { keyPath: "wordId" });
      store.createIndex("status", "status", { unique: false });
      store.createIndex("nextReviewAt", "nextReviewAt", { unique: false });
    }

    if (!db.objectStoreNames.contains(SESSION_STORE)) {
      db.createObjectStore(SESSION_STORE, { keyPath: "sessionId" });
    }
  }

  function openDatabase() {
    if (dbPromise) {
      return dbPromise;
    }

    dbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        ensureStores(db);
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return dbPromise;
  }

  async function readAllProgress() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PROGRESS_STORE, "readonly");
      const store = transaction.objectStore(PROGRESS_STORE);
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function readProgress(wordId) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PROGRESS_STORE, "readonly");
      const store = transaction.objectStore(PROGRESS_STORE);
      const request = store.get(wordId);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function writeProgress(record) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PROGRESS_STORE, "readwrite");
      const store = transaction.objectStore(PROGRESS_STORE);
      store.put(record);

      transaction.oncomplete = () => resolve(record);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function deleteProgress(wordId) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PROGRESS_STORE, "readwrite");
      transaction.objectStore(PROGRESS_STORE).delete(wordId);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function readAllSessions() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SESSION_STORE, "readonly");
      const request = transaction.objectStore(SESSION_STORE).getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function exportBackup() {
    return {
      format: "paper-garden-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      activeSessionId: localStorage.getItem("paper-garden-active-session-id"),
      progress: await readAllProgress(),
      sessions: await readAllSessions(),
    };
  }

  function validateBackup(backup) {
    if (!backup || backup.format !== "paper-garden-backup" || backup.version !== 1) {
      throw new Error("This is not a Paper Garden backup file.");
    }

    if (!Array.isArray(backup.progress) || !Array.isArray(backup.sessions)) {
      throw new Error("The backup file is missing progress or session data.");
    }

    if (backup.progress.some((record) => !record || typeof record.wordId !== "string")) {
      throw new Error("The backup contains invalid progress records.");
    }

    if (backup.sessions.some((session) => !session || typeof session.sessionId !== "string")) {
      throw new Error("The backup contains invalid session records.");
    }
  }

  async function importBackup(backup) {
    validateBackup(backup);
    const db = await openDatabase();
    const progress = backup.progress.map(normalizeRecord).filter(Boolean);

    await new Promise((resolve, reject) => {
      const transaction = db.transaction([PROGRESS_STORE, SESSION_STORE], "readwrite");
      transaction.objectStore(PROGRESS_STORE).clear();
      transaction.objectStore(SESSION_STORE).clear();
      progress.forEach((record) => transaction.objectStore(PROGRESS_STORE).put(record));
      backup.sessions.forEach((session) => transaction.objectStore(SESSION_STORE).put(session));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error("Import was aborted."));
    });

    if (backup.activeSessionId && backup.sessions.some((session) => (
      session.sessionId === backup.activeSessionId && session.status === "active"
    ))) {
      localStorage.setItem("paper-garden-active-session-id", backup.activeSessionId);
    } else {
      localStorage.removeItem("paper-garden-active-session-id");
    }

    return { progressCount: progress.length, sessionCount: backup.sessions.length };
  }

  // Leitner boxes. Box 0 = never practised; a correct answer on a due word moves it up a box
  // and pushes the next review out by INTERVAL_DAYS[box]; a wrong answer sends it back to box 1.
  const INTERVAL_DAYS = [0, 1, 2, 4, 8, 16];
  const MAX_BOX = INTERVAL_DAYS.length - 1;
  const MASTERED_BOX = 4;
  const DAY_MS = 24 * 60 * 60 * 1000;

  function asNumber(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
  }

  // Reviews fall due at local midnight, so practising at 6pm vs 7pm doesn't shift tomorrow's words.
  function dayStartPlus(nowMs, days) {
    const date = new Date(nowMs);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return date.getTime();
  }

  function statusForBox(box, attemptCount) {
    if (box >= MASTERED_BOX) {
      return "mastered";
    }
    return box > 0 || attemptCount > 0 ? "learning" : "new";
  }

  function normalizeRecord(record) {
    if (!record) {
      return null;
    }

    const attemptCount = asNumber(record.attemptCount, asNumber(record.seenCount, 0));
    const legacyCorrect = Math.max(0, asNumber(record.correctStreak, 0));
    const correctCount = Math.min(
      attemptCount,
      asNumber(record.correctCount, legacyCorrect)
    );
    const masteryScore = attemptCount > 0 ? correctCount / attemptCount : 0;

    // Records from before boxes existed: map the old accuracy ratio onto a box, due now.
    let box = asNumber(record.box, NaN);
    if (!Number.isFinite(box)) {
      box = attemptCount <= 0 ? 0 : masteryScore > 0.95 ? 3 : 1;
    }

    return {
      ...record,
      attemptCount,
      correctCount,
      masteryScore,
      box,
      nextReviewAt: asNumber(record.nextReviewAt, 0),
      status: statusForBox(box, attemptCount),
    };
  }

  function getMasteryScore(record) {
    const normalized = normalizeRecord(record);
    return normalized ? normalized.masteryScore : 0;
  }

  function getStatus(record) {
    const normalized = normalizeRecord(record);
    return normalized ? normalized.status : "new";
  }

  function isMastered(record) {
    return getStatus(record) === "mastered";
  }

  function isDue(record, nowMs) {
    const normalized = normalizeRecord(record);
    return !normalized || normalized.nextReviewAt <= nowMs;
  }

  async function recordAttempt(wordId, isCorrect) {
    const nowMs = Date.now();
    const current = normalizeRecord(await readProgress(wordId)) || normalizeRecord({ wordId });

    const nextAttemptCount = current.attemptCount + 1;
    const nextCorrectCount = current.correctCount + (isCorrect ? 1 : 0);

    // A word is practised in several stages per session; only the first correct answer
    // while due promotes it, otherwise one session would push a new word up three boxes.
    let { box, nextReviewAt } = current;
    if (!isCorrect) {
      box = 1;
      nextReviewAt = dayStartPlus(nowMs, INTERVAL_DAYS[1]);
    } else if (nextReviewAt <= nowMs) {
      box = Math.min(box + 1, MAX_BOX);
      nextReviewAt = dayStartPlus(nowMs, INTERVAL_DAYS[box]);
    }

    const updated = {
      ...current,
      seenCount: asNumber(current.seenCount, 0) + 1,
      attemptCount: nextAttemptCount,
      correctCount: nextCorrectCount,
      masteryScore: nextCorrectCount / nextAttemptCount,
      lastSeenAt: nowMs,
      box,
      nextReviewAt,
      status: statusForBox(box, nextAttemptCount),
    };

    await writeProgress(updated);
    return updated;
  }

  // Quick first pass over the list. "Known" words skip ahead to the mastered box and come back
  // once as a check; "unsure" words stay new but are introduced before unsorted ones.
  async function recordSort(wordId, isKnown) {
    const nowMs = Date.now();
    const box = isKnown ? MASTERED_BOX : 0;
    const record = {
      wordId,
      seenCount: 0,
      attemptCount: 0,
      correctCount: 0,
      masteryScore: 0,
      lastSeenAt: null,
      sorted: isKnown ? "known" : "unsure",
      box,
      nextReviewAt: isKnown ? dayStartPlus(nowMs, INTERVAL_DAYS[box]) : 0,
      status: statusForBox(box, 0),
    };
    await writeProgress(record);
    return record;
  }

  window.PaperGardenProgressStore = {
    readAllProgress,
    readProgress,
    writeProgress,
    exportBackup,
    importBackup,
    recordAttempt,
    recordSort,
    deleteProgress,
    normalizeRecord,
    getMasteryScore,
    getStatus,
    isMastered,
    isDue,
  };
})();
