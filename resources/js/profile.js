(function () {
  function formatPercent(correctAttempts, wrongAttempts) {
    const total = (correctAttempts || 0) + (wrongAttempts || 0);
    if (total <= 0) {
      return "N/A";
    }
    const percent = Math.round(((correctAttempts || 0) / total) * 100);
    return `${percent}%`;
  }

  function formatCompletedAt(timestamp) {
    if (!timestamp) {
      return "N/A";
    }

    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
      return "N/A";
    }

    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  }

  async function loadProfileSummary() {
    const [latestCompletedSession, progressList, words] = await Promise.all([
      window.PaperGardenSessionStore.getLatestCompletedSession(),
      window.PaperGardenProgressStore.readAllProgress(),
      window.PaperGardenVocabStore.loadWords(),
    ]);

    const progressByWordId = new Map(progressList.map((record) => [record.wordId, record]));
    let masteredCount = 0;
    let unseenCount = 0;
    let inProgressCount = 0;

    words.forEach((word) => {
      const record = progressByWordId.get(word.id);
      const mastery = window.PaperGardenProgressStore.getMasteryScore(record);
      const attempts = record && Number.isFinite(record.attemptCount)
        ? record.attemptCount
        : record && Number.isFinite(record.seenCount)
          ? record.seenCount
          : 0;

      if (attempts <= 0) {
        unseenCount += 1;
      } else if (mastery > 0.95) {
        masteredCount += 1;
      } else {
        inProgressCount += 1;
      }
    });

    const sessionScore = latestCompletedSession
      ? formatPercent(latestCompletedSession.correctAttempts, latestCompletedSession.wrongAttempts)
      : "N/A";
    const completedAt = formatCompletedAt(latestCompletedSession?.completedAt);

    document.getElementById("profile-last-score").textContent = sessionScore;
    document.getElementById("profile-mastered-count").textContent = String(masteredCount);
    document.getElementById("profile-unseen-count").textContent = String(unseenCount);
    document.getElementById("profile-in-progress-count").textContent = String(inProgressCount);
    document.getElementById("profile-last-completed").textContent = `Last completed: ${completedAt}`;
  }

  function setBackupStatus(message, isError = false) {
    const status = document.getElementById("backup-status");
    status.textContent = message;
    status.style.color = isError ? "#a33a32" : "";
  }

  async function downloadBackup() {
    const backup = await window.PaperGardenProgressStore.exportBackup();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `paper-garden-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setBackupStatus("Backup downloaded. Store the file somewhere safe.");
  }

  async function restoreBackup(file) {
    const text = await file.text();
    const backup = JSON.parse(text);
    const result = await window.PaperGardenProgressStore.importBackup(backup);
    await loadProfileSummary();
    setBackupStatus(`Restored ${result.progressCount} word records and ${result.sessionCount} sessions.`);
  }

  function setupBackupControls() {
    const exportButton = document.getElementById("export-backup");
    const importButton = document.getElementById("import-backup");
    const fileInput = document.getElementById("backup-file");

    exportButton.addEventListener("click", () => {
      downloadBackup().catch((error) => setBackupStatus(`Could not export backup: ${error.message}`, true));
    });

    importButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const [file] = fileInput.files;
      fileInput.value = "";
      if (!file || !window.confirm("Restore this backup? Current progress on this device will be replaced.")) {
        return;
      }

      try {
        await restoreBackup(file);
      } catch (error) {
        setBackupStatus(`Could not restore backup: ${error.message}`, true);
      }
    });
  }

  window.renderFooter({ active: "profile" });
  setupBackupControls();
  loadProfileSummary().catch((error) => {
    console.error(error);
  });
})();
