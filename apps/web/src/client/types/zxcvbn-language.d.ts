/**
 * The German dictionaries the password meter needs, loaded one file at a time.
 * The package index also carries a 300 kB Wikipedia word list. A login form
 * does not need it, so only these files enter the bundle.
 */

declare module "@zxcvbn-ts/language-de/dist/translations.mjs" {
  import type { TranslationKeys } from "@zxcvbn-ts/core";
  const translations: TranslationKeys;
  export default translations;
}

declare module "@zxcvbn-ts/language-de/dist/commonWords.json.mjs" {
  const words: string[];
  export default words;
}

declare module "@zxcvbn-ts/language-de/dist/firstnames.json.mjs" {
  const names: string[];
  export default names;
}

declare module "@zxcvbn-ts/language-de/dist/lastnames.json.mjs" {
  const names: string[];
  export default names;
}

declare module "@zxcvbn-ts/language-de/dist/wordSequences.json.mjs" {
  const sequences: Record<string, string[]>;
  export default sequences;
}
