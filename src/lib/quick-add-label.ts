/**
 * A quick-add button is built from the field's own label: «إضافة» + the label.
 * When the label is a plural («الموردون»، «المستودعات»، «العقود») the button
 * reads as a list header with «إضافة» stuck on it, which is what the QA round
 * found on nine buttons. The label is turned back into one item here, so every
 * caller gets a button that names what it adds, without each screen having to
 * remember its own singular.
 */

/** Plurals that no ending rule reaches, because Arabic breaks them differently. */
const IRREGULAR: Record<string, string> = {
  "المستودعات": "مستودع",
  "مستودعات": "مستودع",
  "العقود": "عقد",
  "عقود": "عقد",
  "التسويات": "تسوية",
  "تسويات": "تسوية",
  "اختبارات العملاء": "اختبار عميل",
  "يومية الورشة": "حركة يومية",
  "يوميات الورشة": "حركة يومية",
  "الموردون": "مورد",
  "الموردين": "مورد",
  "المهندسون": "مهندس",
  "المهندسين": "مهندس",
  "المستثمرون": "مستثمر",
  "المستثمرين": "مستثمر",
};

/** A masculine sound plural keeps its stem once ون / ين is dropped. */
const SOUND_MASCULINE = /^(ال)?(.{3,})(ون|ين)$/;

/** A feminine sound plural usually takes ة back on its stem. */
const SOUND_FEMININE = /^(ال)?(.{2,})ات$/;

export function singularArabicLabel(label: string): string {
  const text = label.trim();
  if (!text) return text;
  const known = IRREGULAR[text];
  if (known) return known;

  const masculine = SOUND_MASCULINE.exec(text);
  if (masculine) return masculine[2];

  const feminine = SOUND_FEMININE.exec(text);
  // «الماكينات» → «ماكينة»: the stem loses nothing but the ات, and the button
  // reads «إضافة ماكينة» rather than «إضافة الماكينة».
  if (feminine) return `${feminine[2]}ة`;

  return text;
}
