/**
 * Password rules for the account form.
 *
 * The platform (api.ennio.vip) refuses a password shorter than 10 characters.
 * This module holds that rule and the strength check that runs in the browser,
 * so the person sees the reason before the request leaves the page.
 *
 * zxcvbn and its German dictionaries weigh about 1 MB. They load on demand,
 * after the password field appears, and never block the first paint.
 */

import type { ZxcvbnFactory } from "@zxcvbn-ts/core";

export const PASSWORD_MIN_LENGTH = 10;

/** zxcvbn score 0–4. A score of 2 ("ausreichend") is the lowest we accept. */
export const PASSWORD_MIN_SCORE = 2;

export type PasswordTone = "danger" | "gold" | "sage" | "muted";

export type PasswordVerdict = {
  /** zxcvbn score, or null while the checker loads or when it failed. */
  score: number | null;
  label: string;
  tone: PasswordTone;
  /** One German line from zxcvbn about this password. */
  hint: string | null;
  longEnough: boolean;
  strongEnough: boolean;
  /** True when the password passes every rule we can check right now. */
  ready: boolean;
};

export type PasswordChecker = ZxcvbnFactory;

const LABELS = ["Sehr schwach", "Schwach", "Ausreichend", "Gut", "Sehr stark"] as const;
const TONES: PasswordTone[] = ["danger", "danger", "gold", "sage", "sage"];

let pending: Promise<PasswordChecker | null> | null = null;

/** Load zxcvbn once. A failed chunk leaves the form on the length rule only. */
export function loadPasswordChecker(): Promise<PasswordChecker | null> {
  if (!pending) {
    pending = Promise.all([
      import("@zxcvbn-ts/core"),
      import("@zxcvbn-ts/language-common"),
      import("@zxcvbn-ts/language-de/dist/translations.mjs"),
      import("@zxcvbn-ts/language-de/dist/commonWords.json.mjs"),
      import("@zxcvbn-ts/language-de/dist/firstnames.json.mjs"),
      import("@zxcvbn-ts/language-de/dist/lastnames.json.mjs"),
      import("@zxcvbn-ts/language-de/dist/wordSequences.json.mjs"),
    ])
      .then(
        ([core, common, translations, commonWords, firstnames, lastnames, sequences]) =>
          new core.ZxcvbnFactory({
            translations: translations.default,
            graphs: common.adjacencyGraphs,
            dictionary: {
              ...common.dictionary,
              "commonWords-de": commonWords.default,
              "firstnames-de": firstnames.default,
              "lastnames-de": lastnames.default,
              ...sequences.default,
            },
            useLevenshteinDistance: true,
          }),
      )
      .catch(() => null);
  }
  return pending;
}

/**
 * Judge one password. `checker` may be null while the library loads: then the
 * length rule still answers and `strongEnough` stays false with no score.
 */
export function estimatePassword(
  password: string,
  checker: PasswordChecker | null,
  userInputs: string[] = [],
): PasswordVerdict {
  const longEnough = password.length >= PASSWORD_MIN_LENGTH;
  const base = {
    longEnough,
    score: null,
    label: "",
    tone: "muted" as PasswordTone,
    hint: null,
    strongEnough: false,
    ready: false,
  };
  if (!checker || !password) return base;

  const result = checker.check(password, userInputs.filter(Boolean));
  const score = Math.min(4, Math.max(0, result.score));
  const strongEnough = score >= PASSWORD_MIN_SCORE;
  const warning = result.feedback?.warning ?? null;
  return {
    score,
    label: LABELS[score] ?? LABELS[0],
    tone: TONES[score] ?? "danger",
    hint: warning ?? (strongEnough ? null : "Dieses Passwort ist zu leicht zu erraten."),
    longEnough,
    strongEnough,
    ready: longEnough && strongEnough,
  };
}
