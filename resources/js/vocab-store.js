(function () {
  // vocab-v2: words from the GL flashcards. vocab-pdf: the 11+ list, content model-generated.
  const DATA_URLS = ["resources/data/vocab-v2.jsonl", "resources/data/vocab-pdf.jsonl"];
  let cachedWords = null;

  function normalizeDefinition(definition) {
    if (!definition || typeof definition !== "object") {
      return {
        part_of_speech: "",
        definition: "",
        example: "",
        sentences: [],
        synonyms: [],
        antonyms: [],
      };
    }

    return {
      ...definition,
      example: definition.example || definition.example_sentence || "",
      sentences: Array.isArray(definition.sentences)
        ? definition.sentences
        : Array.isArray(definition.practice_sentences)
          ? definition.practice_sentences
          : [],
      synonyms: Array.isArray(definition.synonyms) ? definition.synonyms : [],
      antonyms: Array.isArray(definition.antonyms) ? definition.antonyms : [],
    };
  }

  function normalizeWord(record) {
    return {
      ...record,
      definitions: Array.isArray(record.definitions)
        ? record.definitions.map(normalizeDefinition)
        : [],
    };
  }

  async function loadFile(url) {
    const fileName = url.split("/").pop();
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`Unable to load vocabulary data ${fileName}: ${response.status}`);
    }

    const text = await response.text();
    return text
      .trim()
      .split("\n")
      .filter((line) => line.trim())
      .map((line, index) => {
        try {
          return JSON.parse(line);
        } catch (e) {
          throw new Error(`${fileName}: invalid JSON on line ${index + 1}: ${e.message}`);
        }
      })
      .filter((record) => {
        if (!record.id || !record.word || !Array.isArray(record.definitions)) {
          console.warn(`${fileName}: skipping record missing id/word/definitions`, record);
          return false;
        }
        return true;
      })
      .map(normalizeWord);
  }

  async function loadWords() {
    if (cachedWords) {
      return cachedWords;
    }

    const files = await Promise.all(DATA_URLS.map(loadFile));
    const words = files.flat();

    cachedWords = words;
    return cachedWords;
  }

  async function getWordById(wordId) {
    const words = await loadWords();
    return words.find((word) => word.id === wordId) || null;
  }

  async function getWordsByPos(pos) {
    const words = await loadWords();
    return words.filter(
      (word) => word.definitions && word.definitions.some((def) => def.part_of_speech === pos)
    );
  }

  function pickRandomItems(items, count) {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
    }
    return shuffled.slice(0, Math.max(0, count));
  }

  window.PaperGardenVocabStore = {
    loadWords,
    getWordById,
    getWordsByPos,
    pickRandomItems,
  };
})();
