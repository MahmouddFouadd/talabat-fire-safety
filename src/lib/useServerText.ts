import { useEquipmentTypes } from "./api";
import { useDeptInfo } from "./filters";
import { useI18n } from "./i18n";
import { eventNote, issueText, noteBody, noteTitle } from "./serverText";

/** lib/serverText in the language of the app, with the current equipment and department names */
export function useServerText() {
  const { lang } = useI18n(); const eq = useEquipmentTypes(); const { all } = useDeptInfo();
  const names: Record<string, string> = {};
  for (const x of eq.data ?? []) names[x.name_ar] = x.name_en;
  for (const d of all) { names[d.name_ar] = d.name_en; if (d.notify_name_ar) names[d.notify_name_ar] = d.name_en; }
  return {
    issue: (s: string) => issueText(s, lang), event: (s: string) => eventNote(s, lang),
    title: (s: string) => noteTitle(s, lang, names), body: (s: string) => noteBody(s, lang),
  };
}
