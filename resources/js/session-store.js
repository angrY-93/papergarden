(function () {
  const DB_NAME = "paper-garden-db";
  const DB_VERSION = 2;
  const SESSION_STORE = "sessions";
  const PROGRESS_STORE = "progress";
  const ACTIVE_SESSION_KEY = "paper-garden-active-session-id";

  let dbPromise = null;

  function ensureStores(db) {
    if (!db.objectStoreNames.contains(SESSION_STORE)) {
      db.createObjectStore(SESSION_STORE, { keyPath: "sessionId" });
    }

    if (!db.objectStoreNames.contains(PROGRESS_STORE)) {
      const progressStore = db.createObjectStore(PROGRESS_STORE, { keyPath: "wordId" });
      progressStore.createIndex("status", "status", { unique: false });
      progressStore.createIndex("nextReviewAt", "nextReviewAt", { unique: false });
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

  async function readSession(sessionId) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSION_STORE, "readonly");
      const request = tx.objectStore(SESSION_STORE).get(sessionId);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function writeSession(session) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSION_STORE, "readwrite");
      tx.objectStore(SESSION_STORE).put(session);

      tx.oncomplete = () => resolve(session);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function readAllSessions() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSION_STORE, "readonly");
      const request = tx.objectStore(SESSION_STORE).getAll();

      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  function randomId() {
    return `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Order of priority: words she is struggling with that are due, then new words
  // (ones she marked "unsure" in the sort first), then due check-ups of well-known words.
  // If that still doesn't fill a batch, take the words due soonest.
  async function buildBatch(words, batchSize) {
    const store = window.PaperGardenProgressStore;
    const nowMs = Date.now();
    const progressList = await store.readAllProgress();
    const progressByWordId = new Map(
      progressList.map((entry) => [entry.wordId, store.normalizeRecord(entry)])
    );

    const dueLearning = [];
    const newUnsure = [];
    const newUnsorted = [];
    const dueMastered = [];
    const notDue = [];

    words.forEach((word) => {
      const record = progressByWordId.get(word.id);
      if (!record || record.box === 0) {
        (record && record.sorted === "unsure" ? newUnsure : newUnsorted).push(word);
      } else if (record.nextReviewAt > nowMs) {
        notDue.push({ word, nextReviewAt: record.nextReviewAt });
      } else if (record.box < 4) {
        dueLearning.push({ word, box: record.box });
      } else {
        dueMastered.push(word);
      }
    });

    const shuffle = window.PaperGardenVocabStore.pickRandomItems;
    const ordered = [
      ...shuffle(dueLearning, dueLearning.length).sort((x, y) => x.box - y.box).map((x) => x.word),
      ...shuffle(newUnsure, newUnsure.length),
      ...shuffle(newUnsorted, newUnsorted.length),
      ...shuffle(dueMastered, dueMastered.length),
      ...notDue.sort((x, y) => x.nextReviewAt - y.nextReviewAt).map((x) => x.word),
    ];

    return ordered.slice(0, batchSize).map((word) => word.id);
  }

  async function startNewSession(options = {}) {
    const batchSize = options.batchSize || 10;
    const words = await window.PaperGardenVocabStore.loadWords();

    const wordIds = await buildBatch(words, batchSize);
    const session = {
      sessionId: randomId(),
      status: "active",
      createdAt: Date.now(),
      completedAt: null,
      correctAttempts: 0,
      wrongAttempts: 0,
      wordIds,
      stageCursor: {
        seeding: 0,
        watering: 0,
        spelling: 0,
        pruning: 0,
      },
    };

    await writeSession(session);
    localStorage.setItem(ACTIVE_SESSION_KEY, session.sessionId);
    return session;
  }

  async function getActiveSession() {
    const sessionId = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!sessionId) {
      return null;
    }

    const session = await readSession(sessionId);
    if (!session || session.status !== "active") {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      return null;
    }

    return session;
  }

  async function ensureActiveSession() {
    const existingSession = await getActiveSession();
    if (existingSession) {
      return existingSession;
    }

    return startNewSession();
  }

  async function updateStageCursor(stageName, cursorIndex) {
    const session = await getActiveSession();
    if (!session) {
      return null;
    }

    session.stageCursor = session.stageCursor || {};
    session.stageCursor[stageName] = cursorIndex;
    await writeSession(session);
    return session;
  }

  function shuffleArray(array) {
    const cloned = [...array];
    for (let index = cloned.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [cloned[index], cloned[randomIndex]] = [cloned[randomIndex], cloned[index]];
    }
    return cloned;
  }

  async function updateWateringOrder(shuffledWordIds) {
    const session = await getActiveSession();
    if (!session) {
      return null;
    }

    session.wateringWordIds = shuffledWordIds;
    await writeSession(session);
    return session;
  }

  async function recordAttemptResult(isCorrect) {
    const session = await getActiveSession();
    if (!session) {
      return null;
    }

    if (isCorrect) {
      session.correctAttempts = (session.correctAttempts || 0) + 1;
    } else {
      session.wrongAttempts = (session.wrongAttempts || 0) + 1;
    }

    await writeSession(session);
    return session;
  }

  async function completeActiveSession() {
    const session = await getActiveSession();
    if (!session) {
      return null;
    }

    session.status = "completed";
    session.completedAt = Date.now();
    await writeSession(session);
    localStorage.removeItem(ACTIVE_SESSION_KEY);
    return session;
  }

  async function getLatestCompletedSession() {
    const sessions = await readAllSessions();
    const completed = sessions.filter((session) => session.status === "completed" && session.completedAt);
    completed.sort((left, right) => right.completedAt - left.completedAt);
    return completed[0] || null;
  }

  window.PaperGardenSessionStore = {
    startNewSession,
    getActiveSession,
    ensureActiveSession,
    updateStageCursor,
    recordAttemptResult,
    completeActiveSession,
    getLatestCompletedSession,
    readAllSessions,
    updateWateringOrder,
  };
})();
