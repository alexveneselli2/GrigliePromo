// The app's languages, for the template's tests: an app may have one language or several (H4), so a test names none.
import { appConfig, type Lang } from "../src/app.config.js";

/** A language other than the default when the app has one, else the default. */
export const OTHER_LANG: Lang = appConfig.languages.find((l) => l !== appConfig.defaultLanguage) ?? appConfig.defaultLanguage;

/** A label in every language of the app, as an app action declares it: the text with the language after it. */
export function inEveryLang(text: string): Record<Lang, string> {
  return Object.fromEntries(appConfig.languages.map((l) => [l, `${text} (${l})`])) as Record<Lang, string>;
}
