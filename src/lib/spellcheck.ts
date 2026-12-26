export interface SpellSuggestion {
  original: string;
  replacement: string;
  reason: string;
}

const GERMAN_TYPOS: Record<string, string> = {
  refarat: "Referat",
  refferat: "Referat",
  referatt: "Referat",
  klausuer: "Klausur",
  klaussur: "Klausur",
  klasure: "Klausur",
  hausaufgbe: "Hausaufgabe",
  hausaufgabne: "Hausaufgabe",
  hausufgabe: "Hausaufgabe",
  hausaufgben: "Hausaufgaben",
  erinerung: "Erinnerung",
  erinnerug: "Erinnerung",
  erinerrung: "Erinnerung",
  abgabge: "Abgabe",
  bemerkug: "Bemerkung",
  wiederhohlen: "wiederholen",
  widerholen: "wiederholen",
  geschicte: "Geschichte",
  geschicht: "Geschichte",
  gesschichte: "Geschichte",
  mathemathik: "Mathematik",
  mathematick: "Mathematik",
  mathematk: "Mathematik",
  englich: "Englisch",
  englisc: "Englisch",
  deutch: "Deutsch",
  detusch: "Deutsch",
  infomatik: "Informatik",
  informatic: "Informatik",
  sozialkund: "Sozialkunde",
  biologi: "Biologie",
  chemi: "Chemie",
  fisik: "Physik",
  französich: "Französisch",
  franzoesisch: "Französisch",
  näschte: "nächste",
  nähste: "nächste",
  naechste: "nächste",
  unbeding: "unbedingt",
  vieleicht: "vielleicht",
  villeicht: "vielleicht",
  defintiv: "definitiv",
  morgn: "morgen",
  übermorgn: "übermorgen",
  protokol: "Protokoll",
  zusammenfasung: "Zusammenfassung",
  zusammenfasungen: "Zusammenfassungen",
  präsentazion: "Präsentation",
  presentazion: "Präsentation",
  praesentation: "Präsentation",
  mitbringn: "mitbringen",
  abgebn: "abgeben",
  übng: "Übung",
  übungn: "Übungen",
  vorbereittung: "Vorbereitung",
  aufgabn: "Aufgaben",
  buchseinte: "Buchseite",
  blättr: "Blätter",
  arbeitsblat: "Arbeitsblatt",
  unterschrfit: "Unterschrift",
};

function preserveCase(original: string, target: string): string {
  if (!original) return target;
  const firstUpper = original[0] === original[0].toUpperCase();
  const targetFirstUpper = target[0] === target[0].toUpperCase();
  if (firstUpper || targetFirstUpper) {
    return target[0].toUpperCase() + target.slice(1);
  }
  return target;
}

/**
 * Schnelle, 100 % lokale deutsche Rechtschreibprüfung (0 Dependencies, Low-End-freundlich).
 * Ergänzt die native WebView-Rechtschreibprüfung (`spellCheck` + `lang="de"`).
 */
export function analyzeGermanText(input: string): {
  corrected: string;
  suggestions: SpellSuggestion[];
} {
  if (!input.trim()) {
    return { corrected: input, suggestions: [] };
  }

  const suggestions: SpellSuggestion[] = [];
  const seen = new Set<string>();

  // 1. Typische Tippfehler & Fachbegriffe prüfen
  let corrected = input.replace(
    /[A-Za-zÄÖÜäöüß]+/g,
    (word) => {
      const lower = word.toLowerCase();
      const fix = GERMAN_TYPOS[lower];
      if (!fix || fix === word || (fix.toLowerCase() === lower && fix === word)) {
        return word;
      }
      // Nur vorschlagen, wenn sich wirklich Buchstaben oder geforderte Großschreibung unterscheiden
      const candidate =
        fix[0] === fix[0].toUpperCase() ? fix : preserveCase(word, fix);
      if (candidate === word) return word;
      const key = `${word}->${candidate}`;
      if (!seen.has(key)) {
        seen.add(key);
        suggestions.push({
          original: word,
          replacement: candidate,
          reason:
            candidate.toLowerCase() === lower
              ? "Großschreibung"
              : "Tippfehler",
        });
      }
      return candidate;
    }
  );

  // 2. Satzanfang großschreiben (aber Kürzel/Zahlen wie "s." oder "MA1" nicht anfassen)
  const firstMatch = /^(\s*)([a-zäöü])([a-zäöüß]{2,})/.exec(corrected);
  if (firstMatch) {
    const origWord = firstMatch[2] + firstMatch[3];
    const capWord = firstMatch[2].toUpperCase() + firstMatch[3];
    if (origWord !== capWord) {
      corrected = `${firstMatch[1]}${capWord}${corrected.slice(firstMatch[0].length)}`;
      const key = `${origWord}->${capWord}`;
      if (!seen.has(key)) {
        seen.add(key);
        suggestions.push({
          original: origWord,
          replacement: capWord,
          reason: "Satzanfang",
        });
      }
    }
  }

  return { corrected, suggestions };
}
